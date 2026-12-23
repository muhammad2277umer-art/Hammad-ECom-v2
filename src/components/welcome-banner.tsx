import Link from "next/link";
import { BrandMark } from "@/components/brand";
import { db } from "@/lib/db";
import { entityIds, isTestMode } from "@/lib/outreach/entities";
import { isPaused, loadSending } from "@/lib/outreach/settings";
import { currentUser } from "@/lib/session";

const TZ = process.env.APP_TIMEZONE || undefined;

const STATUS_TONES = {
  danger: "text-rose-300",
  info: "text-sky-300",
  success: "text-emerald-300",
  muted: "text-slate-300",
} as const;

const SHORTCUT_ICONS = {
  replies: "M8 10h8M8 14h5M4.5 5.5h15v10h-9l-4.5 3.5v-3.5h-1.5z",
  drafts: "M3.5 8.5l8.5-5 8.5 5v11h-17zM3.5 8.5l8.5 6 8.5-6",
  vendors: "M3 9l1.5-5h15L21 9M3 9h18M4 9v11h16V9M9.5 20v-6h5v6",
};

// The greeting at the top of the dashboard: what needs a person today,
// whether sending is running, and shortcuts to the work.
export async function WelcomeBanner() {
  const now = new Date();
  const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: TZ }).format(now));
  const today = now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: TZ });
  const [viewer, settings, replies, drafts, toCheck] = await Promise.all([
    currentUser(),
    entityIds().then((ids) => Promise.all(ids.map((e) => loadSending(e)))),
    db.outreachReply.count({ where: { kind: "REPLY", handledAt: null } }),
    db.vendor.count({ where: { drafts: { some: { status: "PENDING" } } } }),
    db.vendor.count({ where: { enrichmentStatus: "NEEDS_REVIEW" } }),
  ]);
  const enabled = settings.some((s) => s.enabled);
  const sending = settings.some(isPaused)
    ? { label: "Emergency pause", tone: "danger" as const }
    : enabled && isTestMode()
      ? { label: "Sending · test mailbox", tone: "info" as const }
      : enabled
        ? { label: "Sending is live", tone: "success" as const }
        : { label: "Sending is off", tone: "muted" as const };
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const firstName = viewer?.id ? viewer.name.trim().split(/\s+/)[0] : "there";
  const shortcuts = [
    { label: "Replies to answer", count: replies, href: "/outreach/replies", icon: SHORTCUT_ICONS.replies },
    { label: "Drafts to review", count: drafts, href: "/outreach/drafts", icon: SHORTCUT_ICONS.drafts },
    { label: "Vendors to check", count: toCheck, href: "/vendors?contacts=NEEDS_REVIEW", icon: SHORTCUT_ICONS.vendors },
  ];

  return (
    <div className="az-banner mb-8">
      <div className="az-banner-glow" aria-hidden="true" />
      <div className="az-banner-grid" aria-hidden="true" />
      <BrandMark className="az-banner-mark" />
      <div className="relative flex flex-col gap-6 2xl:flex-row 2xl:items-end 2xl:justify-between">
        <div className="min-w-0 space-y-2">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-indigo-300">{today}</p>
          <h2 className="az-heading text-2xl font-extrabold text-white lg:text-[2.1rem]">{greeting}, {firstName}</h2>
          <p className="text-[0.95rem] text-slate-400">Here is what needs a person in the outreach today.</p>
          <span className={`az-status mt-2 ${STATUS_TONES[sending.tone]}`}>
            <span className="az-status-dot" />
            {sending.label}
          </span>
        </div>
        <div className="grid gap-3 sm:grid-cols-3 2xl:shrink-0">
          {shortcuts.map((s) => (
            <Link key={s.href} href={s.href} className="az-shortcut">
              <span className="az-shortcut-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="size-5"><path d={s.icon} /></svg>
              </span>
              <span className="flex flex-col">
                <span className="az-heading text-[1.35rem] font-extrabold leading-tight text-white">{s.count.toLocaleString("en-US")}</span>
                <span className="text-xs text-slate-400">{s.label}</span>
              </span>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
