import type { BrandTier, EnrichmentStatus, LeadStatus, OutreachStatus, Prisma, VendorType } from "@prisma/client";
import { STATUSES, STATUS_LABELS, VENDOR_PLURAL, VENDOR_TYPES } from "@/lib/constants";
import { countryLabel } from "@/lib/outreach/countries";
import { OUTREACH_STATUS_LABELS } from "@/lib/outreach/status";

// The Vendors list's tab, search and filters, shared by the page and its Excel and PDF exports.

export const TIER_LABELS: Record<BrandTier, string> = { HOT: "Hot", MID: "Mid", LOW: "Low" };
export const ENRICHMENT_LABELS: Record<EnrichmentStatus, string> = {
  PENDING: "Not searched",
  QUEUED: "Waiting for search",
  READY: "Ready",
  NEEDS_REVIEW: "Needs review",
};

type Params = Record<string, string | string[] | undefined> | URLSearchParams;
const get = (sp: Params, k: string) => {
  const v = sp instanceof URLSearchParams ? sp.get(k) : sp[k];
  return (Array.isArray(v) ? v[0] : v) || undefined;
};

export function vendorFilters(sp: Params) {
  const type = (VENDOR_TYPES.find((t) => t === get(sp, "type")) ?? "BRAND") as VendorType;
  const f = {
    type,
    q: get(sp, "q"),
    status: STATUSES.find((s) => s === get(sp, "status")) as LeadStatus | undefined,
    clientId: get(sp, "clientId"),
    categoryId: get(sp, "categoryId"),
    drafts: get(sp, "drafts") === "1",
    tier: (["HOT", "MID", "LOW", "none"] as const).find((t) => t === get(sp, "tier")),
    outreach: (Object.keys(OUTREACH_STATUS_LABELS) as OutreachStatus[]).find((s) => s === get(sp, "outreach")),
    contacts: (Object.keys(ENRICHMENT_LABELS) as EnrichmentStatus[]).find((s) => s === get(sp, "contacts")),
    country: get(sp, "country"),
  };
  const q = f.q;
  const where: Prisma.VendorWhereInput = {
    type,
    ...(q && {
      OR: [
        { name: { contains: q, mode: "insensitive" } },
        { emails: { has: q.toLowerCase() } },
        { domain: { contains: q.toLowerCase() } },
        { contacts: { some: { value: { contains: q.toLowerCase() } } } },
        { products: { some: { asin: { equals: q.toUpperCase() } } } },
      ],
    }),
    ...(f.status && { status: f.status }),
    ...(f.clientId && { clientId: f.clientId === "none" ? null : f.clientId }),
    ...(f.categoryId && { categoryId: f.categoryId }),
    ...(f.drafts && { emailMessages: { some: { folder: "DRAFT" } } }),
    ...(f.tier && { tier: f.tier === "none" ? null : f.tier }),
    ...(f.outreach && { outreachStatus: f.outreach }),
    ...(f.contacts && { enrichmentStatus: f.contacts }),
    ...(f.country && { country: f.country === "none" ? null : f.country }),
  };
  const active = !!(q || f.status || f.clientId || f.categoryId || f.drafts || f.tier || f.outreach || f.contacts || f.country);
  return { ...f, where, active };
}

export type VendorFilters = ReturnType<typeof vendorFilters>;

// The filters in words, for the PDF header.
export async function filterLabels(f: VendorFilters, names: { client?: string | null; category?: string | null }) {
  const labels = [VENDOR_PLURAL[f.type]];
  if (f.q) labels.push(`Search "${f.q}"`);
  if (f.status) labels.push(`Lead status ${STATUS_LABELS[f.status]}`);
  if (f.clientId) labels.push(f.clientId === "none" ? "No client" : `Client ${names.client ?? ""}`);
  if (f.categoryId) labels.push(`Category ${names.category ?? ""}`);
  if (f.drafts) labels.push("Has drafts");
  if (f.tier) labels.push(f.tier === "none" ? "No tier" : `Tier ${TIER_LABELS[f.tier]}`);
  if (f.outreach) labels.push(`Outreach ${OUTREACH_STATUS_LABELS[f.outreach]}`);
  if (f.contacts) labels.push(`Contacts ${ENRICHMENT_LABELS[f.contacts]}`);
  if (f.country) labels.push(f.country === "none" ? "No country" : countryLabel(f.country));
  return labels;
}
