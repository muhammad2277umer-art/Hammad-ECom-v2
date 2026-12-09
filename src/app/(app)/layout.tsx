import { redirect } from "next/navigation";
import { logout } from "@/app/actions";
import { BrandLogo, Footer } from "@/components/brand";
import { Nav } from "@/components/nav";
import { authEnabled } from "@/lib/auth";
import { ROLE_LABELS, currentUser } from "@/lib/session";

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

export default async function AppLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const viewer = await currentUser();
  // A removed or deactivated account, or the team password once accounts exist.
  if (!viewer) redirect("/login");
  return (
    <div className="md:flex">
      <aside className="az-sidebar px-3 pb-3 pt-4 md:sticky md:top-0 md:h-screen md:w-64 md:shrink-0 md:overflow-y-auto md:px-4 md:pt-5">
        <div className="mb-4 flex items-center justify-between px-1 md:mb-8">
          <BrandLogo dark />
          {authEnabled() && (
            <form action={logout} className="md:hidden">
              <button className="rounded-lg px-3 py-1.5 text-xs text-slate-300 hover:bg-white/10 hover:text-white">Sign out</button>
            </form>
          )}
        </div>
        <Nav role={viewer.role} />
      </aside>
      <div className="flex min-h-screen min-w-0 flex-1 flex-col">
        <header className="az-topbar sticky top-0 z-20 hidden h-16 items-center justify-end gap-3 px-8 md:flex">
          {authEnabled() && (
            <>
              <a href="/users/me" className="az-user flex items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-white/5">
                <span className="text-right leading-tight">
                  <span className="block text-sm font-medium text-white">{viewer.name}</span>
                  <span className="block text-xs text-slate-400">{ROLE_LABELS[viewer.role]}</span>
                </span>
                <span className="az-avatar grid size-9 place-items-center rounded-full bg-indigo-500 text-xs font-semibold text-white">{initials(viewer.name)}</span>
              </a>
              <form action={logout}>
                <button className="rounded-lg px-3 py-1.5 text-xs text-slate-300 transition hover:bg-white/10 hover:text-white">Sign out</button>
              </form>
            </>
          )}
        </header>
        <main className="az-main min-w-0 flex-1 p-4 md:p-8">{children}</main>
        <div className="px-4 md:px-8"><Footer /></div>
      </div>
    </div>
  );
}
