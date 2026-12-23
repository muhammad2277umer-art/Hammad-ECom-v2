import Link from "next/link";
import { undoTestOutreach } from "@/app/outreach-actions";
import { OutreachNav } from "@/components/outreach-tabs";
import { Card, Flash, PageHeader, btnDanger, btnSecondary, fmtDateTime, one, type SearchParams } from "@/components/ui";
import { goLiveReport } from "@/lib/outreach/go-live";
import { OUTREACH_STATUS_LABELS } from "@/lib/outreach/status";
import { requirePageRole } from "@/lib/session";
import { SubmitButton } from "@/components/submit-button";

export const dynamic = "force-dynamic";

function Check({ ok, warn, children }: { ok: boolean; warn?: boolean; children: React.ReactNode }) {
  return (
    <li className="flex gap-2 text-sm">
      <span className={ok ? "text-emerald-600" : warn ? "text-amber-600" : "text-rose-600"}>{ok ? "✓" : warn ? "!" : "✗"}</span>
      <span>{children}</span>
    </li>
  );
}

// Everything to check before real emails go out, and a way to undo test sends.
export default async function GoLivePage({ searchParams }: { searchParams: SearchParams }) {
  await requirePageRole("ADMIN");
  const sp = await searchParams;
  const r = await goLiveReport();
  const now = Date.now();
  const cronOk = !!r.lastRun && now - r.lastRun.getTime() < 5 * 60_000;
  const sending = r.clients.filter((c) => c.enabled);
  const resettable = r.testOnly.filter((v) => v.resettable);

  return (
    <div className="max-w-4xl">
      <PageHeader title="Go live" subtitle="Checks before outreach emails are delivered for real" />
      <Flash msg={one(sp.msg)} error={one(sp.error)} />
      <OutreachNav current="golive" />

      <Card title="Status" className="mb-6">
        <ul className="space-y-2">
          <Check ok={!r.testMode} warn>
            {r.testMode
              ? "Test mode is on for all clients: emails are recorded but not delivered. Real sending starts when OUTREACH_MAILER is set to gmail in Vercel and the app is redeployed."
              : "Real sending is on: emails are delivered."}
          </Check>
          <Check ok={cronOk}>
            {r.lastRun
              ? `The every-minute sending run last ran ${fmtDateTime(r.lastRun)}.${cronOk ? "" : " That is more than 5 minutes ago, so nothing is sending, reading replies or searching contacts right now."}`
              : "The every-minute sending run has not run since this check was added. Nothing sends until a scheduler calls it."}
          </Check>
          <Check ok={r.testOnly.length === 0} warn>
            {r.testOnly.length === 0
              ? "No brands were marked Contacted by a test email."
              : `${r.testOnly.length} brand${r.testOnly.length === 1 ? " was" : "s were"} only emailed in test mode. Reset them below before going live, or their real first email is skipped and their test follow-ups go out for real.`}
          </Check>
        </ul>
      </Card>

      <Card title="What each client would send" className="mb-6">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-slate-500">
              <tr>
                <th className="py-1 pr-3">Client</th>
                <th className="py-1 pr-3">Sending</th>
                <th className="py-1 pr-3">Sends from</th>
                <th className="py-1 pr-3">First emails waiting</th>
                <th className="py-1 pr-3">Follow-ups waiting</th>
                <th className="py-1">Due now</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {r.clients.map((c) => (
                <tr key={c.id}>
                  <td className="py-2 pr-3"><Link href={`/outreach?e=${c.id}`} className="font-medium text-indigo-700 hover:underline">{c.name}</Link></td>
                  <td className="py-2 pr-3">{c.paused ? <span className="text-rose-600">Paused</span> : c.enabled ? (c.complete ? "On" : <span className="text-amber-600">On, settings incomplete</span>) : <span className="text-slate-500">Off</span>}</td>
                  <td className="py-2 pr-3">{c.mailbox ?? <span className={c.enabled ? "text-rose-600" : "text-slate-500"}>No mailbox connected</span>}</td>
                  <td className="py-2 pr-3">{c.queuedFirst}</td>
                  <td className="py-2 pr-3">{c.queuedFollowUps}</td>
                  <td className="py-2">{c.dueNow}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-slate-500">
          Once live, only clients with sending on and a connected mailbox send, one email at a time within their daily limit and the recipient&apos;s office hours.
          {sending.length === 0 && " No client has sending on yet."}
        </p>
      </Card>

      <Card title="Brands emailed only in test mode">
        {r.testOnly.length === 0 ? (
          <p className="text-sm text-slate-500">None.</p>
        ) : (
          <>
            <div className="mb-4 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-slate-500">
                  <tr>
                    <th className="py-1 pr-3">Brand</th>
                    <th className="py-1 pr-3">Client</th>
                    <th className="py-1 pr-3">Status</th>
                    <th className="py-1 pr-3">Test emails</th>
                    <th className="py-1">Follow-ups waiting</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {r.testOnly.map((v) => (
                    <tr key={v.id}>
                      <td className="py-2 pr-3"><Link href={`/vendors/${v.id}`} className="font-medium text-indigo-700 hover:underline">{v.name}</Link></td>
                      <td className="py-2 pr-3">{v.client}</td>
                      <td className="py-2 pr-3">{OUTREACH_STATUS_LABELS[v.outreachStatus]}{!v.resettable && <span className="text-xs text-slate-500"> (kept: a real reply or opt-out)</span>}</td>
                      <td className="py-2 pr-3">{v.testSent}</td>
                      <td className="py-2">{v.queuedFollowUps}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {resettable.length > 0 && (
              <div className="flex flex-wrap gap-2">
                <form action={undoTestOutreach}>
                  <input type="hidden" name="requeue" value="1" />
                  <SubmitButton className={btnSecondary} pendingText="Resetting…">Reset {resettable.length} and put first emails back in the queue</SubmitButton>
                </form>
                <form action={undoTestOutreach}>
                  <input type="hidden" name="requeue" value="0" />
                  <SubmitButton className={btnDanger} pendingText="Resetting…">Reset {resettable.length} and cancel their emails</SubmitButton>
                </form>
              </div>
            )}
            <p className="mt-3 text-xs text-slate-500">
              Resetting sets each brand back to Not contacted, cancels its test follow-ups and keeps the test emails in history as cancelled.
              Brands that replied or opted out are left as they are.
            </p>
          </>
        )}
      </Card>
    </div>
  );
}
