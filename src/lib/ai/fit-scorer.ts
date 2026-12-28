import { db } from "../db";
import { countryLabel } from "../outreach/countries";
import { aiJson } from "./deepseek";

// The AI fit check: DeepSeek rates from 0 to 100 how good a vendor is for the agency
// to buy from and resell on Amazon and the other marketplaces, using only what the
// CRM already holds. The score and reasons are a suggestion; people still decide.

const ABOUT_LIMIT = 2000;

const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const avg = (xs: (number | null)[]) => {
  const ok = xs.filter((x): x is number => x !== null && !Number.isNaN(x));
  return ok.length ? Math.round((ok.reduce((a, b) => a + b, 0) / ok.length) * 100) / 100 : null;
};

export async function scoreVendorFit(vendorId: string) {
  const v = await db.vendor.findUniqueOrThrow({ where: { id: vendorId }, include: { category: true, products: true, contacts: true } });
  const p = v.products;
  const facts = {
    name: v.name,
    type: v.type,
    category: v.category?.name ?? null,
    country: countryLabel(v.country) || null,
    marketplacesWeWouldSellOn: v.marketplaces,
    website: v.websites[0] ?? null,
    hasEmail: v.contacts.some((c) => c.type === "EMAIL" && c.source !== "GUESSED"),
    socialProfiles: v.socials.length + [v.facebook, v.instagram, v.tiktok, v.linkedin].filter(Boolean).length,
    hasAmazonProfile: !!v.amazonProfile,
    about: (v.aboutText ?? v.description ?? "").slice(0, ABOUT_LIMIT) || null,
    products: p.length
      ? {
          count: p.length,
          averageBsr: avg(p.map((x) => x.bsr)),
          averagePrice: avg(p.map((x) => n(x.price30 ?? x.price))),
          averageMonthlySales: avg(p.map((x) => x.monthlySales)),
          averageReviews: avg(p.map((x) => x.reviews)),
          averageRating: avg(p.map((x) => x.rating)),
          averageAmazonStockRatePct: avg(p.map((x) => x.stockRate30 ?? x.amazonStockRate)),
          averageDominantSellerPct: avg(p.map((x) => x.dominantSellerPct)),
          shareWithAPlus: avg(p.map((x) => (x.aPlus === null ? null : x.aPlus ? 1 : 0))),
        }
      : null,
  };
  const answer = await aiJson([
    {
      role: "system",
      content: `You advise an e-commerce services agency that runs Amazon (and other marketplace) stores for clients.
The agency buys inventory wholesale from brands, wholesalers and retailers and resells it.
A good vendor: a real, established company with steady demand (good BSR and monthly sales), healthy prices
that leave room after FBA fees, Amazon itself not dominating the listing (low Amazon stock rate), no single
seller owning the Buy Box (low dominant seller share), good reviews, and a way to contact them.
Judge only from the facts given; say when facts are missing instead of guessing. Answer in JSON only.`,
    },
    {
      role: "user",
      content: `Rate this vendor's fit from 0 to 100.
Return {"score":0-100,"summary":"one sentence","reasons":["up to 3 short points for"],"risks":["up to 3 short points against or missing facts"]}

${JSON.stringify(facts, null, 1)}`,
    },
  ], "fit-score", { vendorId, temperature: 0.2 });

  const score = Math.max(0, Math.min(100, Math.round(Number(answer.score))));
  if (Number.isNaN(score)) throw new Error("The AI did not give a score. Try again.");
  const list = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string").slice(0, 3) : []);
  const reason = [
    typeof answer.summary === "string" ? answer.summary : "",
    ...list(answer.reasons).map((r) => `+ ${r}`),
    ...list(answer.risks).map((r) => `- ${r}`),
  ].filter(Boolean).join("\n").slice(0, 1500);
  await db.vendor.update({ where: { id: vendorId }, data: { fitScore: score, fitReason: reason, fitScoredAt: new Date() } });
  return score;
}
