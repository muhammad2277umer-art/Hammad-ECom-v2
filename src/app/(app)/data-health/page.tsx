import Link from "next/link";
import {
  dhAddAbout, dhChangeWebsite, dhDelete, dhDoNotContact, dhMerge, dhRemoveContact, dhRemoveShared, dhRemoveWebsite,
  dhSearchAgain, dhUseWebsiteCountry, looksFine,
} from "@/app/data-health-actions";
import { Card, Flash, PageHeader, btnSecondary, input, one, type SearchParams } from "@/components/ui";
import { checks, type Check, type Item } from "@/lib/data-health";
import { db } from "@/lib/db";
import { countryLabel } from "@/lib/outreach/countries";
import { requirePageRole } from "@/lib/session";

export const dynamic = "force-dynamic";

const small = "rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50";
const smallDanger = "rounded border border-rose-200 bg-white px-2 py-1 text-xs text-rose-600 hover:bg-rose-50";

function Hidden({ it, extra = {} }: { it: Item; extra?: Record<string, string | undefined> }) {
  return (
    <>
      <input type="hidden" name="item" value={it.key} />
      <input type="hidden" name="vendorId" value={it.vendorId} />
      {Object.entries(extra).map(([k, v]) => v && <input key={k} type="hidden" name={k} value={v} />)}
    </>
  );
}

const LOOKS_FINE: Partial<Record<Check["key"], string>> = { duplicates: "Not a duplicate", country: "Keep current", junk_contacts: "Keep" };

async function Actions({ check, it, names }: { check: Check["key"]; it: Item; names: Map<string, string> }) {
  const websiteForms = (
    <>
      <details className="inline-block">
        <summary className={`${small} cursor-pointer list-none`}>Change website</summary>
        <form action={dhChangeWebsite} className="mt-2 flex flex-wrap items-center gap-2">
          <Hidden it={it} />
          <input name="website" placeholder="brand.com" className={`${input} w-56`} required />
          <label className="flex items-center gap-1 text-xs text-slate-600"><input type="checkbox" name="removeOld" value="1" defaultChecked /> Remove contacts found on the old site</label>
          <button className={small}>Save and search</button>
        </form>
      </details>
      <details className="inline-block">
        <summary className={`${smallDanger} cursor-pointer list-none`}>Remove website</summary>
        <form action={dhRemoveWebsite} className="mt-2 flex flex-wrap items-center gap-2">
          <Hidden it={it} />
          <label className="flex items-center gap-1 text-xs text-slate-600"><input type="checkbox" name="removeOld" value="1" defaultChecked /> Remove contacts found on it</label>
          <button className={smallDanger}>Remove</button>
        </form>
      </details>
    </>
  );
  return (
    <div className="flex flex-wrap items-start gap-2">
      {check === "generic_name" && (
        <>
          <form action={dhDoNotContact}><Hidden it={it} /><button className={smallDanger}>Do not contact</button></form>
          <form action={dhDelete}><Hidden it={it} /><button className={smallDanger}>Delete</button></form>
        </>
      )}
      {check === "duplicates" && it.otherId && (
        <details className="inline-block">
          <summary className={`${small} cursor-pointer list-none`}>Merge</summary>
          <form action={dhMerge} className="mt-2 space-y-1 rounded border border-slate-200 bg-slate-50 p-2 text-xs">
            <Hidden it={it} extra={{ otherId: it.otherId }} />
            <p className="text-slate-600">Keep which one? Contacts, drafts, emails, products and notes move to it; the other is deleted. This cannot be undone.</p>
            {[it.vendorId, it.otherId].map((id, i) => (
              <label key={id} className="flex items-center gap-1"><input type="radio" name="keep" value={id} defaultChecked={i === 0} required /> {names.get(id)}</label>
            ))}
            <button className={small}>Merge</button>
          </form>
        </details>
      )}
      {check === "country" && it.country && (
        <form action={dhUseWebsiteCountry}><Hidden it={it} /><button className={small}>Use {countryLabel(it.country)}</button></form>
      )}
      {(check === "website" || check === "platform") && websiteForms}
      {check === "junk_contacts" && (
        <form action={dhRemoveContact}><Hidden it={it} extra={{ contactId: it.contactId }} /><button className={smallDanger}>Remove</button></form>
      )}
      {check === "shared_email" && it.contactIds && (
        <details className="inline-block">
          <summary className={`${smallDanger} cursor-pointer list-none`}>Remove from a vendor</summary>
          <form action={dhRemoveShared} className="mt-2 space-y-1 rounded border border-slate-200 bg-slate-50 p-2 text-xs">
            <Hidden it={it} />
            <p className="text-slate-600">Remove it from:</p>
            {(await db.vendorContact.findMany({ where: { id: { in: it.contactIds } }, include: { vendor: { select: { name: true } } } })).map((c) => (
              <label key={c.id} className="flex items-center gap-1"><input type="checkbox" name="contactIds" value={c.id} /> {c.vendor.name}</label>
            ))}
            <button className={smallDanger}>Remove</button>
          </form>
        </details>
      )}
      {check === "no_about" && (
        <>
          <details className="inline-block">
            <summary className={`${small} cursor-pointer list-none`}>Add about text</summary>
            <form action={dhAddAbout} className="mt-2 flex flex-col gap-2">
              <Hidden it={it} />
              <textarea name="aboutText" rows={3} placeholder="Vegan skincare made in France, sold in 30 countries." className={`${input} w-96`} required />
              <button className={small}>Save</button>
            </form>
          </details>
          <form action={dhSearchAgain}><Hidden it={it} /><button className={small}>Search again</button></form>
        </>
      )}
      <form action={looksFine}><Hidden it={it} /><button className={small}>{LOOKS_FINE[check] ?? "Looks fine"}</button></form>
    </div>
  );
}

export default async function DataHealthPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePageRole("ADMIN", "MANAGER");
  const sp = await searchParams;
  const all = await checks();
  const open = all.reduce((n, c) => n + c.items.length, 0);
  const ids = new Set(all.flatMap((c) => c.items.flatMap((i) => [i.vendorId, i.otherId].filter((x): x is string => !!x))));
  const names = new Map((await db.vendor.findMany({ where: { id: { in: [...ids] } }, select: { id: true, name: true } })).map((v) => [v.id, v.name]));

  return (
    <div>
      <PageHeader title="Data health" subtitle={open ? `${open} item${open === 1 ? "" : "s"} for a person to check` : "Nothing to check right now"} actions={<Link href="/vendors" className={btnSecondary}>Vendors</Link>} />
      <Flash msg={one(sp.msg)} error={one(sp.error)} />
      <div className="space-y-6">
        {all.filter((c) => c.items.length > 0).map((c) => (
          <Card key={c.key} title={<>{c.title} <span className="ml-1 rounded-full bg-amber-100 px-2 text-xs text-amber-800">{c.items.length}</span></>}>
            <p className="mb-3 text-sm text-slate-500">{c.description}</p>
            <ul className="divide-y divide-slate-100">
              {c.items.slice(0, 100).map((it) => (
                <li key={it.key} className="flex flex-wrap items-start justify-between gap-3 py-2 text-sm">
                  <div>
                    <Link href={`/vendors/${it.vendorId}?tab=outreach`} className="font-medium text-indigo-700 hover:underline">{it.vendor}</Link>
                    <div className="text-xs text-slate-500">{it.detail}</div>
                  </div>
                  <Actions check={c.key} it={it} names={names} />
                </li>
              ))}
            </ul>
            {c.items.length > 100 && <p className="mt-2 text-xs text-slate-500">Showing the first 100 of {c.items.length}.</p>}
          </Card>
        ))}
      </div>
      {open === 0 && <p className="text-sm text-slate-500">All checks pass.</p>}
    </div>
  );
}
