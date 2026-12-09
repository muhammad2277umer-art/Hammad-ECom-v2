import type { OutreachMessage, OutreachReply, OutreachStatus, ReplyIntent, ReplyKind, Vendor } from "@prisma/client";
import { db } from "../db";
import { AiRequestFailed } from "../ai/deepseek";
import { REPLY_INTENT_LABELS, classifyReply, needsAPerson } from "../ai/reply-classifier";
import { bestEmail, registrableDomain } from "./contacts";
import { ENTITIES, isEntity } from "./entities";
import { failedRecipients, isAutoReply, isBounce, newText, quotedMessageIds, threadIds, type InboxMessage } from "./inbox-message";
import { notifyTeam } from "./notify";
import { checkBounceRate } from "./pause";
import { loadSending } from "./settings";
import { advanced } from "./status";
import { cancelWaitingEmails, suppress, suppressedSet, unsubscribeVendor } from "./vendor";

// Turns one inbox email into outreach facts: a bounce blocks the address, an
// away message delays follow-ups, and a real reply stops them, moves the brand
// forward and tells the team. Emails not about the outreach are ignored.

export const AUTO_REPLY_PAUSE_DAYS = 5;
const BODY_LIMIT = 20_000;

type MessageWithVendor = OutreachMessage & { vendor: Vendor };

export async function processInboxEmail(email: InboxMessage): Promise<OutreachReply | null> {
  if (await db.outreachReply.findUnique({ where: { messageId: email.messageId } })) return null;
  const own = (await Promise.all(ENTITIES.map(loadSending))).map((s) => s.fromEmail.toLowerCase()).filter(Boolean);
  if (own.includes(email.fromEmail.toLowerCase())) return null;
  return isBounce(email) ? recordBounce(email) : recordReply(email);
}

async function sentMessageWithId(ids: string[]): Promise<MessageWithVendor | null> {
  if (!ids.length) return null;
  const variants = ids.flatMap((id) => [id, `<${id}>`]);
  return db.outreachMessage.findFirst({ where: { messageId: { in: variants } }, include: { vendor: true }, orderBy: { sentAt: "desc" } });
}

async function latestSentTo(addresses: string[]): Promise<MessageWithVendor | null> {
  if (!addresses.length) return null;
  return db.outreachMessage.findFirst({ where: { status: "SENT", toEmail: { in: addresses } }, include: { vendor: true }, orderBy: { sentAt: "desc" } });
}

// A colleague often answers from another address at the brand's own domain.
async function contactedVendorAt(fromEmail: string) {
  const domain = registrableDomain(fromEmail.split("@")[1]);
  if (!domain) return null;
  return db.vendor.findFirst({ where: { domain: { in: [domain, `www.${domain}`] }, outreachMessages: { some: { status: "SENT" } } } });
}

function save(email: InboxMessage, vendor: Vendor, message: OutreachMessage | null, kind: ReplyKind, intent: ReplyIntent | null, summary: string | null) {
  return db.outreachReply.create({
    data: {
      vendorId: vendor.id,
      messageRefId: message?.id ?? null,
      messageId: email.messageId,
      fromEmail: email.fromEmail.toLowerCase(),
      fromName: email.fromName?.slice(0, 250) || null,
      subject: email.subject?.slice(0, 250) || null,
      body: email.textBody.slice(0, BODY_LIMIT),
      receivedAt: email.receivedAt,
      kind,
      intent,
      summary,
    },
  });
}

async function recordBounce(email: InboxMessage) {
  const failed = failedRecipients(email);
  const message = (await sentMessageWithId([...quotedMessageIds(email), ...threadIds(email)])) ?? (await latestSentTo(failed));
  if (!message) return null;
  const vendor = message.vendor;
  const emailed = (await db.outreachMessage.findMany({ where: { vendorId: vendor.id, status: "SENT" }, select: { toEmail: true } })).map((m) => m.toEmail);
  let addresses = failed.filter((a) => emailed.includes(a));
  if (!addresses.length && message.toEmail) addresses = [message.toEmail];

  await db.outreachMessage.update({ where: { id: message.id }, data: { bouncedAt: message.bouncedAt ?? email.receivedAt } });
  for (const a of addresses) {
    await suppress(a, "BOUNCED", vendor.id, `Bounced on ${email.receivedAt.toISOString().slice(0, 10)}`);
    await db.vendorContact.updateMany({ where: { vendorId: vendor.id, type: "EMAIL", value: a }, data: { confidence: "LOW" } });
    await db.outreachMessage.updateMany({ where: { vendorId: vendor.id, status: "QUEUED", toEmail: a }, data: { status: "CANCELLED", failureReason: "The address bounced" } });
  }
  const fresh = await db.vendor.findUniqueOrThrow({ where: { id: vendor.id }, include: { contacts: true } });
  const all = [...fresh.emails, ...fresh.contacts.map((c) => c.value)];
  if (!bestEmail(fresh, fresh.contacts, await suppressedSet(all))) {
    await db.vendor.update({ where: { id: vendor.id }, data: { enrichmentStatus: "NEEDS_REVIEW", enrichmentNote: `${addresses.join(", ")} bounced. Find another email address.` } });
  }
  const reply = await save(email, vendor, message, "BOUNCE", null, `Could not deliver to ${addresses.join(", ")}`);
  const client = await db.client.findUnique({ where: { id: message.clientId } });
  if (client && isEntity(client.entityKey)) await checkBounceRate(client.entityKey);
  return reply;
}

// Someone is away: follow-ups wait instead of landing in a full inbox.
async function recordAutoReply(email: InboxMessage, vendor: Vendor, message: OutreachMessage | null, summary: string | null) {
  const until = new Date(email.receivedAt.getTime() + AUTO_REPLY_PAUSE_DAYS * 86_400_000);
  await db.outreachMessage.updateMany({
    where: { vendorId: vendor.id, status: "QUEUED", step: { gt: 0 }, OR: [{ scheduledFor: null }, { scheduledFor: { lt: until } }] },
    data: { scheduledFor: until },
  });
  return save(email, vendor, message, "AUTO_REPLY", "OUT_OF_OFFICE", summary);
}

const STATUS_FOR: Partial<Record<ReplyIntent, OutreachStatus>> = { POSITIVE: "INTERESTED", REFERRAL: "REFERRED", NOT_INTERESTED: "NOT_INTERESTED" };

async function recordReply(email: InboxMessage) {
  let message: OutreachMessage | null = await sentMessageWithId(threadIds(email));
  message ??= await latestSentTo([email.fromEmail.toLowerCase()]);
  const vendor = message
    ? await db.vendor.findUniqueOrThrow({ where: { id: message.vendorId } })
    : await contactedVendorAt(email.fromEmail);
  if (!vendor) return null;
  message ??= await db.outreachMessage.findFirst({ where: { vendorId: vendor.id, status: "SENT" }, orderBy: { sentAt: "desc" } });

  if (isAutoReply(email)) return recordAutoReply(email, vendor, message, email.subject?.slice(0, 250) || null);

  let intent: ReplyIntent | null = null;
  let summary: string | null = null;
  try {
    ({ intent, summary } = await classifyReply(newText(email) || email.textBody, message?.subject ?? null, vendor));
  } catch (err) {
    // Kept unsorted; the team is still told so a person reads it.
    if (!(err instanceof AiRequestFailed)) throw err;
    console.error(err);
  }
  if (intent === "OUT_OF_OFFICE") return recordAutoReply(email, vendor, message, summary);

  if (message && !message.repliedAt) await db.outreachMessage.update({ where: { id: message.id }, data: { repliedAt: email.receivedAt } });
  if (intent === "UNSUBSCRIBE") {
    await unsubscribeVendor(vendor.id, message?.toEmail ?? email.fromEmail);
    await suppress(email.fromEmail, "UNSUBSCRIBED", vendor.id);
  } else {
    await cancelWaitingEmails(vendor.id, "The brand replied");
    const current = (await db.vendor.findUniqueOrThrow({ where: { id: vendor.id } })).outreachStatus;
    await db.vendor.update({
      where: { id: vendor.id },
      data: { outreachStatus: advanced(current, (intent && STATUS_FOR[intent]) || "REPLIED"), repliedAt: vendor.repliedAt ?? email.receivedAt },
    });
  }
  const reply = await save(email, vendor, message, "REPLY", intent, summary);

  if (needsAPerson(intent)) {
    await notifyTeam(
      intent ? `${vendor.name} replied: ${REPLY_INTENT_LABELS[intent]}` : `${vendor.name} replied`,
      [`From: ${`${email.fromName ?? ""} <${email.fromEmail}>`.trim()}`, summary ? `Summary: ${summary}` : null, "Read the full reply in Gmail and answer it there."]
        .filter(Boolean)
        .join("\n"),
      `/vendors/${vendor.id}`,
    );
  }
  return reply;
}
