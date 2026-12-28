"use server";

import type { Marketplace, VendorType } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { huntWithAi } from "@/lib/ai/hunter";
import { isAiConfigured } from "@/lib/ai/deepseek";
import { HUNT_MARKETPLACES, VENDOR_TYPES } from "@/lib/constants";
import { db } from "@/lib/db";
import { runAction, str } from "@/lib/form";
import { COUNTRIES } from "@/lib/outreach/countries";
import { requireRole, type Viewer } from "@/lib/session";

const HUNT_ROLES = ["ADMIN", "MANAGER", "HUNTER"] as const;
const PAGE = "/hunt";
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Asks the AI for vendor ideas and saves the ones that are new to the CRM.
export async function runAiHunt(form: FormData) {
  return runAction(PAGE, async () => {
    const v = await requireRole(...HUNT_ROLES);
    if (!isAiConfigured()) throw new Error("The DeepSeek API key is not set (DEEPSEEK_API_KEY).");
    const niche = str(form, "niche");
    if (!niche) throw new Error("Describe the niche or products to hunt for.");
    const country = str(form, "country");
    const r = await huntWithAi({
      niche: niche.slice(0, 200),
      type: (VENDOR_TYPES.find((t) => t === str(form, "type")) ?? "BRAND") as VendorType,
      country: country && COUNTRIES[country] ? country : null,
      marketplaces: form.getAll("marketplaces").filter((m): m is Marketplace => HUNT_MARKETPLACES.includes(m as Marketplace)),
      notes: str(form, "notes")?.slice(0, 500) ?? null,
      count: Math.min(25, Math.max(5, Number(str(form, "count")) || 15)),
    }, v.id);
    revalidatePath(PAGE);
    if (!r.suggested) return "The AI found no vendors for that search. Try wording the niche differently.";
    const parts = [`${plural(r.saved, "new idea")} added below; ${r.checked} with a checked website.`];
    if (r.duplicates) parts.push(`${plural(r.duplicates, "suggestion")} skipped because the CRM already has them.`);
    return parts.join(" ");
  });
}

const ownIdea = (v: Viewer, ids: string[]) => ({ id: { in: ids }, createdById: v.id, status: "NEW" as const });

function idsFrom(form: FormData) {
  return form.getAll("ids").filter((i): i is string => typeof i === "string" && !!i);
}

// Turns ideas into vendors owned by this hunter, as if they had typed them in.
export async function addHuntIdeas(form: FormData) {
  return runAction(PAGE, async () => {
    const v = await requireRole(...HUNT_ROLES);
    const ideas = await db.huntIdea.findMany({ where: ownIdea(v, idsFrom(form)) });
    if (!ideas.length) throw new Error("Tick at least one idea first.");
    let added = 0;
    for (const i of ideas) {
      const domainTaken = i.domain ? await db.vendor.findFirst({ where: { domain: i.domain }, select: { id: true } }) : null;
      const vendor = await db.vendor.create({
        data: {
          name: i.name, type: i.type, marketplaces: i.marketplaces, country: i.country,
          websites: i.website ? [i.website] : [], domain: domainTaken ? null : i.domain,
          description: i.reason, referral: `AI hunt: ${i.search}`.slice(0, 300),
          huntedById: v.id, status: "UNTOUCHED", enrichmentStatus: "QUEUED", lastEditedAt: new Date(), lastEditedById: v.id,
        },
      });
      await db.huntIdea.update({ where: { id: i.id }, data: { status: "ADDED", vendorId: vendor.id } });
      added++;
    }
    revalidatePath("/", "layout");
    return `${plural(added, "vendor")} added to your vendors as Untouched. A researcher fills in the contacts next.`;
  });
}

export async function dismissHuntIdeas(form: FormData) {
  return runAction(PAGE, async () => {
    const v = await requireRole(...HUNT_ROLES);
    const r = await db.huntIdea.updateMany({ where: ownIdea(v, idsFrom(form)), data: { status: "DISMISSED" } });
    if (!r.count) throw new Error("Tick at least one idea first.");
    revalidatePath(PAGE);
    return `${plural(r.count, "idea")} dismissed.`;
  });
}
