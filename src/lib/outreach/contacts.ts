import type { Vendor, VendorContact } from "@prisma/client";

// Picks the address an outreach email goes to, ranked the way the PHP CRM did.

export const FREE_MAIL = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "hotmail.com", "outlook.com", "live.com", "msn.com",
  "aol.com", "icloud.com", "me.com", "protonmail.com", "proton.me", "gmx.com", "mail.com", "yandex.com",
]);

// Mailbox words in the order they suit a wholesale pitch; a person's name ranks 2.
const ROLE_PRIORITY: [number, string[]][] = [
  [0, ["wholesale", "sales", "partnerships", "partnership", "partner", "partners", "b2b", "distribution", "distributor", "trade", "business", "retail"]],
  [1, ["info", "hello", "contact", "hi", "team", "office", "enquiries", "inquiries", "enquiry", "inquiry"]],
  [3, ["support", "help", "care", "service", "customerservice", "customercare", "cs", "orders", "returns"]],
  [4, ["press", "pr", "media", "news"]],
];

// Automated, legal, privacy, hiring and accounts mailboxes never get a sales email.
const NEVER_WORDS = new Set([
  "noreply", "donotreply", "postmaster", "mailerdaemon", "abuse", "unsubscribe", "bounce", "bounces",
  "privacy", "privacypolicy", "datapolicy", "dataprotection", "legal", "dpo", "dsb", "gdpr", "ccpa", "copyright",
  "hr", "careers", "career", "jobs", "job", "recruitment", "recruiting", "talent",
  "webmaster", "accounting", "billing", "invoice", "invoices", "payable", "payables", "compliance", "security",
  "investor", "investors", "ir",
]);
const NEVER_FRAGMENTS = ["noreply", "privacy", "recruit", "careers", "unsubscribe", "gdpr", "ccpa", "copyright"];
const LEGAL_SUFFIX = /(\s(llc|inc|ltd|limited|co|corp|corporation|company|gmbh|plc|pty|llp|lp))+$/;

function mailboxWords(email: string) {
  const box = email.split("@")[0].toLowerCase();
  const words = box.split(/[._+\-0-9]+/).filter(Boolean);
  return [...new Set([...words, words.join(""), box])];
}

export function rolePriority(email: string) {
  const words = mailboxWords(email);
  for (const [p, list] of ROLE_PRIORITY) if (words.some((w) => list.includes(w))) return p;
  return 2;
}

export function isNeverToBeEmailed(email: string) {
  const box = email.split("@")[0].toLowerCase();
  return mailboxWords(email).some((w) => NEVER_WORDS.has(w)) || NEVER_FRAGMENTS.some((f) => box.includes(f));
}

export function registrableDomain(hostOrUrl: string | null | undefined): string | null {
  if (!hostOrUrl) return null;
  let host = hostOrUrl.trim().toLowerCase();
  try {
    host = new URL(/^https?:\/\//.test(host) ? host : `https://${host}`).hostname;
  } catch {
    return null;
  }
  host = host.replace(/^www\./, "");
  if (!host.includes(".")) return null;
  const labels = host.split(".");
  const keep =
    labels.length >= 3 &&
    labels[labels.length - 1].length === 2 &&
    ["co", "com", "net", "org", "ac", "gov", "edu", "or", "ne", "go"].includes(labels[labels.length - 2])
      ? 3
      : 2;
  return labels.slice(-keep).join(".");
}

export function nameWords(name: string) {
  const words = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
  const without = words.replace(LEGAL_SUFFIX, "");
  const result = without || words;
  return result ? result.split(" ") : [];
}

export function nameKey(name: string) {
  return nameWords(name).join("") || name.replace(/\s+/g, "").toLowerCase();
}

export function nameAppearsIn(brandName: string, text: string) {
  const textKey = nameKey(text);
  const key = nameKey(brandName);
  if (!textKey || !key) return false;
  return (
    textKey.includes(key) ||
    nameWords(brandName)
      .filter((w) => w.length >= 3 && !["the", "and", "for", "of"].includes(w))
      .some((w) => textKey.includes(w)) ||
    (textKey.length >= Math.max(4, Math.floor(key.length / 2)) && key.includes(textKey))
  );
}

// A website often lists a sister brand's or an agency's address. An email found on
// the web at a domain that is neither the brand's nor named after it is one of those.
function belongsToAnotherCompany(vendor: Pick<Vendor, "name" | "domain">, c: VendorContact) {
  const domain = c.value.split("@")[1] ?? "";
  if (c.source !== "WEBSITE" || FREE_MAIL.has(domain)) return false;
  if (vendor.domain && registrableDomain(domain) === registrableDomain(vendor.domain)) return false;
  return !nameAppearsIn(vendor.name, (registrableDomain(domain) ?? domain).split(".")[0]);
}

const sendable = (c: VendorContact) => c.confidence === "HIGH" || c.confidence === "MEDIUM";

// The best address to pitch, or null. Emails typed into the Vendor form (not yet in
// VendorContact) count as manual, medium confidence.
export function bestEmail(
  vendor: Pick<Vendor, "name" | "domain" | "emails">,
  contacts: VendorContact[],
  suppressed: Set<string>,
): string | null {
  const all: VendorContact[] = [...contacts.filter((c) => c.type === "EMAIL")];
  for (const e of vendor.emails) {
    const v = e.toLowerCase();
    if (!all.some((c) => c.value === v))
      all.push({ id: "", vendorId: "", type: "EMAIL", value: v, source: "MANUAL", sourceUrl: null, confidence: "MEDIUM", checkedAt: null, createdAt: new Date(), updatedAt: new Date() });
  }
  const ranked = all
    .filter((c) => sendable(c) && !isNeverToBeEmailed(c.value) && !suppressed.has(c.value.toLowerCase()))
    .map((c) => ({ c, key: [belongsToAnotherCompany(vendor, c) ? 1 : 0, rolePriority(c.value), c.confidence === "HIGH" ? 0 : 1] }))
    .sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.key[2] - b.key[2]);
  return ranked[0]?.c.value ?? null;
}
