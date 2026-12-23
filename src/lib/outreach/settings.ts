import type { Prisma } from "@prisma/client";
import { db } from "../db";
import { listEntities, settingKey, type Entity } from "./entities";

export async function getSetting<T = unknown>(key: string): Promise<T | null> {
  const row = await db.setting.findUnique({ where: { key } });
  return (row?.value as T) ?? null;
}

export async function putSetting(key: string, value: unknown) {
  const json = value as Prisma.InputJsonValue;
  await db.setting.upsert({ where: { key }, update: { value: json }, create: { key, value: json } });
}

type Raw = Record<string, unknown>;
const s = (v: unknown) => (v == null ? "" : String(v)).trim();
const n = (v: unknown, d: number) => (v == null || v === "" || Number.isNaN(Number(v)) ? d : Math.trunc(Number(v)));

// ---- Sending settings (Settings > Sending, one per company) ----------------

export const DEFAULT_WARM_UP = [20, 40, 60, 80, 100];
export const MAX_FOLLOW_UPS = 3;
export const DEFAULT_FOLLOW_UPS = [
  "Hi {brand} team,\n\nI am following up on my email below about opening a direct wholesale account with {brand}. " +
    "If you sell through an authorized distributor instead, could you point me to them?\n\nThank you,\n{sender}",
  "Hi {brand} team,\n\nI wanted to try one last time. If a wholesale account is possible, your catalog or account application " +
    "is all we need to get started. If you prefer to work through a distributor, their name would help just as much." +
    "\n\nThanks again,\n{sender}",
];

export type SendingSettings = {
  enabled: boolean;
  startedOn: string | null; // YYYY-MM-DD, week 1 of the warm-up
  warmUp: number[];
  dailyLimit: number;
  windowStartHour: number;
  windowEndHour: number;
  minGapMinutes: number;
  maxGapMinutes: number;
  fromName: string;
  fromEmail: string;
  postalAddress: string;
  phone: string;
  alertEmail: string;
  followUps: string[];
  followUpGapDays: number;
  maxBounceRatePercent: number;
  bounceCheckAfter: number;
  pausedReason: string;
  pausedAt: string | null;
};

export function sendingFromRaw(d: Raw): SendingSettings {
  const warm = (Array.isArray(d.warm_up) ? d.warm_up : s(d.warm_up).split(","))
    .map((x) => Math.trunc(Number(String(x).trim())))
    .filter((x) => x > 0);
  let followUps = DEFAULT_FOLLOW_UPS;
  if ("follow_up_1" in d) {
    followUps = [];
    for (let i = 1; i <= MAX_FOLLOW_UPS; i++) {
      const t = s(d[`follow_up_${i}`]);
      if (!t) break;
      followUps.push(t);
    }
  }
  return {
    enabled: d.enabled === true || d.enabled === "1" || d.enabled === "on" || d.enabled === 1,
    startedOn: s(d.started_on).slice(0, 10) || null,
    warmUp: warm.length ? warm : DEFAULT_WARM_UP,
    dailyLimit: Math.max(1, n(d.daily_limit, 100)),
    windowStartHour: n(d.window_start_hour, 9),
    windowEndHour: n(d.window_end_hour, 17),
    minGapMinutes: Math.max(0, n(d.min_gap_minutes, 2)),
    maxGapMinutes: Math.max(0, n(d.max_gap_minutes, 6)),
    fromName: s(d.from_name),
    fromEmail: s(d.from_email),
    postalAddress: s(d.postal_address),
    phone: s(d.phone),
    alertEmail: s(d.alert_email),
    followUps,
    followUpGapDays: Math.max(1, n(d.follow_up_gap_days, 4)),
    maxBounceRatePercent: Math.max(1, n(d.max_bounce_rate_percent, 5)),
    bounceCheckAfter: Math.max(1, n(d.bounce_check_after, 30)),
    pausedReason: s(d.paused_reason),
    pausedAt: s(d.paused_at) || null,
  };
}

export function sendingToRaw(x: SendingSettings): Raw {
  const raw: Raw = {
    enabled: x.enabled,
    started_on: x.startedOn,
    warm_up: x.warmUp.join(", "),
    daily_limit: x.dailyLimit,
    window_start_hour: x.windowStartHour,
    window_end_hour: x.windowEndHour,
    min_gap_minutes: x.minGapMinutes,
    max_gap_minutes: x.maxGapMinutes,
    from_name: x.fromName,
    from_email: x.fromEmail,
    postal_address: x.postalAddress,
    phone: x.phone,
    alert_email: x.alertEmail,
    follow_up_gap_days: x.followUpGapDays,
    max_bounce_rate_percent: x.maxBounceRatePercent,
    bounce_check_after: x.bounceCheckAfter,
    paused_reason: x.pausedReason,
    paused_at: x.pausedAt,
  };
  for (let i = 1; i <= MAX_FOLLOW_UPS; i++) raw[`follow_up_${i}`] = x.followUps[i - 1] ?? "";
  return raw;
}

export async function loadSending(entity: Entity) {
  return sendingFromRaw((await getSetting<Raw>(await settingKey(entity, "sending"))) ?? {});
}

export async function saveSending(entity: Entity, x: SendingSettings) {
  await putSetting(await settingKey(entity, "sending"), sendingToRaw(x));
}

// The team's alert address: AKZamZam's (where it has always lived), otherwise the first client that has one.
export async function teamAlertEmail() {
  const all = (await listEntities()).sort((a, b) => Number(b.key === "akzamzam") - Number(a.key === "akzamzam"));
  for (const e of all) {
    const to = (await loadSending(e.id)).alertEmail;
    if (to) return to;
  }
  return "";
}

export const isPaused = (x: SendingSettings) => !x.enabled && x.pausedReason !== "";
// Sender and footer details are required by law before anything is sent.
export const isSendingComplete = (x: SendingSettings) => !!(x.fromEmail && x.fromName && x.postalAddress);

const DAY = 86_400_000;

// How many emails may go out on the given day during the warm-up.
export function dailyCap(x: SendingSettings, day: Date) {
  let week = 0;
  if (x.startedOn) {
    const start = Date.parse(`${x.startedOn}T00:00:00Z`);
    const today = Date.parse(`${day.toISOString().slice(0, 10)}T00:00:00Z`);
    week = Math.floor(Math.max(0, Math.round((today - start) / DAY)) / 7);
  }
  return Math.min(x.warmUp[Math.min(week, x.warmUp.length - 1)], x.dailyLimit);
}

// A working hour on a weekday in the recipient's time zone.
export function isBusinessHour(x: SendingSettings, moment: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", hour: "numeric", hourCycle: "h23" }).formatToParts(moment);
  const weekday = parts.find((p) => p.type === "weekday")?.value;
  const hour = Number(parts.find((p) => p.type === "hour")?.value);
  return weekday !== "Sat" && weekday !== "Sun" && hour >= x.windowStartHour && hour < x.windowEndHour;
}

// ---- Outreach profile (who is writing and what they offer) ------------------

export type OutreachProfile = {
  companyName: string;
  senderName: string;
  senderTitle: string;
  offer: string;
  proofPoints: string;
  callToAction: string;
  exampleEmail: string;
  autoWriteDrafts: boolean;
};

export function profileFromRaw(d: Raw): OutreachProfile {
  return {
    companyName: s(d.company_name),
    senderName: s(d.sender_name),
    senderTitle: s(d.sender_title),
    offer: s(d.offer),
    proofPoints: s(d.proof_points),
    callToAction: s(d.call_to_action) || "a short call this week",
    exampleEmail: s(d.example_email),
    autoWriteDrafts: d.auto_write_drafts === true || d.auto_write_drafts === "1" || d.auto_write_drafts === "on",
  };
}

export function profileToRaw(p: OutreachProfile): Raw {
  return {
    company_name: p.companyName,
    sender_name: p.senderName,
    sender_title: p.senderTitle,
    offer: p.offer,
    proof_points: p.proofPoints,
    call_to_action: p.callToAction,
    example_email: p.exampleEmail,
    auto_write_drafts: p.autoWriteDrafts,
  };
}

export async function loadProfile(entity: Entity) {
  return profileFromRaw((await getSetting<Raw>(await settingKey(entity, "outreach_profile"))) ?? {});
}

export async function saveProfile(entity: Entity, p: OutreachProfile) {
  await putSetting(await settingKey(entity, "outreach_profile"), profileToRaw(p));
}

export const signature = (p: OutreachProfile, sep = "\n") => [p.senderName, p.senderTitle, p.companyName].filter(Boolean).join(sep);
export const isProfileComplete = (p: OutreachProfile) => !!(p.companyName && p.senderName && p.offer);
