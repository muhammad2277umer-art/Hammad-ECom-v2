import "server-only";
import type { Prisma, UserRole } from "@prisma/client";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import type { Viewer } from "@/lib/session";

// Who may do what in the three-step vendor workflow:
//   Hunter      adds vendors (name, type, marketplaces, referral), sees only their own,
//               and works on products once a vendor is approved.
//   Researcher  fills in contacts, website, social links and marketplace profiles.
//   Outreach    (AGENT) connects client mailboxes, talks to vendors, logs calls, approves.
//   Admin and Manager can do everything.
const LEADS: UserRole[] = ["ADMIN", "MANAGER"];

export const can = {
  products: (v: Viewer) => [...LEADS, "HUNTER"].includes(v.role),
  hunt: (v: Viewer) => [...LEADS, "HUNTER"].includes(v.role),
  research: (v: Viewer) => [...LEADS, "RESEARCHER"].includes(v.role),
  outreach: (v: Viewer) => [...LEADS, "AGENT"].includes(v.role),
  clients: (v: Viewer) => [...LEADS, "RESEARCHER", "AGENT"].includes(v.role),
  mailboxes: (v: Viewer) => [...LEADS, "AGENT"].includes(v.role),
  assignHunter: (v: Viewer) => LEADS.includes(v.role),
  deleteVendor: (v: Viewer) => LEADS.includes(v.role),
};

export const PRODUCT_ROLES: UserRole[] = [...LEADS, "HUNTER"];
export const CLIENT_ROLES: UserRole[] = [...LEADS, "RESEARCHER", "AGENT"];
export const OUTREACH_ROLES: UserRole[] = [...LEADS, "AGENT"];
export const RESEARCH_ROLES: UserRole[] = [...LEADS, "RESEARCHER"];
export const MAILBOX_ROLES: UserRole[] = [...LEADS, "AGENT"];

// Hunters see only the vendors they hunted.
export function vendorScope(v: Viewer): Prisma.VendorWhereInput {
  return v.role === "HUNTER" ? { huntedById: v.id ?? "-" } : {};
}

// Products: a hunter's own vendors, and only once approved.
export function productVendorScope(v: Viewer): Prisma.VendorWhereInput {
  return v.role === "HUNTER" ? { huntedById: v.id ?? "-", status: "APPROVED" } : {};
}

export function seesVendor(v: Viewer, vendor: { huntedById: string | null }) {
  return v.role !== "HUNTER" || (!!v.id && vendor.huntedById === v.id);
}

// Portal logins and documents: whoever approves, and the hunter who works on the products.
export function seesApproval(v: Viewer, vendor: { huntedById: string | null }) {
  return LEADS.includes(v.role) || v.role === "AGENT" || (v.role === "HUNTER" && seesVendor(v, vendor));
}

// For actions: the vendor, or an error if this person may not touch it.
export async function vendorFor(v: Viewer, vendorId: string) {
  const vendor = await db.vendor.findUnique({ where: { id: vendorId } });
  if (!vendor || !seesVendor(v, vendor)) throw new Error("That vendor doesn't exist or isn't one of yours.");
  return vendor;
}

// For pages: a 404 for a vendor this person may not open.
export function pageVendorGuard(v: Viewer, vendor: { huntedById: string | null } | null) {
  if (!vendor || !seesVendor(v, vendor)) notFound();
}

export function needRole(v: Viewer, roles: UserRole[], what: string) {
  if (!roles.includes(v.role)) throw new Error(`Your role can't ${what}.`);
}
