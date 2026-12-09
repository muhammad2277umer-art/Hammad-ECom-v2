import { Card, Stat } from "@/components/ui";
import { db } from "@/lib/db";
import { ENTITIES, ENTITY_SHORT, isTestMode } from "@/lib/outreach/entities";
import { dailyCap, isPaused, loadSending } from "@/lib/outreach/settings";
import { OUTREACH_STATUS_LABELS } from "@/lib/outreach/status";

// DeepSeek prices per million tokens, at the peak-hour rate, so the real bill is the same or lower.
const PRICES = { input: 0.3, cachedInput: 0.006, output: 1.2 };
const DAY = 86_400_000;
const n = (x: number) => x.toLocaleString("en-US");

// The outreach at a glance: totals, today's sending, and two charts.
export async function OutreachDashboard() {
  const now = new Date();
  const startOfDay = new Date(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
  const from = new Date(startOfDay.getTime() - 29 * DAY);
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const sent = { status: "SENT", isTest: false } as const;

  const [byEnrichment, byOutreach, sentAll, sentWeek, replies, bounces, queued, draftsToReview, recentSent, usage, perEntity] = await Promise.all([
    db.vendor.groupBy({ by: ["enrichmentStatus"], _count: true }),
    db.vendor.groupBy({ by: ["outreachStatus"], _count: true }),
    db.outreachMessage.count({ where: sent }),
    db.outreachMessage.count({ where: { ...sent, sentAt: { gte: new Date(now.getTime() - 7 * DAY) } } }),
    db.outreachMessage.count({ where: { ...sent, repliedAt: { not: null } } }),
    db.outreachMessage.count({ where: { ...sent, bouncedAt: { not: null } } }),
    db.outreachMessage.count({ where: { status: "QUEUED" } }),
    db.vendor.count({ where: { drafts: { some: { status: "PENDING" } } } }),
    db.outreachMessage.findMany({ where: { ...sent, sentAt: { gte: from } }, select: { sentAt: true } }),
    db.aiUsage.aggregate({ where: { createdAt: { gte: monthStart } }, _sum: { promptTokens: true, cachedTokens: true, completionTokens: true }, _count: true }),
    Promise.all(ENTITIES.map(async (e) => {
      const client = await db.client.findUnique({ where: { entityKey: e } });
      const settings = await loadSending(e);
      const today = client ? await db.outreachMessage.count({ where: { clientId: client.id, source: "PORTAL", status: "SENT", sentAt: { gte: startOfDay } } }) : 0;
      const tierFilter = e === "akzamzam" ? { tier: "HOT" as const } : { tier: { in: ["MID" as const, "LOW" as const] } };
      const [interested, done] = await Promise.all([
        db.vendor.count({ where: { ...tierFilter, outreachStatus: "INTERESTED" } }),
        db.vendor.count({ where: { ...tierFilter, outreachStatus: "DONE" } }),
      ]);
      return { e, settings, today, interested, done };
    })),
  ]);

  const enrich = Object.fromEntries(byEnrichment.map((r) => [r.enrichmentStatus, r._count])) as Record<string, number>;
  const outreach = Object.fromEntries(byOutreach.map((r) => [r.outreachStatus, r._count])) as Record<string, number>;
  const vendors = byEnrichment.reduce((a, r) => a + r._count, 0);
  const sentToday = perEntity.reduce((a, r) => a + r.today, 0);
  const anyPaused = perEntity.some((r) => isPaused(r.settings));
  const s = usage._sum;
  const cost = (((s.promptTokens ?? 0) - (s.cachedTokens ?? 0)) * PRICES.input + (s.cachedTokens ?? 0) * PRICES.cachedInput + (s.completionTokens ?? 0) * PRICES.output) / 1_000_000;

  const days = Array.from({ length: 30 }, (_, i) => new Date(from.getTime() + i * DAY).toISOString().slice(0, 10));
  const perDay = new Map(days.map((d) => [d, 0]));
  for (const m of recentSent) if (m.sentAt) { const d = m.sentAt.toISOString().slice(0, 10); perDay.set(d, (perDay.get(d) ?? 0) + 1); }
  const dayMax = Math.max(1, ...perDay.values());
  const statusRows = (Object.keys(OUTREACH_STATUS_LABELS) as (keyof typeof OUTREACH_STATUS_LABELS)[]).map((k) => ({ label: OUTREACH_STATUS_LABELS[k], count: outreach[k] ?? 0 }));
  const statusMax = Math.max(1, ...statusRows.map((r) => r.count));
  const fmtDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const per = (k: "interested" | "done") => perEntity.map((r) => `${ENTITY_SHORT[r.e]} ${r[k]}`).join(" · ");

  return (
    <section className="mb-8">
      <h2 className="mb-3 text-sm font-semibold text-slate-700">Outreach</h2>
      <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-6">
        <Stat label="Vendors" value={n(vendors)} href="/vendors" hint={`${n(enrich.READY ?? 0)} ready · ${n(enrich.NEEDS_REVIEW ?? 0)} need review · ${n((enrich.PENDING ?? 0) + (enrich.QUEUED ?? 0))} not searched`} />
        <Stat label="Emails sent" value={n(sentAll)} href="/outreach" hint={`${n(sentWeek)} in the last 7 days, including the sheet's history`} />
        <Stat label="Interested" value={n(outreach.INTERESTED ?? 0)} tone="text-emerald-700" hint={per("interested")} />
        <Stat label="Deals done" value={n(outreach.DONE ?? 0)} tone="text-emerald-700" hint={per("done")} />
        <Stat label="Replies" value={n(replies)} href="/outreach/replies" hint="Emails the brand answered" />
        <Stat label="Bounces" value={n(bounces)} tone={bounces ? "text-rose-700" : undefined} hint="Could not be delivered" />
      </div>
      <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Sent today" value={n(sentToday)} href="/outreach/sending" tone={anyPaused ? "text-rose-700" : undefined}
          hint={`${perEntity.map((r) => `${ENTITY_SHORT[r.e]}: ${isPaused(r.settings) ? "emergency pause" : !r.settings.enabled ? "off" : `${r.today} of ${dailyCap(r.settings, now)}`}`).join(" · ")}${isTestMode() ? " · test mode" : ""}`}
        />
        <Stat label="Waiting to send" value={n(queued)} href="/outreach" hint="Approved emails in the queue" />
        <Stat label="Drafts to review" value={n(draftsToReview)} href="/outreach/drafts" hint={draftsToReview ? "Open Outreach → Review drafts" : "Nothing waiting"} />
        <Stat label="DeepSeek this month" value={`$${cost.toFixed(2)}`} hint={`${n(usage._count)} requests · upper estimate`} />
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Card title="Emails sent per day">
          <p className="-mt-2 mb-3 text-xs text-slate-500">Last 30 days, including emails imported from the sheet</p>
          <div className="relative h-40 border-b border-slate-200" role="img" aria-label="Emails sent per day, last 30 days">
            {[1].map((f) => (
              <div key={f} className="absolute inset-x-0 border-t border-slate-100" style={{ bottom: `${f * 100}%` }}>
                <span className="absolute -top-2 right-0 bg-white pl-1 text-[10px] text-slate-400">{Math.round(dayMax * f)}</span>
              </div>
            ))}
            <div className="absolute inset-0 flex items-end gap-[2px] pr-6">
              {days.map((d) => {
                const c = perDay.get(d) ?? 0;
                return (
                  <div key={d} className="group relative flex h-full flex-1 items-end">
                    <div className="w-full max-w-[16px] rounded-t-[4px] bg-[#257de0] group-hover:bg-[#1c62b4]" style={{ height: c ? `${Math.max(2, (c / dayMax) * 100)}%` : 0 }} />
                    <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded bg-slate-900 px-2 py-1 text-xs text-white group-hover:block">
                      {fmtDay(d)}: {c} sent
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="mt-1 flex justify-between pr-6 text-[10px] text-slate-400">
            <span>{fmtDay(days[0])}</span><span>{fmtDay(days[14])}</span><span>{fmtDay(days[29])}</span>
          </div>
          <table className="sr-only">
            <thead><tr><th>Day</th><th>Emails sent</th></tr></thead>
            <tbody>{days.map((d) => <tr key={d}><td>{fmtDay(d)}</td><td>{perDay.get(d)}</td></tr>)}</tbody>
          </table>
        </Card>
        <Card title="Brands by outreach status">
          <ul className="space-y-1.5">
            {statusRows.map((r) => (
              <li key={r.label} className="grid grid-cols-[9.5rem_1fr_3rem] items-center gap-2 text-xs" title={`${r.label}: ${r.count}`}>
                <span className="truncate text-slate-600">{r.label}</span>
                <span className="h-3 rounded-r-[4px] bg-slate-50">
                  {r.count > 0 && <span className="block h-3 rounded-r-[4px] bg-[#257de0]" style={{ width: `${Math.max(1, (r.count / statusMax) * 100)}%` }} />}
                </span>
                <span className="text-right tabular-nums text-slate-700">{n(r.count)}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </section>
  );
}
