import Link from "next/link";
import { writeDraft, writeFollowUp } from "@/app/actions";
import { findContactsForNew, scoreFitForUnscored, writeDraftsForReady } from "@/app/vendor-actions";
import { isAiConfigured } from "@/lib/ai/deepseek";
import { FitBadge } from "@/components/fit-badge";
import { OutreachStatusBadge } from "@/components/vendor-outreach";
import { countryLabel } from "@/lib/outreach/countries";
import { OUTREACH_STATUS_LABELS } from "@/lib/outreach/status";
import { ENRICHMENT_LABELS, TIER_LABELS, vendorFilters } from "@/lib/vendors/filters";
import { can, vendorScope } from "@/lib/access";
import { currentUser, isLead } from "@/lib/session";
import { db } from "@/lib/db";
import { STATUSES, STATUS_LABELS, VENDOR_LABELS, VENDOR_PLURAL, VENDOR_TYPES } from "@/lib/constants";
import { isFollowUpDue } from "@/lib/workflow";
import { Flash, PageHeader, StatusBadge, btnPrimary, btnSecondary, fmtDate, input, one, type SearchParams } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";

export const dynamic = "force-dynamic";
// "AI fit scores" waits for up to 25 AI answers.
export const maxDuration = 300;

const PAGE_SIZE = 50;

export default async function VendorsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const viewer = (await currentUser())!;
  const f = vendorFilters(sp);
  const scope = vendorScope(viewer);
  const where = { ...f.where, ...scope };
  const { type, q, status, clientId, categoryId, drafts: onlyDrafts } = f;
  const outreach = can.outreach(viewer);
  const pageNo = Math.max(1, Number(one(sp.page)) || 1);

  const [vendors, typeCounts, clients, categories] = await Promise.all([
    db.vendor.findMany({
      where,
      include: { client: true, category: true, huntedBy: { select: { name: true } }, _count: { select: { products: true } } },
      orderBy: { createdAt: "desc" },
      skip: (pageNo - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    db.vendor.groupBy({ by: ["type"], where: scope, _count: true }),
    db.client.findMany({ orderBy: { name: "asc" } }),
    db.category.findMany({ orderBy: { name: "asc" } }),
  ]);
  const [matching, notSearched, readyNoDrafts, countries] = await Promise.all([
    db.vendor.count({ where }),
    db.vendor.count({ where: { enrichmentStatus: "PENDING", enrichmentNote: null } }),
    db.vendor.count({ where: { tier: { not: null }, enrichmentStatus: "READY", outreachStatus: "NOT_CONTACTED", drafts: { none: {} } } }),
    db.vendor.groupBy({ by: ["country"], where: { country: { not: null } }, _count: true }),
  ]);
  const pages = Math.max(1, Math.ceil(matching / PAGE_SIZE));
  const lead = isLead(viewer);
  const drafts = await db.emailMessage.groupBy({
    by: ["vendorId", "kind"],
    where: { folder: "DRAFT", vendorId: { in: vendors.map((v) => v.id) } },
    _count: true,
  });
  const draftCount = (id: string, kind?: string) =>
    drafts.filter((d) => d.vendorId === id && (!kind || d.kind === kind)).reduce((n, d) => n + d._count, 0);
  const query = new URLSearchParams(
    Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" && !["msg", "error"].includes(k) ? [[k, v]] : [])),
  );
  query.set("type", type);
  const returnTo = `/vendors?${query}`;
  const exportQuery = new URLSearchParams(query);
  exportQuery.delete("page");
  const pageHref = (n: number) => {
    const qp = new URLSearchParams(query);
    qp.set("page", String(n));
    return `/vendors?${qp}`;
  };

  return (
    <div>
      <PageHeader
        title="Vendors"
        subtitle={`${matching.toLocaleString("en-US")} ${VENDOR_PLURAL[type].toLowerCase()}${f.active ? " match your filters" : ""}`}
        actions={
          <>
            {lead && notSearched > 0 && (
              <form action={findContactsForNew}>
                <input type="hidden" name="returnTo" value={returnTo} />
                <SubmitButton className={btnSecondary} pendingText="Starting…">Find contacts for {notSearched} new</SubmitButton>
              </form>
            )}
            {lead && readyNoDrafts > 0 && (
              <form action={writeDraftsForReady}>
                <input type="hidden" name="returnTo" value={returnTo} />
                <SubmitButton className={btnSecondary} pendingText="Starting…">Write AI drafts for {readyNoDrafts} ready</SubmitButton>
              </form>
            )}
            {lead && isAiConfigured() && (
              <form action={scoreFitForUnscored}>
                <input type="hidden" name="returnTo" value={returnTo} />
                <SubmitButton className={btnSecondary} pendingText="Scoring… up to 2 minutes">AI fit scores</SubmitButton>
              </form>
            )}
            {lead && (
              <>
                <Link href="/vendors/import" className={btnSecondary}>Import</Link>
                <a href={`/api/vendors/export?format=xlsx&${exportQuery}`} className={btnSecondary}>Export Excel</a>
                <a href={`/api/vendors/export?format=pdf&${exportQuery}`} className={btnSecondary}>Export PDF</a>
              </>
            )}
            {can.hunt(viewer) && <Link href={`/vendors/new?type=${type}`} className={btnPrimary}>Add {VENDOR_LABELS[type].toLowerCase()}</Link>}
          </>
        }
      />
      <Flash msg={one(sp.msg)} error={one(sp.error)} />

      <div className="mb-4 flex gap-1 border-b border-slate-200">
        {VENDOR_TYPES.map((t) => (
          <Link
            key={t}
            href={`/vendors?type=${t}`}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${
              t === type ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            {VENDOR_PLURAL[t]}
            <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 text-xs text-slate-600">
              {typeCounts.find((c) => c.type === t)?._count ?? 0}
            </span>
          </Link>
        ))}
      </div>

      <form className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
        <input type="hidden" name="type" value={type} />
        <input name="q" defaultValue={q} placeholder="Search name, email or ASIN" className={`${input} lg:col-span-2`} />
        <select name="status" defaultValue={status ?? ""} className={input}>
          <option value="">All statuses</option>
          {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
        </select>
        <select name="clientId" defaultValue={clientId ?? ""} className={input}>
          <option value="">All clients</option>
          <option value="none">Not linked to a client</option>
          {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select name="categoryId" defaultValue={categoryId ?? ""} className={input}>
          <option value="">All categories</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select name="tier" defaultValue={f.tier ?? ""} className={input}>
          <option value="">All tiers</option>
          {Object.entries(TIER_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          <option value="none">No tier</option>
        </select>
        <select name="outreach" defaultValue={f.outreach ?? ""} className={input}>
          <option value="">All outreach</option>
          {Object.entries(OUTREACH_STATUS_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select name="contacts" defaultValue={f.contacts ?? ""} className={input}>
          <option value="">All contact statuses</option>
          {Object.entries(ENRICHMENT_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select name="country" defaultValue={f.country ?? ""} className={input}>
          <option value="">All countries</option>
          {countries.sort((a, b) => b._count - a._count).map((c) => <option key={c.country} value={c.country!}>{countryLabel(c.country)} ({c._count})</option>)}
          <option value="none">No country</option>
        </select>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1 text-sm text-slate-600">
            <input type="checkbox" name="drafts" value="1" defaultChecked={onlyDrafts} /> Has drafts
          </label>
          <button className={btnSecondary}>Filter</button>
        </div>
      </form>

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
        <table className="w-full min-w-[1100px] text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-500">
            <tr>
              <th className="px-3 py-2">{VENDOR_LABELS[type]}</th>
              <th className="px-3 py-2">Category</th>
              <th className="px-3 py-2">Client</th>
              <th className="px-3 py-2">Hunted by</th>
              <th className="px-3 py-2">AI fit</th>
              <th className="px-3 py-2">Tier</th>
              <th className="px-3 py-2">Lead status</th>
              <th className="px-3 py-2">Outreach</th>
              <th className="px-3 py-2">Contacts</th>
              <th className="px-3 py-2">Products</th>
              <th className="px-3 py-2">Pending drafts</th>
              <th className="px-3 py-2">Created</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {vendors.map((v) => {
              const pending = draftCount(v.id);
              const due = isFollowUpDue(v, draftCount(v.id, "FOLLOW_UP"));
              return (
                <tr key={v.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2">
                    <Link href={`/vendors/${v.id}`} className="font-medium text-indigo-700 hover:underline">{v.name}</Link>
                    {v.emails[0] && <div className="text-xs text-slate-500">{v.emails[0]}</div>}
                  </td>
                  <td className="px-3 py-2">{v.category?.name ?? <span className="text-slate-400">None</span>}</td>
                  <td className="px-3 py-2">
                    {v.client ? <Link href={`/clients/${v.client.id}`} className="hover:underline">{v.client.name}</Link> : <span className="text-slate-400">Not linked</span>}
                  </td>
                  <td className="px-3 py-2">{v.huntedBy?.name ?? <span className="text-slate-400">-</span>}</td>
                  <td className="px-3 py-2"><FitBadge score={v.fitScore} title={v.fitReason} /></td>
                  <td className="px-3 py-2">{v.tier ? TIER_LABELS[v.tier] : <span className="text-slate-400">-</span>}</td>
                  <td className="px-3 py-2"><StatusBadge status={v.status} /></td>
                  <td className="px-3 py-2"><OutreachStatusBadge status={v.outreachStatus} /></td>
                  <td className={`px-3 py-2 text-xs ${v.enrichmentStatus === "READY" ? "text-emerald-700" : v.enrichmentStatus === "NEEDS_REVIEW" ? "text-amber-700" : "text-slate-500"}`}>{ENRICHMENT_LABELS[v.enrichmentStatus]}</td>
                  <td className="px-3 py-2">
                    <Link href={`/vendors/${v.id}?tab=products`} className={v._count.products ? "hover:underline" : "text-slate-400"}>{v._count.products}</Link>
                  </td>
                  <td className="px-3 py-2">
                    {pending ? (
                      <Link href={`/vendors/${v.id}?tab=emails`} className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">{pending} pending</Link>
                    ) : (
                      <span className="text-slate-400">0</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-slate-500">{fmtDate(v.createdAt)}</td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-1">
                      {outreach && due && (
                        <form action={writeFollowUp}>
                          <input type="hidden" name="vendorId" value={v.id} />
                          <input type="hidden" name="returnTo" value={returnTo} />
                          <SubmitButton className={btnPrimary} pendingText="Writing…">Write follow-up</SubmitButton>
                        </form>
                      )}
                      {outreach && <form action={writeDraft}>
                        <input type="hidden" name="vendorId" value={v.id} />
                        <input type="hidden" name="returnTo" value={returnTo} />
                        <SubmitButton className={btnSecondary} disabled={!v.clientId || !v.emails[0]} title={!v.clientId ? "Link a client first" : !v.emails[0] ? "Add an email first" : ""} pendingText="Writing…">
                          Write draft
                        </SubmitButton>
                      </form>}
                    </div>
                  </td>
                </tr>
              );
            })}
            {vendors.length === 0 && (
              <tr>
                <td colSpan={13} className="px-3 py-8 text-center text-slate-500">
                  No {VENDOR_PLURAL[type].toLowerCase()} here yet.{" "}
                  {can.hunt(viewer) && <Link href={`/vendors/new?type=${type}`} className="text-indigo-600 hover:underline">Add one</Link>}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="mt-4 flex items-center justify-between text-sm text-slate-600">
          <span>Page {pageNo} of {pages}</span>
          <div className="flex gap-2">
            {pageNo > 1 && <Link href={pageHref(pageNo - 1)} className={btnSecondary}>Previous</Link>}
            {pageNo < pages && <Link href={pageHref(pageNo + 1)} className={btnSecondary}>Next</Link>}
          </div>
        </div>
      )}
    </div>
  );
}
