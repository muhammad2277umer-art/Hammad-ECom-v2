import { FREE_MAIL, nameAppearsIn, nameKey, nameWords } from "@/lib/outreach/contacts";
import type { DnsLookup } from "./dns";
import type { PageFetcher } from "./fetcher";
import { description, text as htmlText, title as htmlTitle } from "./html";
import { networkOf } from "./social";
import { host as urlHost, registrableDomain, root } from "./url";

// Finds a brand's own website without a search engine: tries likely domains and keeps
// the one whose pages are clearly about the brand. A guessed domain must show the brand
// name in its title and mention the brand's category, because many brand names are also
// used by unrelated companies. Domains from the brand's own business emails need less proof.

const PARKED_MARKERS = [
  "domain is for sale", "domain may be for sale", "buy this domain", "domain for sale", "domain parking",
  "sedoparking", "parkingcrew", "bodis.com", "dan.com", "afternic", "hugedomains", "this domain is parked",
];
const SHOP_MARKERS = ["cdn.shopify.com", "woocommerce", "add to cart", "add-to-cart", "shop now", "/products/", "/collections/"];
const GENERIC_CATEGORY_WORDS = ["care", "products", "supplies", "small", "home", "house", "other", "accessories", "goods", "improvement"];

// Words a brand's own site uses for what it sells, by a word in the Amazon category name.
const CATEGORY_TERMS: Record<string, string[]> = {
  grocery: ["food", "snack", "sauce", "spice", "seasoning", "organic", "flavor", "recipe", "drink", "beverage", "coffee", "tea", "candy", "chocolate", "mixer", "baking"],
  gourmet: ["food", "sauce", "spice", "artisan", "recipe", "flavor"],
  beauty: ["skin", "skincare", "hair", "cosmetic", "makeup", "nail", "fragrance", "lotion", "serum", "shampoo", "soap"],
  health: ["health", "vitamin", "supplement", "wellness", "nutrition", "protein", "medical"],
  household: ["clean", "cleaning", "laundry", "household", "detergent"],
  kitchen: ["kitchen", "cook", "cookware", "bakeware", "dining", "knife", "utensil"],
  home: ["decor", "furniture", "bedding", "candle", "incense", "bath", "storage", "rug"],
  toys: ["toy", "game", "play", "puzzle", "kids", "party", "craft"],
  games: ["game", "play", "puzzle", "card"],
  pet: ["pet", "dog", "cat", "puppy", "animal", "aquarium", "bird"],
  sports: ["sport", "fitness", "training", "athlete", "gym"],
  outdoors: ["outdoor", "camping", "fishing", "hiking", "hunting", "cycling"],
  automotive: ["auto", "car", "vehicle", "truck", "motor", "engine"],
  baby: ["baby", "infant", "toddler", "nursery"],
  office: ["office", "school", "paper", "pen", "desk", "stationery"],
  tools: ["tool", "hardware", "repair", "drill"],
  garden: ["garden", "lawn", "plant", "seed", "patio"],
  electronics: ["electronic", "audio", "charger", "cable", "device", "speaker"],
  clothing: ["apparel", "clothing", "fashion", "wear", "shirt"],
  shoes: ["shoe", "footwear", "sneaker", "boot"],
  jewelry: ["jewelry", "necklace", "ring", "bracelet", "earring"],
  arts: ["art", "craft", "paint", "sewing", "yarn"],
};

// Words that describe the company rather than name it: "Weco Products" is also tried as weco.com.
const COMPANY_WORDS = new Set([
  "the", "inc", "llc", "ltd", "co", "company", "corp", "corporation", "international", "intl", "industries",
  "industry", "products", "product", "brands", "brand", "group", "enterprises", "enterprise", "official",
  "usa", "us", "america", "global", "worldwide",
]);

// Domain endings a brand from this country commonly uses, besides ".com".
export function topLevelDomains(country: string | null | undefined): string[] {
  if (!country) return [];
  const c = country.toUpperCase();
  const cc = c === "GB" ? "uk" : c.toLowerCase();
  if (c === "GB") return ["co.uk", "uk"];
  if (["AU", "BR", "MX", "CN", "HK", "TW", "SG", "TR"].includes(c)) return [`com.${cc}`, cc];
  if (["JP", "KR", "NZ", "ZA", "IN", "IL"].includes(c)) return [`co.${cc}`, cc];
  return [cc];
}

export type FinderBrand = { name: string; country: string | null; category: string | null; emails: string[] };

const coreWords = (words: string[]) => words.filter((w) => w.length > 1 && !COMPANY_WORDS.has(w));

function emailDomainHosts(brand: FinderBrand) {
  return [...new Set(brand.emails.map((e) => e.split("@")[1]?.toLowerCase() ?? "").filter((d) => d && !FREE_MAIL.has(d)))];
}

// Business email domains first (the strongest hint), then guesses from the name.
export function candidateHosts(brand: FinderBrand): string[] {
  const words = nameWords(brand.name);
  const core = coreWords(words);
  const tlds = [...new Set(["com", ...topLevelDomains(brand.country), "co", "net", "shop", "us"])];
  const hosts = emailDomainHosts(brand);
  const names = [...new Set([words.join(""), core.join("")].filter(Boolean))];
  for (const base of new Set([...names, words.join("-"), core.join("-")])) {
    if (!base) continue;
    for (const tld of tlds) hosts.push(`${base}.${tld}`);
  }
  for (const joined of names) {
    for (const prefix of ["get", "shop", "try", "the"]) hosts.push(`${prefix}${joined}.com`);
    for (const suffix of ["usa", "shop", "store", "brand", "official"]) hosts.push(`${joined}${suffix}.com`);
  }
  return [...new Set(hosts)].filter((h) => /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(h));
}

// The full name first, then the name without company words when that still says something.
function nameKeys(brand: FinderBrand) {
  const core = coreWords(nameWords(brand.name)).join("");
  return [...new Set([nameKey(brand.name), core.length >= 4 ? core : null].filter((k): k is string => !!k))];
}

function mentionsCategory(brand: FinderBrand, lowerText: string) {
  const words = nameWords(brand.category ?? "");
  const terms = new Set([
    ...words.filter((w) => w.length >= 4 && !GENERIC_CATEGORY_WORDS.includes(w)),
    ...words.flatMap((w) => CATEGORY_TERMS[w] ?? []),
  ]);
  return [...terms].some((t) => new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(s|es)?\\b`).test(lowerText));
}

// Zero when the page does not prove it belongs to the brand; otherwise higher is more convincing.
export function score(brand: FinderBrand, finalUrl: string, html: string, fromBrandEmail: boolean) {
  const lower = html.toLowerCase();
  if (networkOf(finalUrl) !== null || PARKED_MARKERS.some((m) => lower.includes(m))) return 0;
  const keys = nameKeys(brand);
  const key = keys[0];
  const pageTitle = htmlTitle(html);
  const pageText = htmlText(html);
  const titleKey = nameKey(pageTitle);
  const nameInTitle = keys.some((k) => titleKey.includes(k));
  const nameInText = nameInTitle || nameKey(pageText).includes(key);
  const category = mentionsCategory(brand, `${pageTitle} ${description(html)} ${pageText}`.toLowerCase());
  const looksLikeShop = SHOP_MARKERS.some((m) => lower.includes(m));
  const domainLabel = nameKey((registrableDomain(urlHost(finalUrl) ?? "") ?? "").split(".")[0] ?? "");
  const domainSpellsName = keys.includes(domainLabel);
  const proven = fromBrandEmail ? nameInText : nameInTitle && category && (key.length >= 5 || looksLikeShop);
  return proven ? 1 + +nameInTitle + +category + +looksLikeShop + +fromBrandEmail + +domainSpellsName : 0;
}

// The verified site root, or null when no candidate is clearly the brand's site.
export async function findWebsite(brand: FinderBrand, dns: DnsLookup, fetcher: PageFetcher, deadline = Infinity): Promise<string | null> {
  const hints = emailDomainHosts(brand);
  let best: string | null = null;
  let bestScore = 0;
  let fallback: string | null = null;

  for (const host of candidateHosts(brand)) {
    if (Date.now() > deadline) break;
    if (!(await dns.hostResolves(host))) continue;
    const fromEmail = hints.includes(host);
    // The brand's own email on a domain named after it is proof enough, even behind a bot block page.
    if (!fallback && fromEmail && nameAppearsIn(brand.name, (registrableDomain(host) ?? host).split(".")[0])) fallback = root(`https://${host}`);
    const page = await fetcher.get(`https://${host}`);
    if (!page) continue;
    const s = score(brand, page.url, page.html, fromEmail);
    if (s > bestScore) [best, bestScore] = [root(page.url), s];
  }
  return best ?? fallback;
}
