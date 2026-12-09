"use server";

import { revalidatePath } from "next/cache";
import { markChecked } from "@/lib/data-health";
import { db } from "@/lib/db";
import { queueEnrichment, refresh } from "@/lib/enrichment/enricher";
import { mainWebsite } from "@/lib/enrichment/sync";
import { domain as urlDomain, host as urlHost, registrableDomain } from "@/lib/enrichment/url";
import { runAction, str } from "@/lib/form";
import { countryFromDomain, countryLabel } from "@/lib/outreach/countries";
import { markDoNotContact } from "@/lib/outreach/vendor";
import { mergeVendors } from "@/lib/vendors/merge-duplicates";
import { requireRole } from "@/lib/session";

const HERE = "/data-health";

function done<T>(fn: (form: FormData) => Promise<T>) {
  return async (form: FormData) =>
    runAction(HERE, async () => {
      await requireRole("ADMIN", "MANAGER");
      const msg = await fn(form);
      const item = str(form, "item");
      if (item) await markChecked(item);
      revalidatePath(HERE);
      revalidatePath("/vendors", "layout");
      return typeof msg === "string" ? msg : undefined;
    });
}

// Contacts found on a website, for when that website turns out not to be the vendor's.
async function removeContactsFoundOn(vendorId: string, domain: string) {
  const site = registrableDomain(domain);
  const found = (await db.vendorContact.findMany({ where: { vendorId, sourceUrl: { not: null } } }))
    .filter((c) => registrableDomain(urlHost(c.sourceUrl)) === site);
  await removeContacts(found.map((c) => c.id));
}

async function removeContacts(ids: string[]) {
  for (const id of ids) {
    const c = await db.vendorContact.delete({ where: { id } });
    const v = await db.vendor.findUniqueOrThrow({ where: { id: c.vendorId } });
    await db.vendor.update({ where: { id: v.id }, data: { emails: v.emails.filter((e) => e.toLowerCase() !== c.value), phones: v.phones.filter((p) => p !== c.value) } });
  }
}

export const looksFine = done(async () => "Marked as checked");

export const dhDoNotContact = done(async (form) => {
  const id = str(form, "vendorId")!;
  await markDoNotContact(id, "Not a brand name");
  return "This vendor will not be emailed";
});

export const dhDelete = done(async (form) => {
  const id = str(form, "vendorId")!;
  if (await db.outreachMessage.count({ where: { vendorId: id } })) throw new Error("This vendor has emails in the outreach. Deleting it would lose that history; mark it Do not contact instead.");
  const v = await db.vendor.delete({ where: { id } });
  return `${v.name} deleted`;
});

export const dhMerge = done(async (form) => {
  const keep = str(form, "keep")!;
  const ids = [str(form, "vendorId")!, str(form, "otherId")!];
  const r = await mergeVendors(keep, ids.find((i) => i !== keep)!);
  return `${r.duplicate.name} merged into ${r.keep.name}`;
});

export const dhUseWebsiteCountry = done(async (form) => {
  const v = await db.vendor.findUniqueOrThrow({ where: { id: str(form, "vendorId")! } });
  const c = countryFromDomain(v.domain);
  if (!c) throw new Error(`${v.name}'s website has no country ending any more.`);
  await db.vendor.update({ where: { id: v.id }, data: { country: c } });
  return `${v.name} is now in ${countryLabel(c)}`;
});

export const dhChangeWebsite = done(async (form) => {
  const v = await db.vendor.findUniqueOrThrow({ where: { id: str(form, "vendorId")! } });
  const website = str(form, "website");
  const d = urlDomain(website);
  if (!website || !d) throw new Error("Enter the vendor's own website, such as brand.com.");
  if (d === v.domain) throw new Error("That is the same website.");
  const taken = await db.vendor.findFirst({ where: { domain: d, NOT: { id: v.id } } });
  if (taken) throw new Error(`${d} already belongs to ${taken.name}.`);
  if (str(form, "removeOld") && v.domain) await removeContactsFoundOn(v.id, v.domain);
  const old = mainWebsite(v.websites);
  await db.vendor.update({
    where: { id: v.id },
    data: { websites: [website, ...v.websites.filter((w) => w !== old)], domain: d, ...(countryFromDomain(d) ? { country: countryFromDomain(d) } : {}) },
  });
  await queueEnrichment([v.id]);
  return `Searching ${d} for contacts`;
});

export const dhRemoveWebsite = done(async (form) => {
  const v = await db.vendor.findUniqueOrThrow({ where: { id: str(form, "vendorId")! } });
  if (!v.domain) return;
  if (str(form, "removeOld")) await removeContactsFoundOn(v.id, v.domain);
  const old = mainWebsite(v.websites);
  await db.vendor.update({ where: { id: v.id }, data: { websites: v.websites.filter((w) => w !== old), domain: null } });
  await refresh(v.id);
  return `${v.domain} removed from ${v.name}`;
});

export const dhRemoveContact = done(async (form) => {
  const c = await db.vendorContact.findUniqueOrThrow({ where: { id: str(form, "contactId")! } });
  await removeContacts([c.id]);
  await refresh(c.vendorId);
  return `${c.value} removed`;
});

export const dhRemoveShared = done(async (form) => {
  const ids = form.getAll("contactIds").filter((x): x is string => typeof x === "string");
  if (!ids.length) throw new Error("Tick the vendors the address does not belong to.");
  const contacts = await db.vendorContact.findMany({ where: { id: { in: ids } } });
  await removeContacts(contacts.map((c) => c.id));
  for (const c of contacts) await refresh(c.vendorId);
  return `Removed from ${contacts.length} vendor${contacts.length === 1 ? "" : "s"}`;
});

export const dhAddAbout = done(async (form) => {
  const text = str(form, "aboutText");
  if (!text) throw new Error("Write a line about what the brand sells.");
  const v = await db.vendor.update({ where: { id: str(form, "vendorId")! }, data: { aboutText: text.slice(0, 4000) } });
  return `About text saved for ${v.name}`;
});

export const dhSearchAgain = async (form: FormData) =>
  runAction(HERE, async () => {
    await requireRole("ADMIN", "MANAGER");
    const v = await db.vendor.findUniqueOrThrow({ where: { id: str(form, "vendorId")! } });
    if (!mainWebsite(v.websites)) throw new Error(`${v.name} has no website to search. Add it on the vendor page first.`);
    await queueEnrichment([v.id]);
    revalidatePath(HERE);
    return `Searching ${v.domain ?? v.name} again`;
  });
