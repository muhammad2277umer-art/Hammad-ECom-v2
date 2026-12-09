"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { back, runAction, str } from "@/lib/form";
import { isEntity, type Entity } from "@/lib/outreach/entities";
import { emergencyPause } from "@/lib/outreach/pause";
import { MAX_FOLLOW_UPS, loadProfile, loadSending, saveProfile, saveSending } from "@/lib/outreach/settings";
import { markDoNotContact, suppress } from "@/lib/outreach/vendor";

function entityOf(form: FormData): Entity {
  const e = str(form, "entity");
  if (!isEntity(e)) throw new Error("Unknown company");
  return e;
}

const num = (form: FormData, key: string, fallback: number) => {
  const v = Number(str(form, key));
  return Number.isFinite(v) && str(form, key) !== null ? Math.trunc(v) : fallback;
};

export async function saveSendingSettings(form: FormData) {
  return runAction(back(form, "/outreach/sending"), async () => {
    const entity = entityOf(form);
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
      alertEmail: entity === "akzamzam" ? (str(form, "alertEmail") ?? "") : s.alertEmail,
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
    await emergencyPause(str(form, "reason") ?? "Paused by hand.");
    revalidatePath("/outreach", "layout");
  }, "All sending is paused");
}

export async function cancelOutreachMessage(form: FormData) {
  return runAction(back(form, "/outreach"), async () => {
    await db.outreachMessage.updateMany({ where: { id: str(form, "id")!, status: "QUEUED" }, data: { status: "CANCELLED", failureReason: "Cancelled by hand" } });
    revalidatePath("/outreach", "layout");
  }, "Email cancelled");
}

export async function addSuppression(form: FormData) {
  return runAction(back(form, "/outreach/do-not-contact"), async () => {
    const email = str(form, "email");
    if (!email || !email.includes("@")) throw new Error("Enter an email address.");
    await suppress(email, "DO_NOT_CONTACT", null, str(form, "note"));
    revalidatePath("/outreach", "layout");
  }, "Added to Do Not Contact");
}

export async function removeSuppression(form: FormData) {
  return runAction(back(form, "/outreach/do-not-contact"), async () => {
    await db.suppression.delete({ where: { id: str(form, "id")! } });
    revalidatePath("/outreach", "layout");
  }, "Removed from Do Not Contact");
}

export async function vendorDoNotContact(form: FormData) {
  const id = str(form, "id")!;
  return runAction(back(form, `/vendors/${id}`), async () => {
    await markDoNotContact(id, str(form, "note"));
    revalidatePath("/", "layout");
  }, "Marked Do not contact");
}

export async function markReplyHandled(form: FormData) {
  return runAction(back(form, "/outreach/replies"), async () => {
    await db.outreachReply.update({ where: { id: str(form, "id")! }, data: { handledAt: new Date() } });
    revalidatePath("/outreach", "layout");
  }, "Marked as answered");
}
