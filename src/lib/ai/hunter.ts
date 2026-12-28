import type { Marketplace, VendorType } from "@prisma/client";
import { db } from "../db";
import { DnsLookup } from "../enrichment/dns";
import { PageFetcher } from "../enrichment/fetcher";
import { domain as urlDomain, root, withScheme } from "../enrichment/url";
import { findWebsite, score } from "../enrichment/website-finder";
import { nameKey } from "../outreach/contacts";
import { COUNTRIES, countryLabel } from "../outreach/countries";
import { aiJson } from "./deepseek";

// The AI hunter: DeepSeek suggests vendors for a niche, then the app checks each
// suggested website really loads and names the vendor, and drops vendors the CRM
// already has. Ideas wait on the AI hunt page until a hunter adds or dismisses them.
// DeepSeek answers from what it learned in training, not from a live web search.

export type HuntRequest = {
  niche: string;
  type: VendorType;
  country: string | null;
  marketplaces: Marketplace[];
  notes: string | null;
  count: number;
};

type Idea = { name: string; website: string | null; country: string | null; reason: string | null };

const TYPE_WORDS: Record<VendorType, string> = {
  BRAND: "brands (companies that own and make their products)",
  WHOLESALER: "wholesalers and distributors",
  RETAILER: "retailers that sell other companies' products",
};

const CHECKS_AT_ONCE = 5;

function prompt(r: HuntRequest, skip: string[]) {
  const where = r.marketplaces.length ? r.marketplaces.join(", ") : "Amazon";
  return [
    {
      role: "system" as const,
      content: `You help an e-commerce services agency that runs online stores for its clients on ${where}.
The agency hunts for vendors to buy inventory from wholesale and resell through those stores.
Suggest real, currently operating companies only. Never invent a company or a website.
If you are not sure of a company's official website, give null for website.
Prefer mid-sized and growing companies that open wholesale or reseller accounts; avoid household
giants that only sell through big distributors. Answer in JSON only.`,
    },
    {
      role: "user" as const,
      content: `Find up to ${r.count} ${TYPE_WORDS[r.type]} for this niche: ${r.niche}.
${r.country ? `They should be based in or sell in: ${countryLabel(r.country)}.` : ""}
${r.notes ? `Extra instructions from the hunter: ${r.notes}` : ""}
${skip.length ? `We already have these, so leave them out: ${skip.join(", ")}.` : ""}
Return {"ideas":[{"name":"...","website":"https://... or null","country":"two-letter code or null","reason":"one sentence on why it fits"}]}`,
    },
  ];
}

const countryCode = (c: string | null) => (c && COUNTRIES[c.toUpperCase()] ? c.toUpperCase() : null);

function clean(raw: unknown): Idea[] {
  const list = (raw as { ideas?: unknown })?.ideas;
  if (!Array.isArray(list)) return [];
  const s = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
  return list
    .map((i) => ({ name: s(i?.name, 120) ?? "", website: s(i?.website, 300), country: countryCode(s(i?.country, 2)), reason: s(i?.reason, 400) }))
    .filter((i) => i.name.length > 1);
}

// The site root when the page loads and proves it belongs to the vendor.
async function checkWebsite(idea: Idea, niche: string, dns: DnsLookup, fetcher: PageFetcher, deadline: number) {
  const brand = { name: idea.name, country: idea.country, category: niche, emails: [] };
  const given = withScheme(idea.website);
  if (given) {
    const page = await fetcher.get(given);
    if (page && score(brand, page.url, page.html, false) > 0) return { website: root(page.url), checked: true };
  }
  // The AI's website was wrong or missing: try the usual domains for the name.
  const found = await findWebsite(brand, dns, fetcher, deadline).catch(() => null);
  if (found) return { website: found, checked: true };
  return { website: given ? root(given) : null, checked: false };
}

async function inBatches<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>) {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

export async function huntWithAi(r: HuntRequest, userId: string | null, deadline = Date.now() + 250_000) {
  // Vendors already in the CRM, so neither the AI nor the hunter sees them twice.
  const [vendors, ideas] = await Promise.all([
    db.vendor.findMany({ select: { name: true, domain: true } }),
    db.huntIdea.findMany({ where: { status: { not: "DISMISSED" } }, select: { name: true, domain: true } }),
  ]);
  const knownNames = new Set([...vendors, ...ideas].map((v) => nameKey(v.name)));
  const knownDomains = new Set([...vendors, ...ideas].map((v) => v.domain).filter(Boolean));
  const nicheWords = r.niche.toLowerCase().split(/\W+/).filter((w) => w.length > 3);
  const skip = vendors.filter((v) => nicheWords.some((w) => v.name.toLowerCase().includes(w))).slice(0, 60).map((v) => v.name);

  const raw = await aiJson(prompt(r, skip), "hunt", { think: true, temperature: 0.4 });
  const suggested = clean(raw);
  const fresh = suggested.filter((i, n) => {
    const key = nameKey(i.name);
    return !knownNames.has(key) && suggested.findIndex((o) => nameKey(o.name) === key) === n;
  });

  const dns = new DnsLookup();
  const fetcher = new PageFetcher(dns, deadline);
  const checked = await inBatches(fresh, CHECKS_AT_ONCE, async (i) => ({ ...i, ...(await checkWebsite(i, r.niche, dns, fetcher, deadline)) }));

  let duplicates = suggested.length - fresh.length;
  const search = [r.niche, countryLabel(r.country), r.notes].filter(Boolean).join(" · ").slice(0, 300);
  const saved: string[] = [];
  for (const i of checked) {
    const domain = urlDomain(i.website);
    if (domain && knownDomains.has(domain)) {
      duplicates++;
      continue;
    }
    if (domain) knownDomains.add(domain);
    const idea = await db.huntIdea.create({
      data: {
        search, name: i.name, type: r.type, website: i.website, domain, country: i.country ?? r.country,
        reason: i.reason, marketplaces: r.marketplaces, websiteChecked: i.checked, createdById: userId,
      },
    });
    saved.push(idea.id);
  }
  return { suggested: suggested.length, saved: saved.length, duplicates, checked: checked.filter((i) => i.checked).length };
}
