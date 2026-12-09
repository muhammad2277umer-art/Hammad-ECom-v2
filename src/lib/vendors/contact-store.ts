import type { DataSource, VendorContact } from "@prisma/client";
import { db } from "@/lib/db";
import { normalizeEmail, normalizePhone } from "@/lib/enrichment/contacts";

// A vendor's contacts as loaded for one run of the search or an import, kept in step
// with the database so repeated adds are cheap.
export type ContactState = { id: string; country: string | null; emails: string[]; phones: string[]; contacts: VendorContact[] };

// Adds a contact unless it is already saved (a saved one only gains a missing source
// page). Returns the new contact, or null when it was saved before or is invalid.
export async function addContact(
  v: ContactState, type: "EMAIL" | "PHONE", raw: string, source: DataSource, sourceUrl?: string | null,
): Promise<VendorContact | null> {
  const value = type === "EMAIL" ? normalizeEmail(raw) : normalizePhone(raw, v.country);
  if (!value) return null;
  const existing = v.contacts.find((c) => c.type === type && c.value === value);
  if (existing) {
    if (sourceUrl && !existing.sourceUrl) Object.assign(existing, await db.vendorContact.update({ where: { id: existing.id }, data: { sourceUrl } }));
    return null;
  }
  const created = await db.vendorContact.upsert({
    where: { vendorId_type_value: { vendorId: v.id, type, value } },
    update: {},
    create: { vendorId: v.id, type, value, source, sourceUrl: sourceUrl ?? null },
  });
  v.contacts.push(created);
  // The Contact tab lists the vendor's own emails and phones; guesses stay on the Outreach tab.
  if (source !== "GUESSED") {
    const list = type === "EMAIL" ? v.emails : v.phones;
    const same = (x: string) => (type === "EMAIL" ? normalizeEmail(x) : normalizePhone(x, v.country)) === value;
    if (!list.some(same)) {
      list.push(value);
      await db.vendor.update({ where: { id: v.id }, data: type === "EMAIL" ? { emails: v.emails } : { phones: v.phones } });
    }
  }
  return created;
}
