import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/max";

// Lowercase, no "mailto:", and shaped like a real address; null otherwise.
export function normalizeEmail(value: string): string | null {
  const email = value.trim().replace(/^mailto:/i, "").toLowerCase();
  return /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(email)
    && !email.includes("..") && !email.startsWith(".") && !email.split("@")[0].endsWith(".")
    ? email
    : null;
}

// E.164 for a valid number; pages are full of made-up numbers like +1 012-345-6789.
export function normalizePhone(value: string, country?: string | null): string | null {
  try {
    const n = parsePhoneNumberFromString(value.trim(), ((country || "US").toUpperCase() as CountryCode));
    return n && n.isValid() ? n.number : null;
  } catch {
    return null;
  }
}

// "+1 555-123-4567" for screens.
export function formatPhone(value: string) {
  try {
    return parsePhoneNumberFromString(value)?.formatInternational() ?? value;
  } catch {
    return value;
  }
}
