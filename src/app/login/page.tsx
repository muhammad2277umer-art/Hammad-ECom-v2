import { login } from "@/app/actions";
import { btnPrimary, input, one, type SearchParams } from "@/components/ui";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  // Until the first account exists (Users page), the shared team password signs in.
  const hasAccounts = (await db.user.count({ where: { isActive: true } })) > 0;
  return (
    <div className="mx-auto mt-24 max-w-sm rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
      <h1 className="mb-4 text-lg font-semibold">Sign in</h1>
      <form action={login} className="space-y-3">
        <input type="hidden" name="next" value={one(sp.next) ?? "/"} />
        {hasAccounts && <input name="email" type="email" placeholder="Email" className={input} autoFocus required autoComplete="username" />}
        <input name="password" type="password" placeholder={hasAccounts ? "Password" : "Team password"} className={input} autoFocus={!hasAccounts} required autoComplete="current-password" />
        {one(sp.error) && <p className="text-sm text-rose-600">{one(sp.error)}</p>}
        <button className={`${btnPrimary} w-full`}>Sign in</button>
      </form>
    </div>
  );
}
