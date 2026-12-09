import { db } from "@/lib/db";
import { normalizeEmail, normalizePhone } from "./contacts";
import { networkOf } from "./social";

// The vendor form's email and phone lists are the truth: a value removed there is
// removed from the graded contacts too (guessed addresses are left alone).
export async function syncContactsWithForm(vendorId: string, emails: string[], phones: string[], country: string | null) {
  const keepEmails = new Set(emails.map(normalizeEmail).filter(Boolean));
  const keepPhones = new Set(phones.map((p) => normalizePhone(p, country) ?? p.trim()));
  const contacts = await db.vendorContact.findMany({ where: { vendorId, source: { not: "GUESSED" } } });
  const gone = contacts.filter((c) => (c.type === "EMAIL" ? !keepEmails.has(c.value) : !keepPhones.has(c.value))).map((c) => c.id);
  if (gone.length) await db.vendorContact.deleteMany({ where: { id: { in: gone } } });
}

// The website the search reads: the first one that is not a social profile.
export const mainWebsite = (websites: string[]) => websites.find((w) => w && networkOf(w) === null) ?? null;
