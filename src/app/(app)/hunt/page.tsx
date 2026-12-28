import Link from "next/link";
import { addHuntIdeas, dismissHuntIdeas, runAiHunt } from "@/app/hunt-actions";
import { isAiConfigured } from "@/lib/ai/deepseek";
import { HUNT_MARKETPLACES, MARKETPLACE_LABELS, VENDOR_LABELS, VENDOR_TYPES } from "@/lib/constants";
import { db } from "@/lib/db";
import { COUNTRIES, countryLabel } from "@/lib/outreach/countries";
import { requirePageRole } from "@/lib/session";
import { Card, ExtLink, Field, Flash, PageHeader, btnPrimary, btnSecondary, fmtDate, input, one, type SearchParams } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";

export const dynamic = "force-dynamic";
// The AI thinks, then every suggested website is checked; this takes one to three minutes.
export const maxDuration = 300;

export default async function HuntPage({ searchParams }: { searchParams: SearchParams }) {
  const viewer = await requirePageRole("ADMIN", "MANAGER", "HUNTER");
  const sp = await searchParams;
  const [ideas, added] = await Promise.all([
    db.huntIdea.findMany({ where: { createdById: viewer.id, status: "NEW" }, orderBy: [{ createdAt: "desc" }, { websiteChecked: "desc" }], take: 200 }),
    db.huntIdea.findMany({
      where: { createdById: viewer.id, status: "ADDED" },
      include: { vendor: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" },
      take: 10,
    }),
  ]);
  const ready = isAiConfigured();

  return (
    <div>
      <PageHeader
        title="AI hunt"
        subtitle="Describe a niche and the AI suggests vendors. The app checks each website and leaves out vendors already in the CRM. Nothing becomes a vendor until you add it."
      />
      <Flash msg={one(sp.msg)} error={one(sp.error)} />

      <Card title="New search" className="mb-6">
        {!ready && <p className="mb-3 text-sm text-rose-600">The DeepSeek API key is not set, so the AI hunt is off.</p>}
        <form action={runAiHunt} className="grid gap-4 sm:grid-cols-2">
          <Field label="Niche or products" className="sm:col-span-2">
            <input name="niche" required maxLength={200} className={input} placeholder="e.g. organic baby skincare, cast iron cookware, dog dental chews" />
          </Field>
          <Field label="Vendor type">
            <select name="type" className={input} defaultValue="BRAND">
              {VENDOR_TYPES.map((t) => <option key={t} value={t}>{VENDOR_LABELS[t]}</option>)}
            </select>
          </Field>
          <Field label="Country">
            <select name="country" className={input} defaultValue="US">
              <option value="">Any</option>
              {Object.entries(COUNTRIES).map(([code, c]) => <option key={code} value={code}>{c.label}</option>)}
            </select>
          </Field>
          <Field label="How many ideas">
            <select name="count" className={input} defaultValue="15">
              {[5, 10, 15, 20, 25].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </Field>
          <div>
            <div className="mb-1 text-sm font-medium text-slate-700">We&apos;d sell them on</div>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {HUNT_MARKETPLACES.map((m) => (
                <label key={m} className="flex items-center gap-1.5 text-sm text-slate-700">
                  <input type="checkbox" name="marketplaces" value={m} defaultChecked={m === "AMAZON"} />
                  {MARKETPLACE_LABELS[m]}
                </label>
              ))}
            </div>
          </div>
          <Field label="Extra instructions (optional)" className="sm:col-span-2">
            <textarea name="notes" rows={2} maxLength={500} className={input} placeholder="e.g. brands with fewer than 50 products, family-owned, has a wholesale page" />
          </Field>
          <div className="sm:col-span-2">
            <SubmitButton className={btnPrimary} disabled={!ready} pendingText="Hunting… this takes 1 to 3 minutes">Hunt with AI</SubmitButton>
            <p className="mt-2 text-xs text-slate-500">
              The AI answers from what it already knows, not a live web search, so a suggestion can be out of date. A green tick means the website loaded and names the vendor.
            </p>
          </div>
        </form>
      </Card>

      <Card title={`Ideas to review (${ideas.length})`} className="mb-6">
        {ideas.length === 0 ? (
          <p className="text-sm text-slate-500">No ideas waiting. Run a search above.</p>
        ) : (
          <form>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-2" />
                    <th className="px-3 py-2 font-medium">Vendor</th>
                    <th className="px-3 py-2 font-medium">Website</th>
                    <th className="px-3 py-2 font-medium">Why it fits</th>
                    <th className="px-3 py-2 font-medium">Search</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ideas.map((i) => (
                    <tr key={i.id}>
                      <td className="px-3 py-2 align-top">
                        <input type="checkbox" name="ids" value={i.id} defaultChecked={i.websiteChecked} aria-label={`Select ${i.name}`} />
                      </td>
                      <td className="px-3 py-2 align-top">
                        <div className="font-medium text-slate-900">{i.name}</div>
                        <div className="text-xs text-slate-500">{VENDOR_LABELS[i.type]}{i.country ? ` · ${countryLabel(i.country)}` : ""}</div>
                      </td>
                      <td className="px-3 py-2 align-top">
                        {i.website ? <ExtLink href={i.website} /> : <span className="text-slate-400">None found</span>}
                        <div className={`text-xs ${i.websiteChecked ? "text-emerald-600" : "text-amber-600"}`}>
                          {i.websiteChecked ? "✓ Website checked" : "Not confirmed, check by hand"}
                        </div>
                      </td>
                      <td className="px-3 py-2 align-top text-slate-600">{i.reason}</td>
                      <td className="px-3 py-2 align-top text-xs text-slate-500">{i.search}<div>{fmtDate(i.createdAt)}</div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <SubmitButton formAction={addHuntIdeas} className={btnPrimary} pendingText="Adding…">Add ticked to my vendors</SubmitButton>
              <SubmitButton formAction={dismissHuntIdeas} className={btnSecondary} pendingText="Dismissing…">Dismiss ticked</SubmitButton>
            </div>
          </form>
        )}
      </Card>

      {added.length > 0 && (
        <Card title="Recently added">
          <ul className="space-y-1 text-sm">
            {added.map((i) => (
              <li key={i.id}>
                {i.vendor ? <Link className="text-navy-700 hover:underline" href={`/vendors/${i.vendor.id}`}>{i.vendor.name}</Link> : i.name}
                <span className="text-slate-400"> · {i.search}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
