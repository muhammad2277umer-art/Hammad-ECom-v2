import type { OutreachMessage } from "@prisma/client";
import { db } from "../db";
import { entityClient, type Entity } from "./entities";
import { newToken } from "./links";
import { loadProfile, loadSending, signature, type SendingSettings } from "./settings";
import { stopsFollowUps } from "./status";

const DAY = 86_400_000;

// When an email goes out, its follow-up waits a few days in the queue.
export async function queueNextFollowUp(sent: OutreachMessage, s: SendingSettings, entity: Entity) {
  const text = s.followUps[sent.step];
  if (!text || sent.source !== "PORTAL") return null;
  const vendor = await db.vendor.findUniqueOrThrow({ where: { id: sent.vendorId } });
  if (stopsFollowUps(vendor.outreachStatus)) return null;
  const exists = await db.outreachMessage.findFirst({ where: { vendorId: vendor.id, step: sent.step + 1, status: { in: ["QUEUED", "SENT"] } } });
  if (exists) return null;
  const first = await db.outreachMessage.findFirst({ where: { vendorId: vendor.id, step: 0, source: "PORTAL" }, orderBy: { createdAt: "desc" } });
  const subject = `Re: ${(first?.subject ?? sent.subject ?? "").replace(/^(re:\s*)+/i, "")}`;
  const body = text.replaceAll("{brand}", vendor.name).replaceAll("{sender}", signature(await loadProfile(entity)));
  return db.outreachMessage.create({
    data: {
      vendorId: vendor.id,
      clientId: sent.clientId,
      toEmail: sent.toEmail,
      step: sent.step + 1,
      subject,
      body,
      status: "QUEUED",
      source: "PORTAL",
      trackingToken: newToken(),
      scheduledFor: new Date((sent.sentAt ?? new Date()).getTime() + s.followUpGapDays * DAY),
    },
  });
}

// Brands that got every follow-up from this company and stayed silent for the gap become "No reply".
export async function markNoReply(entity: Entity, now = new Date()) {
  const client = await entityClient(entity);
  const cutoff = new Date(now.getTime() - (await loadSending(entity)).followUpGapDays * DAY);
  const res = await db.vendor.updateMany({
    where: {
      outreachStatus: "CONTACTED",
      AND: [
        { outreachMessages: { some: { clientId: client.id, source: "PORTAL", status: "SENT" } } },
        { outreachMessages: { none: { status: "QUEUED" } } },
        { outreachMessages: { none: { status: "SENT", sentAt: { gt: cutoff } } } },
      ],
    },
    data: { outreachStatus: "NO_REPLY" },
  });
  return res.count;
}
