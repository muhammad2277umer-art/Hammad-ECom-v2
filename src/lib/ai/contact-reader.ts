import { text as htmlText } from "../enrichment/html";
import { aiJson, isAiConfigured } from "./deepseek";

// A second look at a vendor's pages when the normal search found no email: DeepSeek
// reads the visible text for addresses written in unusual ways ("sales (at) brand
// dot com", "email us at info at brand.com"). An answer only counts when the page
// text really holds the address, so the AI cannot make one up.

const TEXT_LIMIT = 6000;
const PAGE_ORDER = ["contact", "wholesale", "about", "home", "policy"];

export type ReaderPage = { url: string; html: string; kind: string };
export type ReadContacts = { emails: { value: string; url: string }[]; phones: { value: string; url: string }[] };

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

// Every part of the address (mailbox, domain name, ending) appears in the page text.
export function appearsIn(email: string, pageText: string) {
  const [box, domain] = email.toLowerCase().split("@");
  if (!box || !domain) return false;
  const flat = squash(pageText);
  return [box, ...domain.split(".")].every((part) => flat.includes(squash(part)));
}

export async function readContactsWithAi(vendorName: string, pages: ReaderPage[], vendorId: string): Promise<ReadContacts> {
  const out: ReadContacts = { emails: [], phones: [] };
  if (!isAiConfigured() || !pages.length) return out;
  const sorted = [...pages].sort((a, b) => PAGE_ORDER.indexOf(a.kind) - PAGE_ORDER.indexOf(b.kind)).slice(0, 3);
  const texts = sorted.map((p) => ({ url: p.url, text: htmlText(p.html).slice(0, TEXT_LIMIT / sorted.length) }));
  const answer = await aiJson([
    {
      role: "system",
      content: "You read website text and list the contact details the company publishes. Copy only what is written in the text. Never guess or make up an address. Answer in JSON only.",
    },
    {
      role: "user",
      content: `Company: ${vendorName}
List every email address and phone number in these pages, rewritten in normal form (e.g. "sales (at) brand dot com" becomes "sales@brand.com").
Return {"emails":[{"value":"...","url":"page url"}],"phones":[{"value":"...","url":"page url"}]}.

${texts.map((t) => `PAGE ${t.url}\n${t.text}`).join("\n\n")}`,
    },
  ], "contact-reader", { vendorId });

  const urls = new Map(texts.map((t) => [t.url, t.text]));
  const pick = (list: unknown) =>
    (Array.isArray(list) ? list : [])
      .map((i) => ({ value: typeof i?.value === "string" ? i.value.trim() : "", url: typeof i?.url === "string" && urls.has(i.url) ? i.url : texts[0].url }))
      .filter((i) => i.value);
  const allText = texts.map((t) => t.text).join(" ");
  out.emails = pick(answer.emails).filter((e) => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(e.value) && appearsIn(e.value, allText));
  out.phones = pick(answer.phones).filter((p) => {
    const digits = p.value.replace(/\D/g, "");
    return digits.length >= 7 && allText.replace(/\D/g, "").includes(digits.slice(-7));
  });
  return out;
}
