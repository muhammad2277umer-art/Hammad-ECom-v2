"use server";

import { revalidatePath } from "next/cache";
import { queueDrafts } from "@/lib/ai/draft-queue";
import { isAiConfigured } from "@/lib/ai/deepseek";
import { scoreVendorFit } from "@/lib/ai/fit-scorer";
import { vendorFor } from "@/lib/access";
import { db } from "@/lib/db";
import { queueEnrichment } from "@/lib/enrichment/enricher";
import { back, runAction, str } from "@/lib/form";
import { COLUMNS, importRows } from "@/lib/vendors/importer";
import { readSheet } from "@/lib/vendors/sheet";
import { requireRole } from "@/lib/session";

const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

// Imports the client's brand sheet (.xlsx or .csv) and reports what happened.
export async function importVendors(form: FormData) {
  return runAction(back(form, "/vendors/import"), async () => {
    await requireRole("ADMIN", "MANAGER");
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) throw new Error("Choose the Excel sheet (.xlsx) or a CSV file first.");
    const rows = await readSheet(file);
    const r = await importRows(rows, str(form, "defaultCountry"));
    revalidatePath("/", "layout");
    const unmatched = rows[0].filter((h, i) => h.trim() && !Object.values(r.columns).includes(i));
    const used = (Object.keys(r.columns) as (keyof typeof COLUMNS)[]).map((c) => COLUMNS[c].label);
    const parts = [`Import finished: ${plural(r.created, "new vendor")}, ${plural(r.updated, "existing vendor")} updated, ${r.unchanged.toLocaleString("en-US")} unchanged.`];
    if (r.skippedValues) parts.push(`${plural(r.skippedValues, "value")} kept as before (the vendor already had a different value, or the value was invalid).`);
    if (r.countriesFromWebsite) parts.push(`${plural(r.countriesFromWebsite, "vendor")} got the country of their website ending (such as .co.uk or .de).`);
    if (r.failed.length) parts.push(`${plural(r.failed.length, "row")} failed: ${r.failed.slice(0, 5).map((f) => `row ${f.row} (${f.reason})`).join("; ")}${r.failed.length > 5 ? "; …" : ""}.`);
    const notSorted = await db.vendor.count({ where: { OR: [{ tier: null }, { businessType: null }], outreachStatus: "NOT_CONTACTED" } });
    if (notSorted) parts.push(`${plural(notSorted, "vendor")} still need a tier or a type; no email goes out without a tier.`);
    parts.push(`Columns read: ${used.join(", ")}.${unmatched.length ? ` Not used: ${unmatched.join(", ")}.` : ""}`);
    return parts.join(" ");
  });
}

// Queues the website and contact search for every vendor never searched.
export async function findContactsForNew(form: FormData) {
  return runAction(back(form, "/vendors"), async () => {
    await requireRole("ADMIN", "MANAGER");
    const ids = (await db.vendor.findMany({ where: { enrichmentStatus: "PENDING", enrichmentNote: null }, select: { id: true } })).map((v) => v.id);
    await queueEnrichment(ids);
    revalidatePath("/vendors");
    return `Search started for ${plural(ids.length, "vendor")}. About six vendors are searched per minute; results appear as they finish.`;
  });
}

// Queues AI drafts for every vendor ready for a first email that has none yet.
export async function writeDraftsForReady(form: FormData) {
  return runAction(back(form, "/vendors"), async () => {
    await requireRole("ADMIN", "MANAGER");
    if (!isAiConfigured()) throw new Error("The DeepSeek API key is not set (DEEPSEEK_API_KEY).");
    const ids = (await db.vendor.findMany({ where: readyWithoutDrafts, select: { id: true } })).map((v) => v.id);
    const waiting = await queueDrafts(ids);
    return `Drafts are being written for ${plural(ids.length, "vendor")} (${waiting} waiting in all). They appear under Outreach → Review drafts.`;
  });
}

const readyWithoutDrafts = { tier: { not: null }, enrichmentStatus: "READY", outreachStatus: "NOT_CONTACTED", drafts: { none: {} } } as const;

// AI fit check for one vendor, by anyone who can open it.
export async function scoreFit(form: FormData) {
  const vendorId = str(form, "vendorId")!;
  return runAction(back(form, `/vendors/${vendorId}`), async () => {
    const v = await requireRole("ADMIN", "MANAGER", "HUNTER", "RESEARCHER", "AGENT");
    await vendorFor(v, vendorId);
    if (!isAiConfigured()) throw new Error("The DeepSeek API key is not set (DEEPSEEK_API_KEY).");
    const score = await scoreVendorFit(vendorId);
    revalidatePath(`/vendors/${vendorId}`);
    return `AI fit score: ${score} out of 100.`;
  });
}

const FIT_BATCH = 25;

// AI fit check for the next vendors never scored, five at a time.
export async function scoreFitForUnscored(form: FormData) {
  return runAction(back(form, "/vendors"), async () => {
    await requireRole("ADMIN", "MANAGER");
    if (!isAiConfigured()) throw new Error("The DeepSeek API key is not set (DEEPSEEK_API_KEY).");
    const ids = (await db.vendor.findMany({ where: { fitScoredAt: null, status: { not: "REJECTED" } }, orderBy: { createdAt: "desc" }, take: FIT_BATCH, select: { id: true } })).map((x) => x.id);
    let done = 0;
    for (let i = 0; i < ids.length; i += 5) {
      const r = await Promise.allSettled(ids.slice(i, i + 5).map((id) => scoreVendorFit(id)));
      done += r.filter((x) => x.status === "fulfilled").length;
    }
    revalidatePath("/vendors");
    const left = await db.vendor.count({ where: { fitScoredAt: null, status: { not: "REJECTED" } } });
    return `AI fit scores added for ${plural(done, "vendor")}.${left ? ` ${plural(left, "vendor")} still unscored; press again for the next ${FIT_BATCH}.` : ""}`;
  });
}
