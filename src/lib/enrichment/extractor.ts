import { decodeEntities, text as htmlText } from "./html";
import { normalizeEmail, normalizePhone } from "./contacts";
import { profileUrl } from "./social";

// Finds emails, phone numbers and social profiles published on one page.

// Template and tracking-script addresses that theme makers leave in pages.
export const PLACEHOLDER_DOMAINS = new Set([
  "example.com", "domain.com", "email.com", "yourdomain.com", "yoursite.com", "yourwebsite.com", "yourstore.com",
  "yourcompany.com", "yourbrand.com", "mycompany.com", "mystore.com", "company.com", "website.com",
  "sentry.io", "wixpress.com", "sentry-next.wixpress.com",
]);
const PLACEHOLDER_MAILBOXES = new Set(["name", "yourname", "your", "email", "user", "username", "you", "someone", "test", "firstname", "first.last", "johndoe", "john.doe", "janedoe", "jane.doe"]);
const FILE_ENDINGS = new Set(["png", "jpg", "jpeg", "gif", "svg", "webp", "css", "js", "ico"]);

export type Found = { emails: string[]; phones: string[]; socialLinks: string[] };

const all = (re: RegExp, s: string, group = 0) => [...s.matchAll(re)].map((m) => m[group] ?? "");
const rawDecode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

// includeTextPhones: numbers in plain text are only trusted on contact pages.
export function extract(html: string, country: string | null, includeTextPhones: boolean): Found {
  const text = htmlText(html);
  const structured = structuredData(html);

  const emails = [
    ...cloudflareEmails(html),
    ...all(/mailto:([^"'?\s>]+)/gi, html, 1).map(rawDecode),
    ...all(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, text),
    ...obfuscatedEmails(text),
    ...structured.emails,
    // Site builders (Wix, Squarespace) keep the business email in page data, not in the visible text.
    ...all(/"(?:e-?mail|contactEmail|businessEmail|email_address)"\s*:\s*"([^"\s@]+@[^"\s]+\.[a-z]{2,})"/gi, html, 1),
  ];

  const phones = [
    ...all(/href\s*=\s*["']tel:([^"']+)/gi, html, 1).map(rawDecode),
    ...structured.phones,
    ...(includeTextPhones ? textPhones(text, country) : []),
  ];

  return {
    emails: cleanEmails(emails),
    phones: [...new Set(phones.map((p) => p.trim()).filter(Boolean))],
    socialLinks: socialLinks(html, structured.profiles),
  };
}

function cleanEmails(emails: string[]) {
  const out = new Set<string>();
  for (const raw of emails) {
    const email = normalizeEmail(raw);
    if (!email) continue;
    const [box, domain] = email.split("@");
    if (FILE_ENDINGS.has(domain.split(".").pop()!) || PLACEHOLDER_DOMAINS.has(domain) || domain.endsWith(".sentry.io") || PLACEHOLDER_MAILBOXES.has(box)) continue;
    out.add(email);
  }
  return [...out];
}

// Cloudflare replaces emails with an XOR-encoded hex string.
function cloudflareEmails(html: string) {
  return all(/(?:data-cfemail="|email-protection#)([0-9a-f]{4,})/gi, html, 1).map((hex) => {
    const key = parseInt(hex.slice(0, 2), 16);
    let email = "";
    for (let i = 2; i + 1 < hex.length; i += 2) email += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
    return email;
  });
}

// "sales [at] acme [dot] com" and similar spellings.
function obfuscatedEmails(text: string) {
  const at = String.raw`\s*(?:\[at\]|\(at\)|\{at\}|\[@\])\s*`;
  const dot = String.raw`\s*(?:\[dot\]|\(dot\)|\{dot\}|\.)\s*`;
  const re = new RegExp(String.raw`([a-z0-9._%+\-]+)${at}([a-z0-9\-]+(?:${dot}[a-z0-9\-]+)+)`, "gi");
  return [...text.matchAll(re)].map((m) => `${m[1]}@${m[2].replace(new RegExp(dot, "gi"), ".")}`);
}

// schema.org JSON-LD blocks; "sameAs" lists the brand's own social profiles.
function structuredData(html: string) {
  const found = { emails: [] as string[], phones: [] as string[], profiles: [] as string[] };
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      collect(JSON.parse(decodeEntities(m[1])), found);
    } catch {
      // Broken JSON-LD is common; skip it.
    }
  }
  return found;
}

function collect(data: unknown, found: { emails: string[]; phones: string[]; profiles: string[] }) {
  if (!data || typeof data !== "object") return;
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    if (key === "sameAs") found.profiles.push(...[value].flat().filter((v): v is string => typeof v === "string"));
    else if (value && typeof value === "object") collect(value, found);
    else if (typeof value === "string" && key === "email") found.emails.push(value);
    else if (typeof value === "string" && key === "telephone") found.phones.push(value);
  }
}

// Phone-like runs of digits that are valid numbers for the brand's country.
function textPhones(text: string, country: string | null) {
  return all(/(?<![\d\w])\+?\(?\d[\d\s().-]{7,17}\d(?![\d\w])/g, text).filter((c) => normalizePhone(c, country) !== null);
}

function socialLinks(html: string, profiles: string[]) {
  const urls = [...all(/href\s*=\s*["'](https?:\/\/[^"']+)/gi, html, 1), ...profiles];
  return [...new Set(urls.map((u) => profileUrl(decodeEntities(u))).filter((u): u is string => !!u))];
}
