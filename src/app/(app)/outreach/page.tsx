import Link from "next/link";
import { cancelOutreachMessage, pauseAllSending } from "@/app/outreach-actions";
import { OutreachNav } from "@/components/outreach-tabs";
import { Card, Flash, PageHeader, Stat, btnDanger, fmtDateTime, one, type SearchParams } from "@/components/ui";
import { db } from "@/lib/db";
import { redirect } from "next/navigation";
import { entityClient, isTestMode, pickEntity, sendingMailbox } from "@/lib/outreach/entities";
import { recentBounces } from "@/lib/outreach/pause";
import { dailyCap, isPaused, isSendingComplete, loadSending } from "@/lib/outreach/settings";
import { SubmitButton } from "@/components/submit-button";

export const dynamic = "force-dynamic";

const STATUS_STYLE: Record<string, string> = {
  QUEUED: "bg-amber-100 text-amber-800",
  SENT: "bg-emerald-100 text-emerald-700",
  FAILED: "bg-rose-100 text-rose-700",
  CANCELLED: "bg-slate-100 text-slate-600",
};

export default async function OutreachPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const picked = await pickEntity(one(sp.e));
  if (!picked) redirect("/clients?error=" + encodeURIComponent("Add a client first; each client sends its own outreach."));
  const entity = picked.id;
  const show = one(sp.show) ?? "QUEUED";
  const client = await entityClient(entity);
  const s = await loadSending(entity);
  const now = new Date();
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const [sentToday, queued, failed, bounces, opened7, messages] = await Promise.all([
    db.outreachMessage.count({ where: { clientId: client.id, source: "PORTAL", status: "SENT", sentAt: { gte: dayStart } } }),
    db.outreachMessage.count({ where: { clientId: client.id, status: "QUEUED" } }),
    db.outreachMessage.count({ where: { clientId: client.id, status: "FAILED" } }),
    recentBounces(entity, now),
    db.outreachMessage.count({ where: { clientId: client.id, status: "SENT", sentAt: { gte: new Date(now.getTime() - 7 * 86_400_000) }, openedAt: { not: null } } }),
    db.outreachMessage.findMany({
      where: { clientId: client.id, status: show as "QUEUED" | "SENT" | "FAILED" | "CANCELLED" },
      include: { vendor: { select: { id: true, name: true } } },
      orderBy: show === "QUEUED" ? [{ step: "desc" }, { createdAt: "asc" }] : [{ updatedAt: "desc" }],
      take: 200,
    }),
  ]);
  const mailbox = sendingMailbox(client);
  const returnTo = `/outreach?e=${entity}&show=${show}`;

  const state = isPaused(s)
    ? { tone: "bg-rose-50 text-rose-800 ring-rose-200", text: `Paused: ${s.pausedReason}` }
    : !s.enabled
      ? { tone: "bg-slate-50 text-slate-700 ring-slate-200", text: "Sending is off." }
      : !isSendingComplete(s)
        ? { tone: "bg-amber-50 text-amber-800 ring-amber-200", text: "Sending is on, but From name, From email or Postal address is missing." }
        : !isTestMode() && !mailbox
          ? { tone: "bg-amber-50 text-amber-800 ring-amber-200", text: "Sending is on, but this client has no connected mailbox. Add one on its Client page." }
          : { tone: "bg-emerald-50 text-emerald-800 ring-emerald-200", text: isTestMode() ? "Sending is on in test mode: emails are recorded but not delivered." : `Sending is on from ${mailbox!.address}.` };

  return (
    <div>
      <PageHeader
        title="Outreach"
        subtitle={`Emails sent by ${picked.name}`}
        actions={
          <form action={pauseAllSending}>
            <input type="hidden" name="returnTo" value={returnTo} />
            <SubmitButton className={btnDanger} pendingText="Pausing…">Emergency pause (all clients)</SubmitButton>
          </form>
        }
      />
      <Flash msg={one(sp.msg)} error={one(sp.error)} />
      <OutreachNav current="queue" entity={entity} />
      <p className={`mb-4 rounded-lg px-4 py-3 text-sm ring-1 ${state.tone}`}>
        {state.text} <Link href={`/outreach/sending?e=${entity}`} className="font-medium underline">Sending settings</Link>
      </p>
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Sent today" value={`${sentToday} / ${dailyCap(s, now)}`} />
        <Stat label="Waiting" value={queued} href={`/outreach?e=${entity}&show=QUEUED`} />
        <Stat label="Failed" value={failed} href={`/outreach?e=${entity}&show=FAILED`} tone={failed ? "text-rose-600" : undefined} />
        <Stat label="Bounced (7 days)" value={`${bounces.bounced} / ${bounces.sent}`} />
        <Stat label="Opened (7 days)" value={opened7} />
      </div>
      <Card
        title="Emails"
        actions={
          <div className="flex gap-1 text-xs">
            {["QUEUED", "SENT", "FAILED", "CANCELLED"].map((x) => (
              <Link key={x} href={`/outreach?e=${entity}&show=${x}`} className={`rounded px-2 py-1 ${x === show ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600"}`}>
                {x[0] + x.slice(1).toLowerCase()}
              </Link>
            ))}
          </div>
        }
      >
        {messages.length === 0 && <p className="text-sm text-slate-500">No emails here.</p>}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <tbody className="divide-y divide-slate-100">
              {messages.map((m) => (
                <tr key={m.id} className="align-top">
                  <td className="py-2 pr-3">
                    <Link href={`/vendors/${m.vendor.id}`} className="font-medium text-indigo-700 hover:underline">{m.vendor.name}</Link>
                    <div className="text-xs text-slate-500">{m.toEmail}</div>
                  </td>
                  <td className="py-2 pr-3">
                    <div className="font-medium">{m.subject}</div>
                    <div className="text-xs text-slate-500">
                      {m.step === 0 ? "First email" : `Follow-up ${m.step}`}
                      {m.source === "HISTORY" && " · from spreadsheet"}
                      {m.isTest && " · test"}
                      {m.failureReason && ` · ${m.failureReason}`}
                    </div>
                  </td>
                  <td className="py-2 pr-3 text-xs text-slate-500 whitespace-nowrap">
                    {m.sentAt ? `Sent ${fmtDateTime(m.sentAt)}` : m.scheduledFor ? `Not before ${fmtDateTime(m.scheduledFor)}` : "Next free slot"}
                    {m.openedAt && <div>Opened</div>}
                    {m.repliedAt && <div>Replied</div>}
                    {m.bouncedAt && <div className="text-rose-600">Bounced</div>}
                  </td>
                  <td className="py-2 text-right">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[m.status]}`}>{m.status.toLowerCase()}</span>
                    {m.status === "QUEUED" && (
                      <form action={cancelOutreachMessage} className="mt-1">
                        <input type="hidden" name="id" value={m.id} />
                        <input type="hidden" name="returnTo" value={returnTo} />
                        <SubmitButton className="inline-flex items-center text-xs text-rose-600 hover:underline disabled:opacity-50" pendingText="Cancelling…">Cancel</SubmitButton>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
