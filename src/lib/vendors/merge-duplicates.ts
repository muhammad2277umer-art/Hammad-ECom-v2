import type { OutreachStatus, Vendor } from "@prisma/client";
import { db } from "@/lib/db";
import { refresh } from "@/lib/enrichment/enricher";
import { networkOf } from "@/lib/enrichment/social";
import { RANK } from "@/lib/outreach/status";
import { cancelWaitingEmails, markDoNotContact } from "@/lib/outreach/vendor";

// Merges a duplicate vendor into the one kept: contacts, drafts, emails, replies,
// products and notes all move over; the kept vendor's saved values stay and the
// duplicate only fills blanks. Then the duplicate is deleted.

export class CannotMerge extends Error {}

const inOutreach = async (id: string) =>
  (await db.outreachMessage.count({ where: { vendorId: id, status: { in: ["QUEUED", "SENT"] }, source: "PORTAL" } })) > 0;

// The one to keep: in the outreach, ready, more contacts, older.
export async function suggestKeep(a: Vendor, b: Vendor) {
  const score = async (v: Vendor) => [
    (await inOutreach(v.id)) ? 1 : 0, v.enrichmentStatus === "READY" ? 1 : 0, await db.vendorContact.count({ where: { vendorId: v.id } }), -v.createdAt.getTime(),
  ];
  const [sa, sb] = [await score(a), await score(b)];
  for (let i = 0; i < sa.length; i++) if (sa[i] !== sb[i]) return sb[i] > sa[i] ? b : a;
  return a;
}

function furtherStatus(kept: OutreachStatus, other: OutreachStatus): OutreachStatus {
  for (const blocking of ["DO_NOT_CONTACT", "UNSUBSCRIBED"] as const) if (kept === blocking || other === blocking) return blocking;
  return RANK[other] > RANK[kept] ? other : kept;
}

export async function mergeVendors(keepId: string, duplicateId: string) {
  if (keepId === duplicateId) throw new CannotMerge("A vendor cannot be merged into itself.");
  const [keep, dup] = await Promise.all([
    db.vendor.findUniqueOrThrow({ where: { id: keepId }, include: { contacts: true } }),
    db.vendor.findUniqueOrThrow({ where: { id: duplicateId }, include: { contacts: true } }),
  ]);
  // Follow-ups are planned per vendor, so two started email threads would get mixed up.
  if ((await inOutreach(keep.id)) && (await inOutreach(dup.id))) {
    throw new CannotMerge(`${keep.name} and ${dup.name} both have emails in the outreach, and merging would mix their email threads. Keep them apart, or mark one Do not contact.`);
  }

  await db.$transaction(async (tx) => {
    const saved = new Map(keep.contacts.map((c) => [`${c.type}|${c.value}`, c]));
    for (const c of dup.contacts) {
      const same = saved.get(`${c.type}|${c.value}`);
      if (!same) {
        await tx.vendorContact.update({ where: { id: c.id }, data: { vendorId: keep.id } });
        continue;
      }
      await tx.vendorContact.update({
        where: { id: same.id },
        data: { sourceUrl: same.sourceUrl ?? c.sourceUrl, ...(same.confidence ? {} : { confidence: c.confidence, checkedAt: c.checkedAt }) },
      });
      await tx.vendorContact.delete({ where: { id: c.id } });
    }
    const offset = (await tx.outreachDraft.aggregate({ where: { vendorId: keep.id }, _max: { position: true } }))._max.position ?? 0;
    for (const d of await tx.outreachDraft.findMany({ where: { vendorId: dup.id } })) {
      await tx.outreachDraft.update({ where: { id: d.id }, data: { vendorId: keep.id, position: d.position + offset } });
    }
    const move = { where: { vendorId: dup.id }, data: { vendorId: keep.id } };
    await tx.outreachMessage.updateMany(move);
    await tx.outreachReply.updateMany(move);
    await tx.suppression.updateMany(move);
    await tx.aiUsage.updateMany(move);
    await tx.product.updateMany(move);
    await tx.activity.updateMany(move);
    await tx.purchaseItem.updateMany(move);
    await tx.emailMessage.updateMany(move);
    // Deleted before the kept vendor saves, so its website and name are free to take over.
    await tx.vendor.delete({ where: { id: dup.id } });

    const socials = [...keep.socials];
    for (const s of dup.socials) if (!socials.some((k) => networkOf(k) === networkOf(s))) socials.push(s);
    const otherNotes = dup.description?.trim() && dup.description.replace(/\s+/g, " ").trim() !== (keep.description ?? "").replace(/\s+/g, " ").trim()
      ? `From ${dup.name}: ${dup.description.trim()}` : null;
    const dates = [keep.lastContactedAt, dup.lastContactedAt].filter((d): d is Date => !!d);
    await tx.vendor.update({
      where: { id: keep.id },
      data: {
        categoryId: keep.categoryId ?? dup.categoryId,
        country: keep.country ?? dup.country,
        tier: keep.tier ?? dup.tier,
        clientId: keep.clientId ?? dup.clientId,
        businessType: keep.businessType ?? dup.businessType,
        websites: keep.websites.length ? keep.websites : dup.websites,
        domain: keep.domain ?? dup.domain,
        aboutText: keep.aboutText?.trim() ? keep.aboutText : dup.aboutText,
        personalNote: keep.personalNote?.trim() ? keep.personalNote : dup.personalNote,
        emails: [...new Set([...keep.emails, ...dup.emails])],
        phones: [...new Set([...keep.phones, ...dup.phones])],
        socials,
        description: [keep.description?.trim(), otherNotes, `Merged with ${dup.name} on ${new Date().toISOString().slice(0, 10)}.`].filter(Boolean).join("\n\n"),
        outreachStatus: furtherStatus(keep.outreachStatus, dup.outreachStatus),
        lastContactedAt: dates.length ? new Date(Math.max(...dates.map((d) => d.getTime()))) : null,
        nameKey: keep.nameKey ?? dup.nameKey,
        legacyId: keep.legacyId ?? dup.legacyId,
      },
    });
  });

  const kept = await db.vendor.findUniqueOrThrow({ where: { id: keep.id } });
  const note = `Merged with ${dup.name}`;
  if (kept.outreachStatus === "DO_NOT_CONTACT") await markDoNotContact(kept.id, note);
  else if (kept.outreachStatus === "UNSUBSCRIBED") await cancelWaitingEmails(kept.id, `${note}, which unsubscribed`);
  if (["READY", "NEEDS_REVIEW"].includes(keep.enrichmentStatus) || dup.enrichmentStatus === "READY") await refresh(kept.id);
  return { keep: kept, duplicate: dup };
}
