import { links } from "./html";
import type { PageFetcher } from "./fetcher";
import { host, root } from "./url";

// Reads the few pages of a brand site where contact details are published:
// the homepage, contact, wholesale, about and policy pages.

export type PageKind = "home" | "contact" | "wholesale" | "about" | "policy";
export type CrawledPage = { url: string; html: string; kind: PageKind };

const MAX_PAGES = 9;

// Checked in this order; a link is used for the first kind it matches.
const PAGE_KINDS: [Exclude<PageKind, "home">, RegExp, number][] = [
  ["contact", /contact|get-in-touch|reach-us|customer-service|support/, 2],
  ["wholesale", /wholesale|distribut|retailer|stockist|reseller|b2b|bulk|partner/, 1],
  ["about", /about|our-story|who-we-are|mission/, 1],
  ["policy", /privacy|terms|refund|return|shipping|polic/, 2],
];

// Empty when the site cannot be opened.
export async function crawl(fetcher: PageFetcher, rootUrl: string): Promise<CrawledPage[]> {
  const home = await fetcher.get(rootUrl);
  if (!home) return [];

  const pages: CrawledPage[] = [{ ...home, kind: "home" }];
  const toVisit = linksByKind(home.html, home.url);
  const base = root(home.url)!;

  if (home.html.includes("cdn.shopify.com")) {
    // Shopify keeps the contact page at a fixed address, and its "Contact information"
    // policy lists the business email, phone and address.
    if (toVisit.contact.length === 0) toVisit.contact.push(`${base}/pages/contact`);
    toVisit.contact = [...new Set([...toVisit.contact, `${base}/policies/contact-information`])];
  } else if (toVisit.contact.length === 0) {
    // Menus built in JavaScript hide their links from us; most sites still use these addresses.
    toVisit.contact = [`${base}/contact`, `${base}/contact-us`];
  }

  for (const [kind] of PAGE_KINDS) {
    for (const url of toVisit[kind]) {
      if (pages.length >= MAX_PAGES) return pages;
      const page = await fetcher.get(url);
      if (page) pages.push({ ...page, kind });
    }
  }
  return pages;
}

function linksByKind(html: string, pageUrl: string) {
  const siteHost = host(pageUrl);
  const found = Object.fromEntries(PAGE_KINDS.map(([k]) => [k, [] as string[]])) as Record<Exclude<PageKind, "home">, string[]>;
  for (const link of links(html, pageUrl)) {
    const url = link.url.split("#")[0];
    if (host(url) !== siteHost || url.replace(/\/+$/, "") === pageUrl.replace(/\/+$/, "")) continue;
    let path = "";
    try {
      path = new URL(url).pathname;
    } catch {
      continue;
    }
    const haystack = `${path} ${link.text}`.toLowerCase();
    for (const [kind, pattern, limit] of PAGE_KINDS) {
      if (!pattern.test(haystack)) continue;
      if (found[kind].length < limit && !found[kind].includes(url)) found[kind].push(url);
      break;
    }
  }
  return found;
}
