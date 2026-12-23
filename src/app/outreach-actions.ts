"use server";

import type { Confidence, OutreachStatus } from "@prisma/client";
import { requireRole } from "@/lib/session";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { isAiConfigured } from "@/lib/ai/deepseek";
import { writeDrafts } from "@/lib/ai/draft-writer";
import { db } from "@/lib/db";
import { claim, release } from "@/lib/lock";
import { enrichAndDraft, queueEnrichment, refresh as refreshContacts } from "@/lib/enrichment/enricher";
import { back, runAction, str } from "@/lib/form";
import { entityForVendor, findEntity, type Entity } from "@/lib/outreach/entities";
import { notifyTeam } from "@/lib/outreach/notify";
import { CannotQueueEmail, queueFirstEmail } from "@/lib/outreach/queue";
import { undoTestSends } from "@/lib/outreach/go-live";
import { emergencyPause } from "@/lib/outreach/pause";
import { MAX_FOLLOW_UPS, loadProfile, loadSending, saveProfile, saveSending } from "@/lib/outreach/settings";
import { OUTREACH_STATUS_LABELS } from "@/lib/outreach/status";
import { markDoNotContact, suppress } from "@/lib/outreach/vendor";

async function entityOf(form: FormData): Promise<Entity> {
  const e = await findEntity(str(form, "entity"));
  if (!e) throw new Error("Unknown client");
  return e.id;
}

const num = (form: FormData, key: string, fallback: number) => {
  const v = Number(str(form, key));
  return Number.isFinite(v) && str(form, key) !== null ? Math.trunc(v) : fallback;
};

export async function saveSendingSettings(form: FormData) {
  return runAction(back(form, "/outreach/sending"), async () => {
    await requireRole("ADMIN");
    const entity = await entityOf(form);
    const s = await loadSending(entity);
    const enabled = form.get("enabled") === "on";
    const followUps: string[] = [];
    for (let i = 1; i <= MAX_FOLLOW_UPS; i++) {
      const t = str(form, `follow_up_${i}`);
      if (!t) break;
      followUps.push(t);
    }
    const warmUp = (str(form, "warmUp") ?? "").split(",").map((x) => Math.trunc(Number(x.trim()))).filter((x) => x > 0);
    const next = {
      ...s,
      enabled,
      startedOn: enabled && !s.startedOn ? new Date().toISOString().slice(0, 10) : s.startedOn,
      warmUp: warmUp.length ? warmUp : s.warmUp,
      dailyLimit: Math.max(1, num(form, "dailyLimit", s.dailyLimit)),
      windowStartHour: num(form, "windowStartHour", s.windowStartHour),
      windowEndHour: num(form, "windowEndHour", s.windowEndHour),
      minGapMinutes: Math.max(0, num(form, "minGapMinutes", s.minGapMinutes)),
      maxGapMinutes: Math.max(0, num(form, "maxGapMinutes", s.maxGapMinutes)),
      fromName: str(form, "fromName") ?? "",
      fromEmail: (str(form, "fromEmail") ?? "").toLowerCase(),
      postalAddress: str(form, "postalAddress") ?? "",
      phone: str(form, "phone") ?? "",
      alertEmail: str(form, "alertEmail") ?? "",
      followUps,
      followUpGapDays: Math.max(1, num(form, "followUpGapDays", s.followUpGapDays)),
      maxBounceRatePercent: Math.max(1, num(form, "maxBounceRatePercent", s.maxBounceRatePercent)),
      bounceCheckAfter: Math.max(1, num(form, "bounceCheckAfter", s.bounceCheckAfter)),
      // Switching sending on clears an emergency pause.
      pausedReason: enabled ? "" : s.pausedReason,
      pausedAt: enabled ? null : s.pausedAt,
    };
    if (enabled && !(next.fromEmail && next.fromName && next.postalAddress))
      throw new Error("Fill in From name, From email and Postal address before switching sending on.");
    await saveSending(entity, next);
    const p = await loadProfile(entity);
    await saveProfile(entity, {
      ...p,
      companyName: str(form, "companyName") ?? "",
      senderName: str(form, "senderName") ?? "",
      senderTitle: str(form, "senderTitle") ?? "",
      offer: str(form, "offer") ?? "",
      proofPoints: str(form, "proofPoints") ?? "",
      callToAction: str(form, "callToAction") ?? "a short call this week",
      exampleEmail: str(form, "exampleEmail") ?? "",
      autoWriteDrafts: form.get("autoWriteDrafts") === "on",
    });
    revalidatePath("/outreach", "layout");
  }, "Settings saved");
}

export async function pauseAllSending(form: FormData) {
  return runAction(back(form, "/outreach"), async () => {
    await requireRole("ADMIN", "MANAGER");
    await emergencyPause(str(form, "reason") ?? "Paused by hand.");
    revalidatePath("/outreach", "layout");
  }, "All sending is paused");
}

export async function undoTestOutreach(form: FormData) {
  return runAction(back(form, "/outreach/go-live"), async () => {
    await requireRole("ADMIN");
    const requeue = str(form, "requeue") === "1";
    const n = await undoTestSends(requeue);
    revalidatePath("/outreach", "layout");
    return n === 0
      ? "No brands needed resetting"
      : `${n} brand${n === 1 ? "" : "s"} reset to Not contacted${requeue ? "; their first emails are back in the queue" : "; their test emails were cancelled"}`;
  });
}

export async function cancelOutreachMessage(form: FormData) {
  return runAction(back(form, "/outreach"), async () => {
    await requireRole("ADMIN", "MANAGER");
    await db.outreachMessage.updateMany({ where: { id: str(form, "id")!, status: "QUEUED" }, data: { status: "CANCELLED", failureReason: "Cancelled by hand" } });
    revalidatePath("/outreach", "layout");
  }, "Email cancelled");
}

export async function addSuppression(form: FormData) {
  return runAction(back(form, "/outreach/do-not-contact"), async () => {
    await requireRole("ADMIN", "MANAGER");
    const email = str(form, "email");
    if (!email || !email.includes("@")) throw new Error("Enter an email address.");
    await suppress(email, "DO_NOT_CONTACT", null, str(form, "note"));
    revalidatePath("/outreach", "layout");
  }, "Added to Do Not Contact");
}

export async function removeSuppression(form: FormData) {
  return runAction(back(form, "/outreach/do-not-contact"), async () => {
    await requireRole("ADMIN", "MANAGER");
    await db.suppression.delete({ where: { id: str(form, "id")! } });
    revalidatePath("/outreach", "layout");
  }, "Removed from Do Not Contact");
}

export async function vendorDoNotContact(form: FormData) {
  const id = str(form, "id")!;
  return runAction(back(form, `/vendors/${id}`), async () => {
    await requireRole("ADMIN", "MANAGER", "AGENT");
    await markDoNotContact(id, str(form, "note"));
    revalidatePath("/", "layout");
  }, "Marked Do not contact");
}

export async function markReplyHandled(form: FormData) {
  return runAction(back(form, "/outreach/replies"), async () => {
    const viewer = await requireRole("ADMIN", "MANAGER", "AGENT");
    await db.outreachReply.update({ where: { id: str(form, "id")! }, data: { handledAt: new Date(), handledById: viewer.id } });
    revalidatePath("/outreach", "layout");
  }, "Marked as answered");
}

// ---- AI drafts ----

export async function approveDraft(form: FormData) {
  const id = str(form, "id")!;
  return runAction(back(form, "/outreach/drafts"), async () => {
    const viewer = await requireRole("ADMIN", "MANAGER", "AGENT");
    const found = await db.outreachDraft.findUnique({ where: { id }, select: { vendorId: true } });
    if (!found) throw new Error("This draft no longer exists. Newer drafts may have replaced it.");
    // A second click on Approve (or approving two drafts of one brand at once) can't queue two emails.
    const key = `approve.${found.vendorId}`;
    if (!(await claim(key, 60_000))) throw new Error("An email for this brand is already being approved.");
    try {
      return await approve(id, viewer.id, str(form, "subject"), str(form, "body"));
    } finally {
      await release(key);
    }
  });
}

async function approve(id: string, viewerId: string | null, subject?: string | null, body?: string | null) {
  const draft = await db.outreachDraft.findFirst({ where: { id, status: "PENDING" }, include: { vendor: true, client: true } });
  if (!draft) throw new Error("This draft was already reviewed.");
  const brandEntity = entityForVendor(draft.vendor);
  // Nothing is approved until the right client can send it.
  if (brandEntity === null) throw new Error(`Assign ${draft.vendor.name} to a client first.`);
  if (brandEntity !== draft.clientId) throw new Error("The brand's client changed after these drafts were written. Write new drafts.");
  const edited = (subject && subject !== draft.subject) || (body && body !== draft.body);
  await db.$transaction([
    // One email per brand: any other draft, including an older approval, is set aside.
    db.outreachDraft.updateMany({
      where: { vendorId: draft.vendorId, id: { not: id }, status: { in: ["PENDING", "APPROVED"] } },
      data: { status: "DISCARDED", reviewedAt: new Date() },
    }),
    db.outreachDraft.update({
      where: { id },
      data: { status: "APPROVED", reviewedAt: new Date(), reviewedById: viewerId, subject: subject ?? draft.subject, body: body ?? draft.body, editedAt: edited ? new Date() : draft.editedAt },
    }),
  ]);
  revalidatePath("/outreach", "layout");
  try {
    await queueFirstEmail(await db.outreachDraft.findUniqueOrThrow({ where: { id } }));
  } catch (err) {
    if (err instanceof CannotQueueEmail) return `Approved, but the email to ${draft.vendor.name} will not be sent: ${err.message}`;
    throw err;
  }
  return `Approved the email to ${draft.vendor.name}. It is waiting for a sending slot.`;
}

export async function saveDraftEdit(form: FormData) {
  return runAction(back(form, "/outreach/drafts"), async () => {
    await requireRole("ADMIN", "MANAGER", "AGENT");
    const subject = str(form, "subject");
    const body = str(form, "body");
    if (!subject || !body) throw new Error("Subject and email can't be empty.");
    const res = await db.outreachDraft.updateMany({ where: { id: str(form, "id")!, status: "PENDING" }, data: { subject, body, editedAt: new Date() } });
    if (!res.count) throw new Error("This draft was already reviewed.");
  }, "Changes saved");
}

export async function discardDrafts(form: FormData) {
  return runAction(back(form, "/outreach/drafts"), async () => {
    await requireRole("ADMIN", "MANAGER", "AGENT");
    await db.outreachDraft.updateMany({ where: { vendorId: str(form, "vendorId")!, status: "PENDING" }, data: { status: "DISCARDED", reviewedAt: new Date() } });
    revalidatePath("/outreach", "layout");
  }, "Drafts discarded");
}

// Longest a draft run can take before another click may start a new one.
const DRAFT_WRITING_MS = 5 * 60_000;

// Writing takes up to a few minutes (hot brands use DeepSeek's thinking mode),
// so it runs after the page answers.
export async function requestDrafts(form: FormData) {
  const vendorId = str(form, "vendorId")!;
  return runAction(back(form, `/vendors/${vendorId}`), async () => {
    await requireRole("ADMIN", "MANAGER", "AGENT");
    const vendor = await db.vendor.findUniqueOrThrow({ where: { id: vendorId } });
    if (!entityForVendor(vendor)) throw new Error(`Assign ${vendor.name} to a client before writing drafts; that client sends the email.`);
    if (!isAiConfigured()) throw new Error("The DeepSeek API key is not set (DEEPSEEK_API_KEY).");
    // One writer per brand: a repeated click while drafts are being written starts nothing new.
    const key = `drafts.${vendorId}`;
    if (!(await claim(key, DRAFT_WRITING_MS))) return `Drafts for ${vendor.name} are already being written. Refresh in a minute or two.`;
    after(async () => {
      try {
        await writeDrafts(vendorId);
      } catch (err) {
        console.error(`Drafts for ${vendor.name} failed`, err);
        await notifyTeam(`Drafts for ${vendor.name} could not be written`, err instanceof Error ? err.message : String(err), `/vendors/${vendorId}`);
      } finally {
        await release(key);
      }
      revalidatePath("/outreach", "layout");
    });
  }, "New drafts are being written. Refresh in a minute or two.");
}

// ---- Vendor outreach details ----

const TIERS = ["HOT", "MID", "LOW"] as const;

export async function saveVendorOutreach(form: FormData) {
  const id = str(form, "id")!;
  return runAction(back(form, `/vendors/${id}?tab=outreach`), async () => {
    const viewer = await requireRole("ADMIN", "MANAGER", "AGENT");
    const tierRaw = str(form, "tier");
    const tier = TIERS.find((t) => t === tierRaw) ?? null;
    const status = str(form, "outreachStatus") as OutreachStatus | null;
    await db.vendor.update({
      where: { id },
      data: {
        tier,
        country: str(form, "country"),
        businessType: str(form, "businessType"),
        personalNote: str(form, "personalNote"),
        aboutText: str(form, "aboutText"),
        ...(status && status in OUTREACH_STATUS_LABELS ? { outreachStatus: status } : {}),
        lastEditedAt: new Date(),
        lastEditedById: viewer.id,
      },
    });
    revalidatePath(`/vendors/${id}`);
  }, "Saved");
}

export async function addVendorContact(form: FormData) {
  const vendorId = str(form, "vendorId")!;
  return runAction(back(form, `/vendors/${vendorId}?tab=outreach`), async () => {
    await requireRole("ADMIN", "MANAGER", "AGENT", "RESEARCHER");
    const type = str(form, "type") === "PHONE" ? "PHONE" : "EMAIL";
    let value = str(form, "value");
    if (!value) throw new Error("Enter an email or phone number.");
    if (type === "EMAIL") {
      value = value.toLowerCase().replace(/^mailto:/, "");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new Error("That is not a valid email address.");
    }
    const confidence = (["HIGH", "MEDIUM", "LOW", "UNVERIFIED"].find((c) => c === str(form, "confidence")) ?? "HIGH") as Confidence;
    await db.vendorContact.upsert({
      where: { vendorId_type_value: { vendorId, type, value } },
      update: { confidence, checkedAt: new Date() },
      create: { vendorId, type, value, source: "MANUAL", confidence, checkedAt: new Date() },
    });
    const v = await db.vendor.findUniqueOrThrow({ where: { id: vendorId } });
    const list = type === "EMAIL" ? v.emails : v.phones;
    if (!list.includes(value)) await db.vendor.update({ where: { id: vendorId }, data: type === "EMAIL" ? { emails: [...v.emails, value] } : { phones: [...v.phones, value] } });
    await refreshContacts(vendorId);
    revalidatePath(`/vendors/${vendorId}`);
  }, "Contact added");
}

export async function deleteVendorContact(form: FormData) {
  const id = str(form, "id")!;
  const c = await db.vendorContact.findUniqueOrThrow({ where: { id } });
  return runAction(back(form, `/vendors/${c.vendorId}?tab=outreach`), async () => {
    await requireRole("ADMIN", "MANAGER", "AGENT", "RESEARCHER");
    await db.vendorContact.delete({ where: { id } });
    const v = await db.vendor.findUniqueOrThrow({ where: { id: c.vendorId } });
    await db.vendor.update({ where: { id: v.id }, data: { emails: v.emails.filter((e) => e !== c.value), phones: v.phones.filter((p) => p !== c.value) } });
    revalidatePath(`/vendors/${c.vendorId}`);
  }, "Contact removed");
}

// Find website & contacts: searches in the background right away. If that is cut off,
// the vendor stays queued and the cron picks it up.
export async function findContacts(form: FormData) {
  const vendorId = str(form, "vendorId")!;
  return runAction(back(form, `/vendors/${vendorId}?tab=outreach`), async () => {
    await requireRole("ADMIN", "MANAGER", "AGENT", "RESEARCHER");
    await queueEnrichment([vendorId]);
    after(async () => {
      try {
        await enrichAndDraft(vendorId, Date.now() + 240_000);
      } catch (err) {
        console.error(`Contact search for vendor ${vendorId} failed`, err);
      }
      revalidatePath(`/vendors/${vendorId}`);
    });
  }, "Searching the website. Refresh in a minute.");
}

// A guessed address the team trusts becomes a normal, sendable one.
export async function trustGuessedEmail(form: FormData) {
  const id = str(form, "id")!;
  const c = await db.vendorContact.findUniqueOrThrow({ where: { id } });
  return runAction(back(form, `/vendors/${c.vendorId}?tab=outreach`), async () => {
    await requireRole("ADMIN", "MANAGER", "AGENT", "RESEARCHER");
    await db.vendorContact.update({ where: { id }, data: { source: "MANUAL", confidence: "HIGH", checkedAt: new Date() } });
    const v = await db.vendor.findUniqueOrThrow({ where: { id: c.vendorId } });
    await db.vendor.update({
      where: { id: v.id },
      data: v.emails.includes(c.value) ? {} : { emails: [...v.emails, c.value] },
    });
    await refreshContacts(v.id);
    revalidatePath(`/vendors/${c.vendorId}`);
  }, "This email will be used");
}
