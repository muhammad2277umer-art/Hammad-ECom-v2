import "server-only";
import type { UserRole } from "@prisma/client";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { db } from "@/lib/db";
import { AUTH_COOKIE, authEnabled, verifySession } from "@/lib/auth";

export type Viewer = { id: string | null; name: string; role: UserRole };

// Who is using the app. With sign-in off (local testing) or the shared team
// password, it is an unnamed admin; otherwise the person's own account.
export const currentUser = cache(async (): Promise<Viewer | null> => {
  if (!authEnabled()) return { id: null, name: "Local", role: "ADMIN" };
  const id = await verifySession((await cookies()).get(AUTH_COOKIE)?.value);
  if (!id) return null;
  if (id === "team") {
    // The team password only works until the first account exists.
    return (await db.user.count({ where: { isActive: true } })) === 0 ? { id: null, name: "Team", role: "ADMIN" } : null;
  }
  const u = await db.user.findUnique({ where: { id } });
  return u && u.isActive ? { id: u.id, name: u.name, role: u.role } : null;
});

export const ROLE_LABELS: Record<UserRole, string> = { ADMIN: "Admin", MANAGER: "Manager", AGENT: "Agent" };
export const isLead = (v: Viewer | null) => v?.role === "ADMIN" || v?.role === "MANAGER";

// For server actions and pages: signs out a removed account, refuses a role that may not.
export async function requireRole(...roles: UserRole[]): Promise<Viewer> {
  const v = await currentUser();
  if (!v) redirect("/login");
  if (roles.length && !roles.includes(v.role)) {
    throw new Error(`Only ${roles.map((r) => ROLE_LABELS[r].toLowerCase()).join(" or ")}s can do this.`);
  }
  return v;
}

// For pages only a lead or admin may open.
export async function requirePageRole(...roles: UserRole[]) {
  const v = await currentUser();
  if (!v) redirect("/login");
  if (!roles.includes(v.role)) redirect(`/?error=${encodeURIComponent(`That page is for ${roles.map((r) => ROLE_LABELS[r].toLowerCase()).join(" and ")}s.`)}`);
  return v;
}
