import type { BrandTier, LeadStatus, OutreachStatus, Prisma, VendorType } from "@prisma/client";
import { db } from "@/lib/db";
import { normalizeEmail, normalizePhone } from "@/lib/enrichment/contacts";
import { networkOf, profileUrl } from "@/lib/enrichment/social";
import { domain as urlDomain, host as urlHost } from "@/lib/enrichment/url";
import { nameKey } from "@/lib/outreach/contacts";
import { countryFromDomain, countryFromInput } from "@/lib/outreach/countries";
import { entityClient, entityForTier } from "@/lib/outreach/entities";
import { advanced } from "@/lib/outreach/status";
import { addContact, type ContactState } from "./contact-store";

// Imports the client's brand sheet. Rows that match a saved vendor by name (or by
// website, when the names also overlap) are merged into it: blank fields are filled,
// saved values are never overwritten (a clash is counted), and emails and phones are
// only added. The sheet's outreach history (send dates, "YES" answers, "DONE") is kept
// so brands already emailed are never emailed again as new. Importing twice changes nothing.

export const COLUMNS = {
  name: { label: "Brand name", guess: ["brand", "brand name", "brand_name", "name"] },
  category: { label: "Category", guess: ["category", "brand category", "amazon category", "niche", "brand niche"] },
  country: { label: "Country", guess: ["country", "marketplace", "region"] },
  tier: { label: "Tier", guess: ["tier", "brand tier", "lead tier", "priority", "deal", "deal type", "hot/mid/low"] },
  businessType: { label: "Type", guess: ["type", "business type", "company type", "brand type", "lead type"] },
  website: { label: "Website", guess: ["website", "website url", "web site", "url", "site", "domain", "contacts through website", "contact page"] },
  emails: { label: "Email(s)", guess: ["email", "emails", "email address", "e-mail", "mail", "contact email"] },
  phones: { label: "Phone(s)", guess: ["phone", "phones", "phone no", "phone no.", "phone number", "phone #", "contact number", "tel"] },
  notes: { label: "Notes", guess: ["notes", "note", "comments", "remarks"] },
  firstEmailSentOn: { label: "First email sent on", guess: ["mail send date", "email sent date", "first email date", "sent date", "date sent"] },
  followUpSentOn: { label: "Follow-up sent on", guess: ["followup mail date", "follow up mail date", "followup date", "follow up date"] },
  response: { label: "Replied with interest", guess: ["response", "reply", "replied"] },
  followUpResponse: { label: "Replied to the follow-up with interest", guess: ["followup response", "follow up response"] },
} as const;
export type Column = keyof typeof COLUMNS;

const BLANK_MARKERS = ["-", "--", ".", "no", "n/a", "na", "none", "nil", "null"];
const BUSINESS_TYPES: [string, string][] = [
  ["brand", "brand"], ["supplier", "supplier"], ["manufactur", "manufacturer"], ["wholesale", "wholesaler"],
  ["vendor", "vendor"], ["distribut", "distributor"], ["resell", "reseller"],
];

const norm = (h: string) => h.toLowerCase().replace(/\s+/g, " ").trim();

// Which sheet column feeds each field, by header name.
export function guessColumns(header: string[]): Partial<Record<Column, number>> {
  const map: Partial<Record<Column, number>> = {};
  const used = new Set<number>();
  for (const [col, { guess }] of Object.entries(COLUMNS) as [Column, (typeof COLUMNS)[Column]][]) {
    const i = header.findIndex((h, idx) => !used.has(idx) && (guess as readonly string[]).includes(norm(h)));
    if (i >= 0) {
      map[col] = i;
      used.add(i);
    }
  }
  return map;
}

export function tierFromInput(input: string | null): BrandTier | null {
  const v = (input ?? "").toLowerCase().replace(/[^a-z]+/g, " ").trim();
  if (!v) return null;
  if (/^(hot|high|top|a )/.test(v) || v === "a") return "HOT";
  if (/^(mid|medium|b )/.test(v) || v === "b") return "MID";
  if (/^(low|c )/.test(v) || v === "c") return "LOW";
  return null;
}

export function businessTypeFromInput(input: string | null): string | null {
  const v = (input ?? "").toLowerCase().replace(/[^a-z]+/g, "");
  return v ? (BUSINESS_TYPES.find(([prefix]) => v.startsWith(prefix))?.[1] ?? null) : null;
}

// Which tab a vendor belongs on, by the type the sheet gave.
export function vendorTypeFor(businessType: string | null): VendorType {
  if (businessType === "reseller") return "RETAILER";
  if (businessType && ["wholesaler", "distributor", "supplier", "vendor"].includes(businessType)) return "WHOLESALER";
  return "BRAND";
}

// Marketplace placeholders for products without a brand, such as "Generic".
export function isGenericListingName(name: string) {
  const n = name.replace(/[\s\p{P}]+/gu, "").toLowerCase();
  return ["generic", "unbranded", "nobrand", "nonbranded", "nonbrand", "nobrandname", "ノーブランド", "ノーブランド品"].includes(n);
}

// Every URL-looking token in a block of text, with or without a scheme.
function extractUrls(text: string) {
  return [...new Set(text.match(/(?<![@\w.])(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s,;"'<>]*)?/gi) ?? [])];
}

// Dates as written ("2026-09-07", "9/7/2026") or Excel day numbers; undefined when unreadable.
function parseDate(v: string | null): Date | null | undefined {
  if (!v) return null;
  if (/^\d+(\.\d+)?$/.test(v)) return new Date(Date.UTC(1899, 11, 30) + Math.trunc(Number(v)) * 86_400_000);
  const iso = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return new Date(Date.UTC(+iso[1], +iso[2] - 1, +iso[3]));
  const us = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (us) return new Date(Date.UTC(us[3].length === 2 ? 2000 + +us[3] : +us[3], +us[1] - 1, +us[2]));
  const t = Date.parse(v);
  return Number.isNaN(t) ? undefined : new Date(t);
}

class Row {
  constructor(private cells: string[], private map: Partial<Record<Column, number>>) {}

  raw(col: Column) {
    const i = this.map[col];
    return i === undefined ? "" : (this.cells[i] ?? "");
  }

  // Trimmed, without Excel's leading "=", and null for placeholders such as "-" or "NO".
  value(col: Column): string | null {
    const v = this.raw(col).trim().replace(/^=+/, "").trim();
    return v === "" || BLANK_MARKERS.includes(v.toLowerCase()) ? null : v;
  }

  split(v: string | null, sep: RegExp) {
    return (v ?? "").split(sep).map((x) => x.replace(/^[\s=]+|[\s=]+$/g, "")).filter((x) => x !== "" && !BLANK_MARKERS.includes(x.toLowerCase()));
  }

  // The client writes "DONE" in the website column when a brand accepted the proposal.
  isDone() {
    return this.raw("website").trim().toUpperCase() === "DONE";
  }

  // The website column, or a site link typed into the email column by mistake.
  website() {
    const w = this.isDone() ? null : this.value("website");
    return w ?? this.split(this.value("emails"), /[\s,;]+/).find((t) => !t.includes("@") && urlHost(t) !== null) ?? null;
  }

  // "a@x.com / b@x.com" gives two; site links are left to website().
  emails() {
    return this.split(this.value("emails"), /[\s,;]+/)
      .filter((t) => /[a-z0-9]/i.test(t) && !(!t.includes("@") && urlHost(t) !== null))
      .flatMap((t) => (t.includes("@") ? this.split(t, /\/+/) : [t]));
  }

  phones() {
    return this.split(this.value("phones"), /[,;/\n]+/);
  }

  // Social links are collected from every cell, so one column per network works too.
  socialLinks() {
    return this.cells.flatMap(extractUrls).filter((u) => networkOf(u) !== null);
  }

  isYes(col: Column) {
    return ["yes", "y", "true", "1", "interested"].includes((this.value(col) ?? "").toLowerCase());
  }
}

export type ImportResult = {
  created: number; updated: number; unchanged: number; skippedValues: number; countriesFromWebsite: number;
  failed: { row: number; reason: string }[]; newVendorIds: string[];
};

type Loaded = Prisma.VendorGetPayload<{ include: { contacts: true; category: true } }>;

async function findVendor(name: string, website: string | null): Promise<Loaded | null> {
  const key = nameKey(name);
  const include = { contacts: true, category: true } as const;
  const byName = await db.vendor.findFirst({
    where: { OR: [{ nameKey: key }, { nameKey: null, name: { equals: name.trim(), mode: "insensitive" } }] },
    include,
  });
  if (byName) return byName;
  const domain = urlDomain(website);
  const byWebsite = domain ? await db.vendor.findUnique({ where: { domain }, include }) : null;
  // Sister brands often list their parent company's site; a shared website alone must not fold one brand into another.
  const otherKey = byWebsite?.nameKey ?? (byWebsite ? nameKey(byWebsite.name) : "");
  return byWebsite && (otherKey.includes(key) || key.includes(otherKey)) ? byWebsite : null;
}

export async function importRows(rows: string[][], defaultCountry: string | null): Promise<ImportResult & { columns: Partial<Record<Column, number>> }> {
  const [header, ...body] = rows;
  if (!header) throw new Error("The sheet is empty.");
  const columns = guessColumns(header);
  if (columns.name === undefined) {
    throw new Error(`No brand name column found. Name one of the columns "Brand", "Brand name" or "Name". Columns in the sheet: ${header.filter(Boolean).join(", ")}`);
  }
  const result: ImportResult = { created: 0, updated: 0, unchanged: 0, skippedValues: 0, countriesFromWebsite: 0, failed: [], newVendorIds: [] };
  const categories = new Map((await db.category.findMany()).map((c) => [c.name.toLowerCase(), c]));

  for (const [index, cells] of body.entries()) {
    const row = new Row(cells, columns);
    const rowNumber = index + 2;
    const name = row.value("name");
    if (!name) {
      result.failed.push({ row: rowNumber, reason: "No brand name" });
      continue;
    }
    if (name.length > 255 || isGenericListingName(name)) {
      result.failed.push({ row: rowNumber, reason: name.length > 255 ? "Name too long" : `"${name}" is a generic or unbranded listing, not a brand` });
      continue;
    }
    try {
      const outcome = await mergeRow(row, name, defaultCountry, categories);
      result.skippedValues += outcome.skipped;
      if (outcome.countryFromWebsite) result.countriesFromWebsite++;
      if (outcome.created) {
        result.created++;
        result.newVendorIds.push(outcome.id);
      } else if (outcome.changed) result.updated++;
      else result.unchanged++;
    } catch (err) {
      result.failed.push({ row: rowNumber, reason: err instanceof Error ? err.message : String(err) });
    }
  }
  return { ...result, columns };
}

async function mergeRow(row: Row, name: string, defaultCountry: string | null, categories: Map<string, { id: string; name: string }>) {
  let website = row.website();
  const socialUrls = row.socialLinks();
  // Sheets often put an Instagram or Amazon link in the website column.
  if (website && networkOf(website) !== null) {
    socialUrls.push(website);
    website = null;
  }

  const existing = await findVendor(name, website);
  let skipped = 0;
  const data: Prisma.VendorUncheckedUpdateInput = {};
  const cur = {
    country: existing?.country ?? null, categoryId: existing?.categoryId ?? null, categoryName: existing?.category?.name ?? null,
    tier: existing?.tier ?? null, businessType: existing?.businessType ?? null, websites: existing?.websites ?? [],
    domain: existing?.domain ?? null, description: existing?.description ?? null, socials: existing?.socials ?? [],
  };

  // Country first: phone numbers are read using it. The default only fills a blank.
  const countryIn = row.value("country") ?? (cur.country === null ? defaultCountry : null);
  if (countryIn) {
    const c = countryFromInput(countryIn);
    if (!c) skipped++;
    else if (!cur.country) data.country = cur.country = c;
    else if (cur.country !== c) skipped++;
  }

  const categoryIn = row.value("category");
  if (categoryIn) {
    if (!cur.categoryId) {
      let cat = categories.get(categoryIn.toLowerCase());
      if (!cat) {
        cat = await db.category.upsert({ where: { name: categoryIn }, update: {}, create: { name: categoryIn } });
        categories.set(categoryIn.toLowerCase(), cat);
      }
      data.categoryId = cat.id;
    } else if ((cur.categoryName ?? "").toLowerCase() !== categoryIn.toLowerCase()) skipped++;
  }

  const tierIn = row.value("tier");
  if (tierIn) {
    const t = tierFromInput(tierIn);
    if (!t) skipped++;
    else if (!cur.tier) {
      data.tier = cur.tier = t;
      // The tier decides which company emails the brand.
      data.clientId = (await entityClient(entityForTier(t)!)).id;
    } else if (cur.tier !== t) skipped++;
  }

  const typeIn = row.value("businessType");
  if (typeIn) {
    const b = businessTypeFromInput(typeIn);
    if (!b) skipped++;
    else if (!cur.businessType) data.businessType = cur.businessType = b;
    else if (cur.businessType !== b) skipped++;
  }

  let countryFromWebsite = false;
  if (website) {
    const d = urlDomain(website);
    if (!d) skipped++;
    else if (urlDomain(cur.websites[0]) !== d) {
      const taken = await db.vendor.findFirst({ where: { domain: d, ...(existing ? { NOT: { id: existing.id } } : {}) }, select: { id: true } });
      if (cur.websites.length > 0 || taken) skipped++;
      else {
        data.websites = [website];
        data.domain = d;
        // A country domain ending ("brand.co.uk", "brand.de") says where the brand is, whatever the sheet's default said.
        const fromSite = countryFromDomain(d);
        if (fromSite && fromSite !== cur.country) {
          countryFromWebsite = cur.country !== null;
          data.country = cur.country = fromSite;
        }
      }
    }
  }

  const notes = row.value("notes");
  if (notes) {
    if (!cur.description) data.description = notes.trim();
    else if (cur.description.replace(/\s+/g, " ").trim() !== notes.replace(/\s+/g, " ").trim()) skipped++;
  }

  if (socialUrls.length) {
    const links = [...cur.socials];
    for (const raw of socialUrls) {
      const url = profileUrl(raw);
      if (!url) {
        skipped++;
        continue;
      }
      const have = links.find((l) => networkOf(l) === networkOf(url));
      if (!have) links.push(url);
      else if (have.toLowerCase() !== url.toLowerCase()) skipped++;
    }
    if (links.length !== cur.socials.length) data.socials = links;
  }

  let vendor: Loaded;
  let created = false;
  if (existing) {
    vendor = Object.keys(data).length ? await db.vendor.update({ where: { id: existing.id }, data, include: { contacts: true, category: true } }) : existing;
  } else {
    created = true;
    const businessType = (data.businessType as string | undefined) ?? null;
    vendor = await db.vendor.create({
      data: { ...(data as Prisma.VendorUncheckedCreateInput), name, nameKey: await freeNameKey(name), type: vendorTypeFor(businessType), source: "IMPORT" },
      include: { contacts: true, category: true },
    });
  }

  const state: ContactState = { id: vendor.id, country: vendor.country, emails: vendor.emails, phones: vendor.phones, contacts: vendor.contacts };
  let contactsAdded = 0;
  for (const [type, values] of [["EMAIL", row.emails()], ["PHONE", row.phones()]] as const) {
    for (const v of values) {
      const valid = type === "EMAIL" ? normalizeEmail(v) : normalizePhone(v, vendor.country);
      if (!valid) {
        skipped++;
        continue;
      }
      if (await addContact(state, type, v, "IMPORT")) contactsAdded++;
    }
  }

  const historyChanged = await recordHistory(vendor.id, row);
  return { id: vendor.id, created, changed: Object.keys(data).length > 0 || contactsAdded > 0 || historyChanged, skipped, countryFromWebsite };
}

// nameKey is unique: a second vendor with the same name (on another tab) keeps none.
async function freeNameKey(name: string) {
  const key = nameKey(name);
  return (await db.vendor.findUnique({ where: { nameKey: key }, select: { id: true } })) ? null : key;
}

// Outreach the client did before the portal existed, from the sheet's send dates and answers.
async function recordHistory(vendorId: string, row: Row) {
  const first = parseDate(row.value("firstEmailSentOn"));
  const followUp = parseDate(row.value("followUpSentOn"));
  const interested = row.isYes("response") || row.isYes("followUpResponse");
  const done = row.isDone();
  if (!first && !followUp && !interested && !done) return false;

  const v = await db.vendor.findUniqueOrThrow({ where: { id: vendorId }, include: { contacts: { where: { type: "EMAIL" }, orderBy: { createdAt: "asc" }, take: 1 } } });
  let added = false;
  for (const [step, sentOn] of [[0, first], [1, followUp]] as const) {
    if (!sentOn) continue;
    const has = await db.outreachMessage.findFirst({ where: { vendorId, source: "HISTORY", step }, select: { id: true } });
    if (has) continue;
    // Emails from the client's sheet were sent by AKZamZam unless the brand is another company's.
    const client = await entityClient(entityForTier(v.tier) ?? "akzamzam");
    await db.outreachMessage.create({
      data: { vendorId, clientId: client.id, source: "HISTORY", step, status: "SENT", sentAt: sentOn, toEmail: v.contacts[0]?.value ?? v.emails[0] ?? null },
    });
    added = true;
  }

  const next: OutreachStatus | null = done ? "DONE" : interested ? "INTERESTED" : first || followUp ? "CONTACTED" : null;
  const outreachStatus = next ? advanced(v.outreachStatus, next) : v.outreachStatus;
  const dates = [first, followUp, v.lastContactedAt].filter((d): d is Date => d instanceof Date);
  const lastContactedAt = dates.length ? new Date(Math.max(...dates.map((d) => d.getTime()))) : null;
  // The Vendors pipeline moves along with it.
  const status: LeadStatus = v.status !== "UNTOUCHED" ? v.status : outreachStatus === "INTERESTED" || outreachStatus === "DONE" ? "FOLLOW_UP" : outreachStatus !== "NOT_CONTACTED" ? "EMAILED" : v.status;
  const changed = outreachStatus !== v.outreachStatus || lastContactedAt?.getTime() !== v.lastContactedAt?.getTime() || status !== v.status;
  if (changed) {
    await db.vendor.update({
      where: { id: vendorId },
      data: { outreachStatus, lastContactedAt, status, lastEmailedAt: lastContactedAt, firstEmailedAt: v.firstEmailedAt ?? first ?? followUp ?? null },
    });
  }
  return added || changed;
}
