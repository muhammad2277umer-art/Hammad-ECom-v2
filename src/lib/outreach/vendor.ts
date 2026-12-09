import type { SuppressionReason } from "@prisma/client";
import { db } from "../db";

export async function isSuppressed(email: string) {
  return !!(await db.suppression.findUnique({ where: { email: email.trim().toLowerCase() } }));
}

// Adds the address to Do Not Contact; an address already listed keeps its first reason.
export async function suppress(email: string, reason: SuppressionReason, vendorId?: string | null, note?: string | null) {
  const e = email.trim().toLowerCase();
  return db.suppression.upsert({ where: { email: e }, update: {}, create: { email: e, reason, vendorId: vendorId ?? null, note: note ?? null } });
}

export async function cancelWaitingEmails(vendorId: string, reason: string) {
  await db.outreachMessage.updateMany({ where: { vendorId, status: "QUEUED" }, data: { status: "CANCELLED", failureReason: reason } });
}

// The brand asked to stop: the address is blocked and nothing more goes out.
export async function unsubscribeVendor(vendorId: string, email: string) {
  await suppress(email, "UNSUBSCRIBED", vendorId);
  await cancelWaitingEmails(vendorId, "The brand unsubscribed");
  await db.vendor.updateMany({ where: { id: vendorId, NOT: { outreachStatus: "DO_NOT_CONTACT" } }, data: { outreachStatus: "UNSUBSCRIBED" } });
}

// Every email of the brand goes on Do Not Contact and anything waiting is stopped.
export async function markDoNotContact(vendorId: string, note?: string | null) {
  const v = await db.vendor.findUniqueOrThrow({ where: { id: vendorId }, include: { contacts: { where: { type: "EMAIL" } } } });
  const emails = new Set([...v.emails, ...v.contacts.map((c) => c.value)].map((e) => e.toLowerCase()));
  for (const e of emails) await suppress(e, "DO_NOT_CONTACT", vendorId, note);
  await cancelWaitingEmails(vendorId, "Brand marked Do not contact");
  await db.vendor.update({ where: { id: vendorId }, data: { outreachStatus: "DO_NOT_CONTACT" } });
}

export async function suppressedSet(emails: string[]) {
  if (!emails.length) return new Set<string>();
  const rows = await db.suppression.findMany({ where: { email: { in: emails.map((e) => e.toLowerCase()) } }, select: { email: true } });
  return new Set(rows.map((r) => r.email));
}
