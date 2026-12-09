import Link from "next/link";
import { approveDraft, discardDrafts, requestDrafts, saveDraftEdit } from "@/app/outreach-actions";
import { OutreachNav } from "@/components/outreach-tabs";
import { Card, Flash, PageHeader, btnDanger, btnPrimary, btnSecondary, input, one, type SearchParams } from "@/components/ui";
import { db } from "@/lib/db";
import { bestEmail } from "@/lib/outreach/contacts";
import { countryLabel } from "@/lib/outreach/countries";
import { ENTITIES, ENTITY_LABELS, ENTITY_SHORT, isEntity } from "@/lib/outreach/entities";
import { suppressedSet } from "@/lib/outreach/vendor";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Review one brand at a time: its three drafts side by side. Approving one
// discards the others and queues the email.
export default async function ReviewDraftsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const e = one(sp.e);
  const entity = isEntity(e) ? e : null;
  const skipped = (one(sp.skip) ?? "").split(",").filter(Boolean);
  const clientIds = entity ? (await db.client.findMany({ where: { entityKey: entity }, select: { id: true } })).map((c) => c.id) : undefined;
  const pendingWhere = { status: "PENDING" as const, ...(clientIds ? { clientId: { in: clientIds } } : {}) };
  const [waiting, vendor] = await Promise.all([
    db.vendor.count({ where: { drafts: { some: pendingWhere } } }),
    db.vendor.findFirst({
      where: { drafts: { some: pendingWhere }, id: { notIn: skipped } },
      include: { category: true, contacts: true, drafts: { where: { status: "PENDING" }, orderBy: { position: "asc" } } },
      orderBy: { updatedAt: "asc" },
    }),
  ]);
  const base = `/outreach/drafts?${entity ? `e=${entity}&` : ""}`;
  const returnTo = `${base}skip=${skipped.join(",")}`;
  const recipient = vendor
    ? bestEmail(vendor, vendor.contacts, await suppressedSet([...vendor.emails, ...vendor.contacts.map((c) => c.value)]))
    : null;

  return (
    <div>
      <PageHeader title="Review drafts" subtitle={`${waiting} brand${waiting === 1 ? "" : "s"} waiting for review`} />
      <Flash msg={one(sp.msg)} error={one(sp.error)} />
      <OutreachNav current="drafts" />
      <div className="mb-4 flex gap-1 text-xs">
        <Link href="/outreach/drafts" className={`rounded-full px-3 py-1 font-semibold ${!entity ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600"}`}>Both companies</Link>
        {ENTITIES.map((x) => (
          <Link key={x} href={`/outreach/drafts?e=${x}`} className={`rounded-full px-3 py-1 font-semibold ${x === entity ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600"}`}>{ENTITY_SHORT[x]}</Link>
        ))}
      </div>
      {!vendor ? (
        <Card>
          <p className="text-sm text-slate-500">
            No drafts to review{skipped.length ? " (some brands were skipped)" : ""}.{" "}
            {skipped.length > 0 && <Link href={base} className="text-indigo-600 underline">Start over</Link>}
          </p>
        </Card>
      ) : (
        <>
          <Card
            title={vendor.name}
            className="mb-4"
            actions={
              <div className="flex flex-wrap gap-2">
                <Link href={`/vendors/${vendor.id}`} className={btnSecondary}>Open brand</Link>
                <Link href={`${base}skip=${[...skipped, vendor.id].join(",")}`} className={btnSecondary}>Skip for now</Link>
                <form action={requestDrafts}>
                  <input type="hidden" name="vendorId" value={vendor.id} />
                  <input type="hidden" name="returnTo" value={returnTo} />
                  <button className={btnSecondary}>Write new drafts</button>
                </form>
                <form action={discardDrafts}>
                  <input type="hidden" name="vendorId" value={vendor.id} />
                  <input type="hidden" name="returnTo" value={returnTo} />
                  <button className={btnDanger}>Discard all</button>
                </form>
              </div>
            }
          >
            <dl className="grid gap-x-6 gap-y-2 text-sm md:grid-cols-4">
              <div><dt className="text-xs text-slate-500">Sent by</dt><dd>{vendor.tier ? ENTITY_LABELS[vendor.tier === "HOT" ? "akzamzam" : "sm_kareem"] : "Choose a tier"}</dd></div>
              <div><dt className="text-xs text-slate-500">Will be sent to</dt><dd className={recipient ? "" : "text-rose-600"}>{recipient ?? "No sendable email"}</dd></div>
              <div><dt className="text-xs text-slate-500">Category</dt><dd>{vendor.category?.name ?? "—"}</dd></div>
              <div><dt className="text-xs text-slate-500">Country</dt><dd>{countryLabel(vendor.country) || "—"}</dd></div>
            </dl>
            {vendor.personalNote && <p className="mt-3 text-sm"><span className="text-xs text-slate-500">Personal note: </span>{vendor.personalNote}</p>}
            {vendor.aboutText && (
              <details className="mt-2 text-sm"><summary className="cursor-pointer text-xs text-slate-500">About the brand</summary><p className="mt-1 whitespace-pre-wrap text-slate-600">{vendor.aboutText}</p></details>
            )}
          </Card>
          <div className="grid gap-4 xl:grid-cols-3">
            {vendor.drafts.map((d) => (
              <Card key={d.id} title={`Draft ${d.position}${d.angle ? ` · ${d.angle}` : ""}`}>
                <form className="space-y-2">
                  <input type="hidden" name="id" value={d.id} />
                  <input type="hidden" name="returnTo" value={returnTo} />
                  <input name="subject" defaultValue={d.subject} className={input} />
                  <textarea name="body" defaultValue={d.body} rows={16} className={`${input} font-[inherit] text-sm`} />
                  <div className="flex gap-2">
                    <button formAction={approveDraft} className={btnPrimary}>Approve this email</button>
                    <button formAction={saveDraftEdit} className={btnSecondary}>Save changes</button>
                  </div>
                  <p className="text-xs text-slate-400">{d.body.split(/\s+/).filter(Boolean).length} words{d.editedAt ? " · edited" : ""}</p>
                </form>
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
