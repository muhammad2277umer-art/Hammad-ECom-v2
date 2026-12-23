"use server";

import type { UserRole } from "@prisma/client";
import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { runAction, str } from "@/lib/form";
import { requireRole } from "@/lib/session";

const ROLES: UserRole[] = ["ADMIN", "MANAGER", "HUNTER", "RESEARCHER", "AGENT"];
const role = (form: FormData) => ROLES.find((r) => r === str(form, "role")) ?? "AGENT";

function password(form: FormData) {
  const p = str(form, "password");
  if (!p || p.length < 8) throw new Error("Use a password of at least 8 characters.");
  return bcrypt.hash(p, 12);
}

// At least one active admin must remain, or nobody could manage the team.
async function keepsAnAdmin(changingId: string, nextRole: UserRole, nextActive: boolean) {
  if (nextRole === "ADMIN" && nextActive) return;
  const others = await db.user.count({ where: { role: "ADMIN", isActive: true, NOT: { id: changingId } } });
  if (others === 0) throw new Error("Keep at least one active admin.");
}

export async function createUser(form: FormData) {
  return runAction("/users", async () => {
    await requireRole("ADMIN");
    const email = str(form, "email")?.toLowerCase();
    const name = str(form, "name");
    if (!email || !name) throw new Error("Enter a name and an email.");
    if (await db.user.findUnique({ where: { email } })) throw new Error(`${email} already has an account.`);
    const first = (await db.user.count()) === 0;
    // The first account is always an admin, so someone can manage the team.
    await db.user.create({ data: { name, email, role: first ? "ADMIN" : role(form), passwordHash: await password(form) } });
    revalidatePath("/users");
    return first ? `${name} added as admin. From now on everyone signs in with their own email and password.` : `${name} added`;
  });
}

export async function updateUser(form: FormData) {
  return runAction("/users", async () => {
    await requireRole("ADMIN");
    const id = str(form, "id")!;
    const nextRole = role(form);
    const isActive = str(form, "isActive") === "1";
    await keepsAnAdmin(id, nextRole, isActive);
    await db.user.update({ where: { id }, data: { role: nextRole, isActive, name: str(form, "name") ?? undefined } });
    revalidatePath("/users");
    return "Saved";
  });
}

export async function resetPassword(form: FormData) {
  return runAction("/users", async () => {
    await requireRole("ADMIN");
    const u = await db.user.update({ where: { id: str(form, "id")! }, data: { passwordHash: await password(form) } });
    return `New password set for ${u.name}`;
  });
}

// Anyone may change their own password.
export async function changeOwnPassword(form: FormData) {
  return runAction("/users/me", async () => {
    const v = await requireRole();
    if (!v.id) throw new Error("The team password is changed in Vercel (APP_PASSWORD). Add your own account on the Team page first.");
    const u = await db.user.findUniqueOrThrow({ where: { id: v.id } });
    if (!(await bcrypt.compare(str(form, "current") ?? "", u.passwordHash))) throw new Error("The current password is wrong.");
    await db.user.update({ where: { id: u.id }, data: { passwordHash: await password(form) } });
    return "Password changed";
  });
}
