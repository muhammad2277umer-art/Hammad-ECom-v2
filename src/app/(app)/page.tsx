import Link from "next/link";
import { syncAll, writeAllFollowUps, writeFollowUp } from "@/app/actions";
import { can, vendorScope } from "@/lib/access";
import { db } from "@/lib/db";
import { currentUser, type Viewer } from "@/lib/session";
import { STATUSES, STATUS_LABELS, VENDOR_LABELS, VENDOR_PLURAL, VENDOR_TYPES } from "@/lib/constants";
import { followUpDueWhere } from "@/lib/workflow";
import { MessageList } from "@/components/messages";
import { OutreachDashboard } from "@/components/outreach-dashboard";
import { WelcomeBanner } from "@/components/welcome-banner";
import { Card, Flash, PageHeader, Stat, StatusBadge, btnPrimary, btnSecondary, fmtDate, one, type SearchParams } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";

export const dynamic = "force-dynamic";

const TONES: Record<string, string> = {
  IN_PROGRESS: "text-violet-700",
  EMAILED: "text-blue-700",
  FOLLOW_UP: "text-amber-700",
  APPROVED: "text-emerald-700",
  REJECTED: "text-rose-700",
};

export default async function Dashboard({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const viewer = (await currentUser())!;
  const scope = vendorScope(viewer);
  const outreach = can.outreach(viewer);
  const [byStatus, byType, pendingDrafts, due, clientCount, recentDrafts, recentReplies] = await Promise.all([
    db.vendor.groupBy({ by: ["status"], where: scope, _count: true }),
    db.vendor.groupBy({ by: ["type"], where: scope, _count: true }),
    db.emailMessage.count({ where: { folder: "DRAFT" } }),
    db.vendor.findMany({
      where: followUpDueWhere(),
      include: { client: true },
      orderBy: { lastEmailedAt: "asc" },
    }),
    db.client.count(),
    db.emailMessage.findMany({
      where: { folder: "DRAFT" },
      include: { vendor: { select: { id: true, name: true } }, mailbox: { select: { address: true } } },
      orderBy: { updatedAt: "desc" },
      take: 5,
    }),
    db.emailMessage.findMany({
      where: { folder: "INBOX", vendorId: { not: null } },
      include: { vendor: { select: { id: true, name: true } }, mailbox: { select: { address: true } } },
      orderBy: { date: "desc" },
      take: 5,
    }),
  ]);
  const counts = Object.fromEntries(byStatus.map((s) => [s.status, s._count]));
  const total = byStatus.reduce((n, s) => n + s._count, 0);

  return (
    <div>
      <WelcomeBanner />
      <PageHeader
        title="Dashboard"
        subtitle={viewer.role === "HUNTER" ? `${total} vendors hunted by you` : `${total} hunted vendors across ${clientCount} clients`}
        actions={
          outreach && <form action={syncAll}>
            <input type="hidden" name="returnTo" value="/" />
            <SubmitButton className={btnSecondary} pendingText="Syncing…">Sync all mailboxes</SubmitButton>
          </form>
        }
      />
      <Flash msg={one(sp.msg)} error={one(sp.error)} />
      <Queue viewer={viewer} />
      {outreach && <OutreachDashboard />}
      <h2 className="mb-3 text-sm font-semibold text-slate-700">{outreach ? "Vendors and client mailboxes" : "Vendors"}</h2>

      <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {VENDOR_TYPES.map((t) => (
          <Stat key={t} label={VENDOR_PLURAL[t]} value={byType.find((x) => x.type === t)?._count ?? 0} href={`/vendors?type=${t}`} />
        ))}
        {outreach && <Stat label="Pending drafts" value={pendingDrafts} tone="text-amber-700" />}
      </div>
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {STATUSES.map((s) => (
          <Stat key={s} label={STATUS_LABELS[s]} value={counts[s] ?? 0} tone={TONES[s]} href={`/vendors?status=${s}`} />
        ))}
      </div>

      {outreach && <div className="grid gap-6 lg:grid-cols-2">
        <Card
          title={`Follow-ups due (${due.length})`}
          actions={
            due.length > 0 && (
              <form action={writeAllFollowUps}>
                <input type="hidden" name="returnTo" value="/" />
                <SubmitButton className={btnPrimary} pendingText="Writing drafts…">Write all follow-up drafts</SubmitButton>
              </form>
            )
          }
          className="lg:col-span-2"
        >
          {due.length === 0 ? (
            <p className="text-sm text-slate-500">No vendors waiting on a follow-up. Vendors appear here 3 days after an email with no reply.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-slate-500">
                  <tr>
                    <th className="pb-2">Vendor</th>
                    <th className="pb-2">Type</th>
                    <th className="pb-2">Client</th>
                    <th className="pb-2">Last emailed</th>
                    <th className="pb-2">Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {due.map((b) => (
                    <tr key={b.id}>
                      <td className="py-2"><Link href={`/vendors/${b.id}`} className="font-medium text-indigo-700 hover:underline">{b.name}</Link></td>
                      <td className="py-2">{VENDOR_LABELS[b.type]}</td>
                      <td className="py-2">{b.client?.name}</td>
                      <td className="py-2">{fmtDate(b.lastEmailedAt)}</td>
                      <td className="py-2"><StatusBadge status={b.status} /></td>
                      <td className="py-2 text-right">
                        <form action={writeFollowUp}>
                          <input type="hidden" name="vendorId" value={b.id} />
                          <input type="hidden" name="returnTo" value="/" />
                          <SubmitButton className={btnSecondary} pendingText="Writing…">Write follow-up draft</SubmitButton>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card title="Latest drafts waiting to send">
          <MessageList messages={recentDrafts} returnTo="/" showMailbox empty="No pending drafts." />
        </Card>
        <Card title="Latest vendor replies">
          <MessageList messages={recentReplies} returnTo="/" showMailbox empty="No replies yet." />
        </Card>
      </div>}
    </div>
  );
}

// Each role's next vendors: hunters their approved vendors, researchers the
// untouched ones, outreach the ones in progress.
const QUEUES = {
  HUNTER: { title: "Approved: ready for products", status: "APPROVED", tab: "products", empty: "None of your vendors is approved yet." },
  RESEARCHER: { title: "Waiting for contacts and links", status: "UNTOUCHED", tab: "contact", empty: "Nothing waiting. Every vendor has been researched." },
  AGENT: { title: "In-Progress: ready for outreach", status: "IN_PROGRESS", tab: "lead", empty: "No vendors in progress right now." },
} as const;

async function Queue({ viewer }: { viewer: Viewer }) {
  if (!(viewer.role in QUEUES)) return null;
  const q = QUEUES[viewer.role as keyof typeof QUEUES];
  const where = { ...vendorScope(viewer), status: q.status };
  const [vendors, count] = await Promise.all([
    db.vendor.findMany({
      where,
      include: { huntedBy: { select: { name: true } } },
      orderBy: q.status === "APPROVED" ? { approvedAt: { sort: "desc", nulls: "last" } } : { createdAt: "asc" },
      take: 10,
    }),
    db.vendor.count({ where }),
  ]);
  return (
    <Card title={`${q.title} (${count})`} actions={count > 10 && <Link href={`/vendors?status=${q.status}`} className={btnSecondary}>See all</Link>} className="mb-6">
      {vendors.length ? (
        <ul className="divide-y divide-slate-100 text-sm">
          {vendors.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center gap-3 py-2">
              <Link href={`/vendors/${v.id}?tab=${q.tab}`} className="font-medium text-indigo-700 hover:underline">{v.name}</Link>
              <span className="text-xs text-slate-500">{VENDOR_LABELS[v.type]}{v.huntedBy && viewer.role !== "HUNTER" ? ` · hunted by ${v.huntedBy.name}` : ""}</span>
              <span className="ml-auto text-xs text-slate-400">{fmtDate(q.status === "APPROVED" ? v.approvedAt : v.createdAt)}</span>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-slate-500">{q.empty}</p>}
    </Card>
  );
}
