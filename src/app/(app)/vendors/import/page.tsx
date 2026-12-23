import Link from "next/link";
import { importVendors } from "@/app/vendor-actions";
import { Card, Field, Flash, PageHeader, btnPrimary, btnSecondary, input, one, type SearchParams } from "@/components/ui";
import { COUNTRIES } from "@/lib/outreach/countries";
import { COLUMNS } from "@/lib/vendors/importer";
import { requirePageRole } from "@/lib/session";

export const dynamic = "force-dynamic";
// A sheet of a few thousand brands takes a minute or two.
export const maxDuration = 300;

export default async function ImportVendorsPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePageRole("ADMIN", "MANAGER");
  const sp = await searchParams;
  return (
    <div className="max-w-3xl">
      <PageHeader title="Import vendors" subtitle="Upload the brand sheet as it is: Excel (.xlsx) or CSV." actions={<Link href="/vendors" className={btnSecondary}>Back to vendors</Link>} />
      <Flash msg={one(sp.msg)} error={one(sp.error)} />
      <Card>
        <form action={importVendors} className="space-y-4">
          <input type="hidden" name="returnTo" value="/vendors/import" />
          <Field label="Sheet (.xlsx or .csv, up to 4 MB)">
            <input type="file" name="file" accept=".xlsx,.csv" required className={input} />
          </Field>
          <Field label="Country for rows that have none">
            <select name="defaultCountry" defaultValue="US" className={input}>
              <option value="">Leave empty</option>
              {Object.entries(COUNTRIES).map(([code, c]) => <option key={code} value={code}>{c.label}</option>)}
            </select>
          </Field>
          <button className={btnPrimary}>Import</button>
        </form>
      </Card>
      <Card title="How rows are read" className="mt-6">
        <ul className="list-disc space-y-1 pl-5 text-sm text-slate-600">
          <li>Rows that match a saved vendor by name are merged: empty fields are filled, saved values are never overwritten. A different brand on the same website gets its own record.</li>
          <li>The Type column decides the tab: brand and manufacturer go to Brands; wholesaler, distributor, supplier and vendor to Wholesalers; reseller to Retailers.</li>
          <li>Tier Hot gets long, polished emails; Mid or Low get short ones. The brand is emailed by the client it is assigned to; no email goes out until it has one.</li>
          <li>Brands with a send date are never emailed again as new. &quot;YES&quot; in Response marks them interested; &quot;DONE&quot; in the website column marks them done.</li>
          <li>Social links are picked up from any column. New vendors can then be searched with &quot;Find contacts&quot; on the Vendors page.</li>
        </ul>
        <p className="mt-3 text-xs text-slate-500">Columns are found by their header. Accepted headers:</p>
        <table className="mt-2 w-full text-xs">
          <tbody className="divide-y divide-slate-100">
            {Object.values(COLUMNS).map((c) => (
              <tr key={c.label}><td className="py-1 pr-3 font-medium text-slate-700">{c.label}</td><td className="py-1 text-slate-500">{c.guess.join(", ")}</td></tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
