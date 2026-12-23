import { createUser, resetPassword, updateUser } from "@/app/user-actions";
import { Card, Field, Flash, PageHeader, btnPrimary, btnSecondary, fmtDate, input, one, type SearchParams } from "@/components/ui";
import { db } from "@/lib/db";
import { ROLE_LABELS, requirePageRole } from "@/lib/session";

export const dynamic = "force-dynamic";

const ROLE_HELP = {
  ADMIN: "Everything, including the team and sending settings.",
  MANAGER: "Everything except the team and sending settings.",
  HUNTER: "Step 1. Adds vendors (name, type, marketplaces, referral) and sees only their own. Once a vendor is approved, gets its portal logins and documents and works on its products.",
  RESEARCHER: "Step 2. Fills in contacts, website, social links and marketplace profiles, which moves a vendor from UnTouched to In-Progress. Can see clients.",
  AGENT: "Step 3. Connects client mailboxes, emails and calls vendors, writes call notes, and approves vendors with their portal links, logins and documents.",
};

export default async function UsersPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePageRole("ADMIN");
  const sp = await searchParams;
  const users = await db.user.findMany({ orderBy: [{ isActive: "desc" }, { name: "asc" }] });
  return (
    <div className="max-w-4xl">
      <PageHeader title="Team" subtitle={users.length ? `${users.length} accounts` : "No accounts yet: everyone signs in with the shared team password"} />
      <Flash msg={one(sp.msg)} error={one(sp.error)} />
      <Card title="Add a person" className="mb-6">
        <form action={createUser} className="grid gap-3 md:grid-cols-5">
          <Field label="Name"><input name="name" className={input} required /></Field>
          <Field label="Email"><input name="email" type="email" className={input} required /></Field>
          <Field label="Role">
            <select name="role" className={input} defaultValue="HUNTER">
              {Object.entries(ROLE_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </Field>
          <Field label="Password (8+ characters)"><input name="password" type="password" minLength={8} className={input} required autoComplete="new-password" /></Field>
          <div className="flex items-end"><button className={btnPrimary}>Add</button></div>
        </form>
        <ul className="mt-3 space-y-0.5 text-xs text-slate-500">
          {Object.entries(ROLE_HELP).map(([k, h]) => <li key={k}><b>{ROLE_LABELS[k as keyof typeof ROLE_LABELS]}:</b> {h}</li>)}
          {users.length === 0 && <li className="text-amber-700">The first person added becomes an admin, and the team password stops working.</li>}
        </ul>
      </Card>
      <Card title="Accounts">
        <ul className="divide-y divide-slate-100">
          {users.map((u) => (
            <li key={u.id} className="flex flex-wrap items-end gap-3 py-3">
              <form action={updateUser} className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="id" value={u.id} />
                <Field label={u.email}><input name="name" defaultValue={u.name} className={`${input} w-44`} /></Field>
                <Field label="Role">
                  <select name="role" defaultValue={u.role} className={input}>
                    {Object.entries(ROLE_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>
                </Field>
                <Field label="Status">
                  <select name="isActive" defaultValue={u.isActive ? "1" : "0"} className={input}>
                    <option value="1">Active</option><option value="0">Deactivated</option>
                  </select>
                </Field>
                <button className={btnSecondary}>Save</button>
              </form>
              <form action={resetPassword} className="flex items-end gap-2">
                <input type="hidden" name="id" value={u.id} />
                <Field label="New password"><input name="password" type="password" minLength={8} className={`${input} w-40`} required autoComplete="new-password" /></Field>
                <button className={btnSecondary}>Set</button>
              </form>
              <span className="ml-auto text-xs text-slate-400">Added {fmtDate(u.createdAt)}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
