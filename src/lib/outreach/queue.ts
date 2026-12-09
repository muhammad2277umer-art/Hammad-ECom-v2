import type { OutreachDraft } from "@prisma/client";
import { db } from "../db";
import { bestEmail } from "./contacts";
import { allowsColdEmail, countryFromDomain, countryLabel } from "./countries";
import { ENTITY_LABELS, entityForTier, isEntity } from "./entities";
import { newToken } from "./links";
import { suppressedSet } from "./vendor";

// Sister brands often share one inbox; it gets one pitch per this many days.
export const SAME_ADDRESS_GAP_DAYS = 7;

export class CannotQueueEmail extends Error {}

// Turns an approved draft into an email waiting for a sending slot, after
// checking that the brand may be emailed at all.
export async function queueFirstEmail(draft: OutreachDraft, approvedBy?: string | null) {
  const vendor = await db.vendor.findUniqueOrThrow({ where: { id: draft.vendorId }, include: { contacts: true } });
  const client = await db.client.findUniqueOrThrow({ where: { id: draft.clientId } });
  const draftEntity = isEntity(client.entityKey) ? client.entityKey : null;
  const entity = entityForTier(vendor.tier);
  const emails = [...vendor.emails, ...vendor.contacts.filter((c) => c.type === "EMAIL").map((c) => c.value)];
  const recipient = bestEmail(vendor, vendor.contacts, await suppressedSet(emails));
  const siteCountry = countryFromDomain(vendor.domain);

  let reason: string | null = null;
  if (!entity) reason = "Choose the brand's tier (Hot, Mid or Low) first; it decides whether AKZamZam or SM Kareem sends the email.";
  else if (draftEntity !== entity)
    reason = `This draft was written for ${draftEntity ? ENTITY_LABELS[draftEntity] : "another company"}, but the brand's tier now puts it with ${ENTITY_LABELS[entity]}. Write new drafts.`;
  else if (!recipient)
    reason = emails.length
      ? "None of the brand's emails can be used (no-reply, legal, privacy or hiring addresses, low confidence, or on the Do Not Contact list)."
      : "The brand has no sendable email.";
  else if (vendor.country && !allowsColdEmail(vendor.country)) reason = `Brands in ${countryLabel(vendor.country)} need consent before a first email.`;
  else if (siteCountry && !allowsColdEmail(siteCountry))
    reason = `The website is in ${countryLabel(siteCountry)} (${vendor.domain}), where a first email needs consent. Check the brand's country.`;

  if (!reason && recipient) {
    const since = new Date(Date.now() - SAME_ADDRESS_GAP_DAYS * 86_400_000);
    const earlier = await db.outreachMessage.findFirst({
      where: { toEmail: recipient, vendorId: { not: vendor.id }, status: { in: ["QUEUED", "SENT"] }, OR: [{ sentAt: null }, { sentAt: { gte: since } }] },
      include: { vendor: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
    });
    if (earlier)
      reason = `${recipient}${earlier.sentAt ? ` already got an email for ${earlier.vendor.name} (sent ${earlier.sentAt.toDateString()})` : ` already has an email waiting for ${earlier.vendor.name}`}. Wait ${SAME_ADDRESS_GAP_DAYS} days or use another address.`;
    else if (vendor.outreachStatus !== "NOT_CONTACTED") reason = "This brand was already emailed.";
    else if (await db.outreachMessage.findFirst({ where: { vendorId: vendor.id, step: 0, source: "PORTAL", status: { in: ["QUEUED", "SENT"] } } }))
      reason = "A first email to this brand is already waiting or sent.";
  }
  if (reason) throw new CannotQueueEmail(reason);

  return db.outreachMessage.create({
    data: {
      vendorId: vendor.id,
      clientId: draft.clientId,
      draftId: draft.id,
      createdById: draft.reviewedById ?? approvedBy ?? null,
      toEmail: recipient,
      step: 0,
      subject: draft.subject,
      body: draft.body,
      status: "QUEUED",
      source: "PORTAL",
      trackingToken: newToken(),
    },
  });
}
