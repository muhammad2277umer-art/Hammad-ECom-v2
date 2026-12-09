import Link from "next/link";
import { addSuppression, removeSuppression } from "@/app/outreach-actions";
import { OutreachNav } from "@/components/outreach-tabs";
import { Card, Flash, PageHeader, btnDanger, btnPrimary, fmtDate, input, one, type SearchParams } from "@/components/ui";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

const REASONS = { UNSUBSCRIBED: "Unsubscribed", BOUNCED: "Bounced", DO_NOT_CONTACT: "Do not contact" } as const;

export default async function DoNotContactPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const q = one(sp.q)?.toLowerCase();
  const rows = await db.suppression.findMany({
    where: q ? { email: { contains: q } } : undefined,
    include: { vendor: { select: { id: true, name: true } } },
    orderBy: { createdAt: "desc" },
    take: 500,
  });
  return (
    <div className="max-w-4xl">
      <PageHeader title="Do not contact" subtitle="No email is ever sent to these addresses." />
      <Flash msg={one(sp.msg)} error={one(sp.error)} />
      <OutreachNav current="dnc" />
      <Card className="mb-4">
        <form action={addSuppression} className="flex flex-wrap gap-2">
          <input name="email" type="email" placeholder="email@brand.com" className={`${input} max-w-xs`} required />
          <input name="note" placeholder="Note (optional)" className={`${input} max-w-xs`} />
          <button className={btnPrimary}>Add</button>
        </form>
        <form className="mt-3"><input name="q" defaultValue={q} placeholder="Search" className={`${input} max-w-xs`} /></form>
      </Card>
      <Card>
        {rows.length === 0 && <p className="text-sm text-slate-500">Nobody on the list.</p>}
        <ul className="divide-y divide-slate-100 text-sm">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 py-2">
              <span className="font-medium">{r.email}</span>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs">{REASONS[r.reason]}</span>
              {r.vendor && <Link href={`/vendors/${r.vendor.id}`} className="text-xs text-indigo-600 hover:underline">{r.vendor.name}</Link>}
              {r.note && <span className="text-xs text-slate-500">{r.note}</span>}
              <span className="ml-auto text-xs text-slate-400">{fmtDate(r.createdAt)}</span>
              <form action={removeSuppression}>
                <input type="hidden" name="id" value={r.id} />
                <button className={`${btnDanger} !py-1 text-xs`}>Remove</button>
              </form>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
