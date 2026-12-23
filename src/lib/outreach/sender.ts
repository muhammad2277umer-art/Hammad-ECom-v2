import { randomUUID } from "crypto";
import type { OutreachMessage, OutreachStatus } from "@prisma/client";
import { db } from "../db";
import { smtpTransport } from "../mail/imap";
import { composeOutreach } from "./compose";
import { countryTimeZone } from "./countries";
import { entityClient, isTestMode, sendingMailbox, settingKey, type Entity } from "./entities";
import { queueNextFollowUp } from "./followups";
import { newToken } from "./links";
import { dailyCap, getSetting, isBusinessHour, isSendingComplete, loadProfile, loadSending, putSetting, type SendingSettings } from "./settings";
import { OUTREACH_STATUS_LABELS, advanced, stopsFollowUps } from "./status";
import { isSuppressed } from "./vendor";

// How many waiting emails are looked at per run to find one in office hours.
const CANDIDATES_PER_RUN = 100;

const nextSendKey = (entity: Entity) => settingKey(entity, "outreach.next_send_at");

function startOfUtcDay(d: Date) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

// Sends at most one waiting email for this company. Called every minute, it keeps
// each Gmail to its warm-up cap, the recipient's office hours and a random gap.
export async function sendNext(entity: Entity, now = new Date()): Promise<OutreachMessage | null> {
  const s = await loadSending(entity);
  if (!s.enabled || !isSendingComplete(s)) return null;
  const nextAt = await getSetting<string>(await nextSendKey(entity));
  if (nextAt && now < new Date(nextAt)) return null;

  const client = await entityClient(entity);
  const mailbox = sendingMailbox(client);
  // Live, but this company's Gmail is not connected yet: its emails wait.
  if (!isTestMode() && !mailbox) return null;

  const sentToday = await db.outreachMessage.count({
    where: { clientId: client.id, source: "PORTAL", status: "SENT", sentAt: { gte: startOfUtcDay(now) } },
  });
  if (sentToday >= dailyCap(s, now)) return null;

  const candidates = await db.outreachMessage.findMany({
    where: { clientId: client.id, status: "QUEUED", OR: [{ scheduledFor: null }, { scheduledFor: { lte: now } }] },
    include: { vendor: true },
    orderBy: [{ step: "desc" }, { createdAt: "asc" }], // Follow-ups first, so started threads finish.
    take: CANDIDATES_PER_RUN,
  });

  for (const m of candidates) {
    const reason = await reasonNotToSend(m, m.vendor.outreachStatus, s);
    if (reason) {
      await db.outreachMessage.update({ where: { id: m.id }, data: { status: "CANCELLED", failureReason: reason } });
      continue;
    }
    if (isBusinessHour(s, now, countryTimeZone(m.vendor.country))) {
      return send(entity, m, s, now, mailbox);
    }
  }
  return null;
}

// Checked right before sending, because things change while an email waits.
async function reasonNotToSend(m: OutreachMessage, status: OutreachStatus, s: SendingSettings) {
  if (!m.toEmail) return "No recipient";
  if (m.step > s.followUps.length) return "This follow-up was switched off";
  if (await isSuppressed(m.toEmail)) return "The address is on the Do Not Contact list";
  if (m.step === 0 && status !== "NOT_CONTACTED") return `The brand is already ${OUTREACH_STATUS_LABELS[status]}`;
  if (stopsFollowUps(status)) return `The brand is ${OUTREACH_STATUS_LABELS[status]}`;
  return null;
}

async function send(entity: Entity, m: OutreachMessage, s: SendingSettings, now: Date, mailbox: ReturnType<typeof sendingMailbox>) {
  const test = isTestMode();
  const message = await db.outreachMessage.update({
    where: { id: m.id },
    data: { messageId: m.messageId ?? `${randomUUID()}@${s.fromEmail.split("@")[1]}`, trackingToken: m.trackingToken ?? newToken() },
  });
  const earlier = await db.outreachMessage.findMany({
    where: { vendorId: m.vendorId, source: "PORTAL", status: "SENT", step: { lt: m.step }, messageId: { not: null } },
    orderBy: { step: "asc" },
    select: { messageId: true },
  });
  const mail = composeOutreach(message, s, await loadProfile(entity), earlier.map((e) => e.messageId!));

  try {
    if (test) console.log(`[outreach test mode] ${entity} → ${mail.to}: ${mail.subject}`);
    else await (await smtpTransport(mailbox!)).sendMail(mail);
  } catch (err) {
    console.error(err);
    const reason = (err instanceof Error ? err.message : String(err)).slice(0, 250);
    return db.outreachMessage.update({ where: { id: m.id }, data: { status: "FAILED", failureReason: reason } });
  }

  const sent = await db.outreachMessage.update({ where: { id: m.id }, data: { status: "SENT", sentAt: now, isTest: test } });
  const vendor = await db.vendor.findUniqueOrThrow({ where: { id: m.vendorId } });
  await db.vendor.update({
    where: { id: vendor.id },
    data: {
      outreachStatus: advanced(vendor.outreachStatus, "CONTACTED"),
      lastContactedAt: now,
      lastEmailedAt: now,
      firstEmailedAt: vendor.firstEmailedAt ?? now,
      status: vendor.status === "UNTOUCHED" ? "EMAILED" : vendor.status,
    },
  });
  await queueNextFollowUp(sent, s, entity);

  const min = s.minGapMinutes * 60;
  const max = Math.max(s.minGapMinutes, s.maxGapMinutes) * 60;
  const gap = min + Math.floor(Math.random() * (max - min + 1));
  await putSetting(await nextSendKey(entity), new Date(now.getTime() + gap * 1000).toISOString());
  return sent;
}
