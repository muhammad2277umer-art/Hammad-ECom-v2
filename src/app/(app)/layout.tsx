import { redirect } from "next/navigation";
import { logout } from "@/app/actions";
import { Nav } from "@/components/nav";
import { authEnabled } from "@/lib/auth";
import { ROLE_LABELS, currentUser } from "@/lib/session";

export default async function AppLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const viewer = await currentUser();
  // A removed or deactivated account, or the team password once accounts exist.
  if (!viewer) redirect("/login");
  const signOut = (cls: string) => authEnabled() && (
    <form action={logout} className={cls}>
      <button className="px-3 text-xs text-slate-500 hover:text-slate-800">Sign out</button>
    </form>
  );
  return (
    <div className="md:flex">
      <aside className="border-b border-slate-200 bg-white p-4 md:sticky md:top-0 md:h-screen md:w-56 md:shrink-0 md:border-b-0 md:border-r">
        <div className="mb-4 flex items-center justify-between md:block">
          <div className="text-base font-semibold text-indigo-700">Brand Hunting CRM</div>
          {signOut("md:hidden")}
        </div>
        <Nav role={viewer.role} />
        {authEnabled() && <a href="/users/me" className="mt-6 hidden px-3 text-xs text-slate-400 hover:text-slate-700 md:block">{viewer.name} · {ROLE_LABELS[viewer.role]}</a>}
        {signOut("mt-1 hidden md:block")}
      </aside>
      <main className="min-w-0 flex-1 p-4 md:p-8">{children}</main>
    </div>
  );
}
