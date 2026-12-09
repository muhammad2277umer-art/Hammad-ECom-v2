// Lenient URL helpers for typed and imported values such as "acme.com" or "www.Acme.com/shop?ref=1".

export { registrableDomain } from "@/lib/outreach/contacts";

export function withScheme(url: string | null | undefined): string | null {
  let u = (url ?? "").trim();
  if (!u) return null;
  if (!/^https?:\/\//i.test(u)) u = `https://${u.replace(/^\/+/, "")}`;
  return u.replace(/\/+$/, "");
}

function parse(url: string | null | undefined): URL | null {
  const u = withScheme(url);
  if (!u) return null;
  try {
    return new URL(u);
  } catch {
    return null;
  }
}

// The lowercase host without a leading "www.", e.g. "acme.com".
export function host(url: string | null | undefined): string | null {
  const h = parse(url)?.hostname.toLowerCase();
  return h && h.includes(".") ? h.replace(/^www\./, "") : null;
}

const SERVICE_SUBDOMAINS = ["help", "support", "wholesale", "shop", "store", "contact", "care", "customercare", "faq", "info", "m", "blog"];

// The site root as "https://host", keeping "www." when given; help.acme.com/contact gives https://acme.com.
export function root(url: string | null | undefined): string | null {
  const p = parse(url);
  if (!p || !p.hostname.includes(".")) return null;
  const labels = p.hostname.toLowerCase().split(".");
  if (labels.length >= 3 && SERVICE_SUBDOMAINS.includes(labels[0]) && (labels.length > 3 || labels[1].length > 3)) labels.shift();
  return `${p.protocol === "http:" ? "http" : "https"}://${labels.join(".")}`;
}

// The domain that identifies a brand's site: help.acme.com/contact and www.acme.com both give "acme.com".
export const domain = (url: string | null | undefined) => host(root(url));
