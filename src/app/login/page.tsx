import { login } from "@/app/actions";
import { BrandLogo, Footer } from "@/components/brand";
import { btnPrimary, input, one, type SearchParams } from "@/components/ui";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  // Until the first account exists (Team page), the shared team password signs in.
  const hasAccounts = (await db.user.count({ where: { isActive: true } })) > 0;
  return (
    <div className="az-signin flex min-h-screen flex-col items-center px-4">
      <div className="flex w-full flex-1 items-center justify-center py-12">
        <div className="az-signin-card w-full max-w-md sm:rounded-3xl">
          <div className="px-6 pb-10 pt-10 sm:px-12">
            <div className="mb-8 flex justify-center"><BrandLogo /></div>
            <h1 className="az-heading mb-6 text-center text-2xl font-bold text-navy-900">Sign in</h1>
            <form action={login} className="space-y-4">
              <input type="hidden" name="next" value={one(sp.next) ?? "/"} />
              {hasAccounts && (
                <label className="block">
                  <span className="mb-1.5 block text-sm font-semibold text-slate-700">Email address</span>
                  <input name="email" type="email" className={`${input} az-input py-2.5`} autoFocus required autoComplete="username" />
                </label>
              )}
              <label className="block">
                <span className="mb-1.5 block text-sm font-semibold text-slate-700">{hasAccounts ? "Password" : "Team password"}</span>
                <input name="password" type="password" className={`${input} az-input py-2.5`} autoFocus={!hasAccounts} required autoComplete="current-password" />
              </label>
              {one(sp.error) && <p className="text-sm text-rose-600">{one(sp.error)}</p>}
              <button className={`${btnPrimary} w-full py-2.5`}>Sign in</button>
            </form>
          </div>
        </div>
      </div>
      <div className="w-full max-w-5xl"><Footer dark /></div>
    </div>
  );
}
