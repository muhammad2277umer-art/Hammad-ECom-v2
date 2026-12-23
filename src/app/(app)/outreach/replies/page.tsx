import Link from "next/link";
import { markReplyHandled } from "@/app/outreach-actions";
import { OutreachNav } from "@/components/outreach-tabs";
import { Card, Flash, PageHeader, fmtDateTime, one, type SearchParams } from "@/components/ui";
import { REPLY_INTENT_LABELS } from "@/lib/ai/reply-classifier";
import { db } from "@/lib/db";
import { SubmitButton } from "@/components/submit-button";

export const dynamic = "force-dynamic";

const KIND = { REPLY: "Reply", BOUNCE: "Bounce", AUTO_REPLY: "Auto-reply" } as const;
const INTENT_STYLE: Record<string, string> = {
  POSITIVE: "bg-emerald-100 text-emerald-700",
  QUESTION: "bg-indigo-100 text-indigo-700",
  REFERRAL: "bg-amber-100 text-amber-800",
  NOT_INTERESTED: "bg-rose-100 text-rose-700",
  UNSUBSCRIBE: "bg-rose-100 text-rose-700",
  OUT_OF_OFFICE: "bg-slate-100 text-slate-600",
};

export default async function RepliesPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const show = one(sp.show) ?? "open";
  const where =
    show === "open" ? { kind: "REPLY" as const, handledAt: null } : show === "bounces" ? { kind: "BOUNCE" as const } : show === "auto" ? { kind: "AUTO_REPLY" as const } : {};
  const replies = await db.outreachReply.findMany({
    where,
    include: { vendor: { select: { id: true, name: true } }, handledBy: { select: { name: true } } },
    orderBy: { receivedAt: "desc" },
    take: 200,
  });
  const returnTo = `/outreach/replies?show=${show}`;
  return (
    <div>
      <PageHeader title="Replies" subtitle="Replies, bounces and away messages read from each client's mailbox." />
      <Flash msg={one(sp.msg)} error={one(sp.error)} />
      <OutreachNav current="replies" />
      <div className="mb-3 flex gap-1 text-xs">
        {[["open", "To answer"], ["all", "All"], ["bounces", "Bounces"], ["auto", "Away messages"]].map(([k, l]) => (
          <Link key={k} href={`/outreach/replies?show=${k}`} className={`rounded px-2 py-1 ${k === show ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600"}`}>{l}</Link>
        ))}
      </div>
      <Card>
        {replies.length === 0 && <p className="text-sm text-slate-500">Nothing here.</p>}
        <ul className="divide-y divide-slate-100">
          {replies.map((r) => (
            <li key={r.id} className="py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                {r.vendor ? <Link href={`/vendors/${r.vendor.id}`} className="font-medium text-indigo-700 hover:underline">{r.vendor.name}</Link> : <span className="font-medium">Unknown brand</span>}
                <span className="text-xs text-slate-500">{r.fromName ? `${r.fromName} <${r.fromEmail}>` : r.fromEmail}</span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs">{KIND[r.kind]}</span>
                {r.intent && <span className={`rounded-full px-2 py-0.5 text-xs ${INTENT_STYLE[r.intent]}`}>{REPLY_INTENT_LABELS[r.intent]}</span>}
                <span className="ml-auto text-xs text-slate-400">{fmtDateTime(r.receivedAt)}</span>
              </div>
              {r.summary && <p className="mt-1 text-slate-700">{r.summary}</p>}
              <details className="mt-1">
                <summary className="cursor-pointer text-xs text-slate-500">{r.subject ?? "(no subject)"}</summary>
                <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-3 text-xs text-slate-700">{r.body}</pre>
              </details>
              {r.kind === "REPLY" && (
                <div className="mt-1 text-xs">
                  {r.handledAt ? (
                    <span className="text-slate-500">Handled {fmtDateTime(r.handledAt)}{r.handledBy ? ` by ${r.handledBy.name}` : ""}</span>
                  ) : (
                    <form action={markReplyHandled}>
                      <input type="hidden" name="id" value={r.id} />
                      <input type="hidden" name="returnTo" value={returnTo} />
                      <SubmitButton className="inline-flex items-center text-indigo-600 hover:underline disabled:opacity-50" pendingText="Saving…">Mark as answered</SubmitButton>
                    </form>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
