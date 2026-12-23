import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { normalizePhone } from "@/lib/enrichment/contacts";
import { formatPhone } from "@/lib/enrichment/contacts";
import { PLACEHOLDER_DOMAINS } from "@/lib/enrichment/extractor";
import { mainWebsite } from "@/lib/enrichment/sync";
import { registrableDomain } from "@/lib/enrichment/url";
import { nameAppearsIn, nameKey } from "@/lib/outreach/contacts";
import { countryFromDomain, countryLabel } from "@/lib/outreach/countries";
import { getSetting, putSetting } from "@/lib/outreach/settings";
import { isGenericListingName } from "@/lib/vendors/importer";

// Checks the vendor data for what automatic rules cannot settle: likely duplicates, a
// website that may belong to someone else, junk contacts. A person decides; an item
// marked "Looks fine" stays hidden until its details change.

const CHECKED = "data_health_checked";
const PLATFORM_HOSTS = ["myshopify.com", "wixsite.com", "square.site", "amazon.", "etsy.com", "ebay.", "walmart.com", "linktr.ee", "facebook.com", "instagram.com"];

export type CheckKey = "generic_name" | "duplicates" | "country" | "website" | "platform" | "junk_contacts" | "shared_email" | "no_about";
export type Item = { key: string; vendorId: string; vendor: string; detail: string; otherId?: string; country?: string; contactId?: string; contactIds?: string[] };
export type Check = { key: CheckKey; title: string; description: string; items: Item[] };

type V = Prisma.VendorGetPayload<{ include: { contacts: true } }>;

const item = (v: V, key: string, detail: string, extra: Partial<Item> = {}): Item => ({ key, vendorId: v.id, vendor: v.name, detail, ...extra });

function genericNames(vs: V[]) {
  return vs.filter((v) => isGenericListingName(v.name) && v.outreachStatus !== "DO_NOT_CONTACT").map((v) => item(v, v.id, "Not a brand"));
}

// A name that starts or ends with another vendor's whole name ("Glymed Plus" and "Glymed").
function possibleDuplicates(vs: V[]) {
  const byKey = new Map<string, V>();
  for (const v of vs) {
    const k = v.nameKey ?? nameKey(v.name);
    if (k.length >= 4 && !byKey.has(k)) byKey.set(k, v);
  }
  const pairs = new Map<string, Item>();
  for (const [key, v] of byKey) {
    for (let len = 4; len < key.length; len++) {
      for (const part of [key.slice(0, len), key.slice(-len)]) {
        const other = byKey.get(part);
        if (!other || other.id === v.id) continue;
        const [a, b] = v.createdAt <= other.createdAt ? [v, other] : [other, v];
        pairs.set(`${a.id}-${b.id}`, item(a, `${a.id}-${b.id}`, `Looks like ${b.name}`, { otherId: b.id }));
      }
    }
  }
  return [...pairs.values()];
}

function countryMismatches(vs: V[]) {
  return vs.flatMap((v) => {
    const c = countryFromDomain(v.domain);
    return c && c !== v.country ? [item(v, `${v.id}-${v.domain}-${v.country}`, `${v.domain} is ${countryLabel(c)}, the vendor is set to ${v.country ? countryLabel(v.country) : "no country"}`, { country: c })] : [];
  });
}

function websitesWithoutTheName(vs: V[]) {
  return vs.filter((v) => v.domain && !nameAppearsIn(v.name, (registrableDomain(v.domain) ?? v.domain).split(".")[0]))
    .map((v) => item(v, `${v.id}-${v.domain}`, mainWebsite(v.websites) ?? v.domain!));
}

function platformWebsites(vs: V[]) {
  return vs.filter((v) => v.domain && PLATFORM_HOSTS.some((h) => v.domain!.includes(h)))
    .map((v) => item(v, `${v.id}-${v.domain}`, mainWebsite(v.websites) ?? v.domain!));
}

function junkContacts(vs: V[]) {
  return vs.flatMap((v) => v.contacts
    .filter((c) => (c.type === "EMAIL" ? PLACEHOLDER_DOMAINS.has(c.value.split("@")[1] ?? "") : normalizePhone(c.value, v.country) === null))
    .map((c) => item(v, `${v.id}-${c.value}`, c.type === "PHONE" ? formatPhone(c.value) : c.value, { contactId: c.id })));
}

function sharedEmails(vs: V[]) {
  const byEmail = new Map<string, { v: V; contactId: string }[]>();
  for (const v of vs) for (const c of v.contacts) if (c.type === "EMAIL") byEmail.set(c.value, [...(byEmail.get(c.value) ?? []), { v, contactId: c.id }]);
  return [...byEmail.entries()].filter(([, l]) => l.length > 1).map(([email, l]) =>
    item(l[0].v, `${email}-${l.map((x) => x.v.id).join("-")}`, `${email} is also on ${l.slice(1).map((x) => x.v.name).join(", ")}`, { contactIds: l.map((x) => x.contactId) }));
}

function readyWithoutAbout(vs: V[]) {
  return vs.filter((v) => v.clientId && v.enrichmentStatus === "READY" && v.outreachStatus === "NOT_CONTACTED" && !v.aboutText?.trim())
    .map((v) => item(v, v.id, mainWebsite(v.websites) ?? "No website"));
}

export async function checks(): Promise<Check[]> {
  const vs = await db.vendor.findMany({ include: { contacts: true }, orderBy: { name: "asc" } });
  const checked = new Set(await checkedKeys());
  const list: [CheckKey, string, string, Item[]][] = [
    ["generic_name", "Not a brand name", 'Marketplace placeholders such as "Generic". Mark them Do not contact or delete them.', genericNames(vs)],
    ["duplicates", "Possible duplicates", "One name contains the other. Merge them if they are the same brand.", possibleDuplicates(vs)],
    ["country", "Country differs from the website", "The website's country ending says another country. Check which one is right.", countryMismatches(vs)],
    ["website", "Website without the vendor's name", "Often a parent company or a distributor; sometimes a wrong site.", websitesWithoutTheName(vs)],
    ["platform", "Website is a marketplace or shop-builder address", "Look for the brand's own domain.", platformWebsites(vs)],
    ["junk_contacts", "Placeholder emails and invalid phone numbers", "Left over from website templates. Remove them.", junkContacts(vs)],
    ["shared_email", "One email on several vendors", "Usually sister brands; they share one inbox, so only one gets a pitch per week. Remove the address where it does not belong.", sharedEmails(vs)],
    ["no_about", "Ready to email, but nothing known about the brand", "Drafts will be generic. Add a line about what the brand sells.", readyWithoutAbout(vs)],
  ];
  return list.map(([key, title, description, items]) => ({
    key, title, description,
    items: items.map((i) => ({ ...i, key: `${key}:${i.key}` })).filter((i) => !checked.has(i.key)),
  }));
}

async function checkedKeys() {
  return (await getSetting<string[]>(CHECKED)) ?? [];
}

// Hides an item for good; it comes back only if its details change.
export async function markChecked(itemKey: string) {
  const keys = await checkedKeys();
  if (!keys.includes(itemKey)) await putSetting(CHECKED, [...keys, itemKey]);
}
