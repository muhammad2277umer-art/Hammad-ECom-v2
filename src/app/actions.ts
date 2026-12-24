"use server";

import { cookies } from "next/headers";
import { queueEnrichment } from "@/lib/enrichment/enricher";
import { mainWebsite, syncContactsWithForm } from "@/lib/enrichment/sync";
import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import type { ActivityType, Marketplace, MailProvider, VendorType } from "@prisma/client";
import bcrypt from "bcryptjs";
import { AUTH_COOKIE, SESSION_DAYS, sessionToken } from "@/lib/auth";
import {
  BSR_DAYS, MARKETPLACES, PURCHASE_UNITS, STATUSES, VENDOR_TYPES,
} from "@/lib/constants";
import {
  CLIENT_ROLES, MAILBOX_ROLES, OUTREACH_ROLES, PRODUCT_ROLES, RESEARCH_ROLES, can, needRole, vendorFor,
} from "@/lib/access";
import { encrypt } from "@/lib/crypto";
import { db } from "@/lib/db";
import { adapterFor } from "@/lib/mail";
import * as wf from "@/lib/workflow";
import { currentUser, type Viewer } from "@/lib/session";

function str(form: FormData, key: string) {
  const v = form.get(key);
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function withParam(path: string, key: string, value: string) {
  const [base, query] = path.split("?");
  const params = new URLSearchParams(query);
  params.delete("msg");
  params.delete("error");
  params.set(key, value);
  return `${base}?${params}`;
}

// Runs an action, then returns to the page with a success or error banner.
async function run(
  returnTo: string,
  fn: () => Promise<string | void>,
  success?: string,
  successTo?: () => string,
): Promise<never> {
  let target: string;
  try {
    const msg = (await fn()) || success;
    const to = successTo?.() ?? returnTo;
    target = msg ? withParam(to, "msg", msg) : to;
  } catch (err) {
    target = withParam(returnTo, "error", err instanceof Error ? err.message : String(err));
  }
  revalidatePath("/", "layout");
  redirect(target);
}

function back(form: FormData, fallback: string) {
  const r = str(form, "returnTo");
  return r && r.startsWith("/") ? r : fallback;
}

// ---- auth ----

// Email and password; the shared team password works only until the first account exists.
export async function login(form: FormData) {
  const next = str(form, "next") ?? "/";
  const email = str(form, "email")?.toLowerCase() ?? null;
  const password = str(form, "password") ?? "";
  const fail = (msg: string) => redirect(`/login?error=${encodeURIComponent(msg)}&next=${encodeURIComponent(next)}`);
  let userId: string | null = null;
  if (email) {
    const u = await db.user.findUnique({ where: { email } });
    // Laravel's "$2y$" hashes are the same bcrypt and carry over unchanged.
    if (!u || !u.isActive || !(await bcrypt.compare(password, u.passwordHash))) fail("Wrong email or password");
    userId = u!.id;
  } else {
    if ((await db.user.count({ where: { isActive: true } })) > 0) fail("Sign in with your email and password");
    if (!process.env.APP_PASSWORD || password !== process.env.APP_PASSWORD) fail("Wrong password");
    userId = "team";
  }
  (await cookies()).set(AUTH_COOKIE, await sessionToken(userId!), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * SESSION_DAYS,
    path: "/",
  });
  redirect(next.startsWith("/") && !next.startsWith("//") ? next : "/");
}

export async function logout() {
  (await cookies()).delete(AUTH_COOKIE);
  redirect("/login");
}

// ---- categories ----

export async function createCategory(form: FormData) {
  const name = str(form, "name");
  return run(back(form, "/categories"), async () => {
    needRole(await viewer(), CLIENT_ROLES, "manage categories");
    if (!name) throw new Error("Category name is required.");
    await db.category.create({ data: { name } });
  }, "Category added");
}

export async function renameCategory(form: FormData) {
  const id = str(form, "id")!;
  const name = str(form, "name");
  return run("/categories", async () => {
    needRole(await viewer(), CLIENT_ROLES, "manage categories");
    if (!name) throw new Error("Category name is required.");
    await db.category.update({ where: { id }, data: { name } });
  }, "Category renamed");
}

export async function deleteCategory(form: FormData) {
  const id = str(form, "id")!;
  return run("/categories", async () => {
    needRole(await viewer(), CLIENT_ROLES, "manage categories");
    await db.category.delete({ where: { id } });
  }, "Category deleted");
}

// ---- clients ----

export async function saveClient(form: FormData) {
  const id = str(form, "id");
  const data = {
    name: str(form, "name") ?? "",
    storeName: str(form, "storeName"),
    businessName: str(form, "businessName"),
    email: str(form, "email"),
    phone: str(form, "phone"),
    domains: (str(form, "domains") ?? "").split(/[\s,]+/).filter(Boolean),
    website: str(form, "website"),
    instagram: str(form, "instagram"),
    facebook: str(form, "facebook"),
    tiktok: str(form, "tiktok"),
    linkedin: str(form, "linkedin"),
    address: str(form, "address"),
    marketplace: (str(form, "marketplace") ?? "AMAZON") as Marketplace,
    notes: str(form, "notes"),
  };
  let savedId = id;
  const returnTo = id ? `/clients/${id}` : "/clients/new";
  try {
    needRole(await viewer(), CLIENT_ROLES, "edit clients");
    if (!data.name) throw new Error("Client name is required.");
    const saved = id
      ? await db.client.update({ where: { id }, data })
      : await db.client.create({ data });
    savedId = saved.id;
  } catch (err) {
    redirect(withParam(returnTo, "error", err instanceof Error ? err.message : String(err)));
  }
  revalidatePath("/", "layout");
  redirect(withParam(`/clients/${savedId}`, "msg", "Client saved"));
}

export async function deleteClient(form: FormData) {
  const id = str(form, "id")!;
  if (!can.clients(await viewer())) redirect(withParam(`/clients/${id}`, "error", "Your role can't delete clients."));
  await db.client.delete({ where: { id } });
  revalidatePath("/", "layout");
  redirect(withParam("/clients", "msg", "Client deleted"));
}

// ---- vendors ----

function lines(form: FormData, key: string, lower = false) {
  return (str(form, key) ?? "")
    .split(/[\n,]+/)
    .map((v) => (lower ? v.trim().toLowerCase() : v.trim()))
    .filter(Boolean);
}

// Friendly names for number boxes, used in error messages.
const NUMBER_LABELS: Record<string, string> = {
  reviews: "Reviews", rating: "Rating", bsr: "BSR", monthlySales: "Monthly sales", fbaFees: "FBA fees", packOf: "Pack of",
  lengthIn: "Length", widthIn: "Width", heightIn: "Height", dominantSellerPct: "DSR", forecastPurchase: "Forecast purchase",
  price30: "Price (30 days)", price60: "Price (60 days)", price90: "Price (90 days)",
  stockRate30: "AMZ stock rate (30 days)", stockRate60: "AMZ stock rate (60 days)", stockRate90: "AMZ stock rate (90 days)",
};

// Reads numbers the way they are copied from Amazon and research tools:
// "1,234", "$12.99", "45%", "2.5K", "1.2M", "1,234 ratings", "4.5 out of 5".
function num(form: FormData, key: string) {
  const v = str(form, key);
  if (v === null) return null;
  const m = v.replace(/,/g, "").match(/(-?\d*\.?\d+)\s*([km](?![a-z]))?/i);
  const mult = m?.[2] ? (m[2].toLowerCase() === "k" ? 1_000 : 1_000_000) : 1;
  const n = m ? Number(m[1]) * mult : NaN;
  if (Number.isNaN(n)) throw new Error(`${NUMBER_LABELS[key] ?? key} must be a number (you entered "${v}").`);
  return n;
}

function int(form: FormData, key: string) {
  const n = num(form, key);
  return n === null ? null : Math.round(n);
}

function days(form: FormData, key: string, allowed: number[]) {
  const n = int(form, key);
  return n !== null && allowed.includes(n) ? n : null;
}

async function viewer() {
  const v = await currentUser();
  if (!v) redirect("/login");
  return v;
}

const MARKETPLACE_SET = new Set<string>(MARKETPLACES);
const marketplaces = (form: FormData) =>
  [...new Set(form.getAll("marketplaces").filter((m): m is string => typeof m === "string" && MARKETPLACE_SET.has(m)))] as Marketplace[];

async function categoryFrom(form: FormData) {
  const newCategory = str(form, "newCategory");
  if (!newCategory) return str(form, "categoryId");
  return (await db.category.upsert({ where: { name: newCategory }, update: {}, create: { name: newCategory } })).id;
}

// Step 1, the hunter: name, type, marketplaces and referral.
function huntData(form: FormData) {
  const name = str(form, "name");
  if (!name) throw new Error("Vendor name is required.");
  const type = (VENDOR_TYPES.find((t) => t === str(form, "type")) ?? "BRAND") as VendorType;
  return { name, type, marketplaces: marketplaces(form), referral: str(form, "referral") };
}

async function hunterFrom(form: FormData, v: Viewer) {
  if (!can.assignHunter(v)) return v.id;
  const id = str(form, "huntedById");
  return id && (await db.user.findUnique({ where: { id } })) ? id : null;
}

export async function createVendor(form: FormData) {
  const v = await viewer();
  let savedId = "";
  try {
    needRole(v, ["ADMIN", "MANAGER", "HUNTER"], "add vendors");
    const data = huntData(form);
    const huntedById = str(form, "huntedById") ? await hunterFrom(form, v) : v.id;
    // New vendors get the website and contact search on the next cron run.
    savedId = (await db.vendor.create({
      data: {
        ...data, categoryId: await categoryFrom(form), huntedById,
        status: "UNTOUCHED", enrichmentStatus: "QUEUED", lastEditedAt: new Date(), lastEditedById: v.id,
      },
    })).id;
  } catch (err) {
    redirect(withParam(`/vendors/new?type=${str(form, "type") ?? "BRAND"}`, "error", err instanceof Error ? err.message : String(err)));
  }
  revalidatePath("/", "layout");
  redirect(withParam(`/vendors/${savedId}?tab=details`, "msg", "Vendor added. A researcher fills in the contacts next."));
}

export async function saveHuntDetails(form: FormData) {
  const id = str(form, "id")!;
  return run(`/vendors/${id}?tab=details`, async () => {
    const v = await viewer();
    needRole(v, ["ADMIN", "MANAGER", "HUNTER"], "edit the hunt details");
    await vendorFor(v, id);
    await db.vendor.update({
      where: { id },
      data: {
        ...huntData(form),
        categoryId: await categoryFrom(form),
        ...(can.assignHunter(v) && form.has("huntedById") && { huntedById: await hunterFrom(form, v) }),
        lastEditedAt: new Date(), lastEditedById: v.id,
      },
    });
  }, "Hunt details saved");
}

// Step 2, the researcher: contacts, links and marketplace profiles. The first
// save with any contact detail moves the vendor from UnTouched to In-Progress.
export async function saveResearch(form: FormData) {
  const id = str(form, "id")!;
  return run(`/vendors/${id}?tab=contact`, async () => {
    const v = await viewer();
    needRole(v, RESEARCH_ROLES, "edit contacts and links");
    const before = await vendorFor(v, id);
    const data = {
      contactName: str(form, "contactName"),
      emails: lines(form, "emails", true),
      phones: lines(form, "phones"),
      websites: lines(form, "websites"),
      facebook: str(form, "facebook"),
      instagram: str(form, "instagram"),
      tiktok: str(form, "tiktok"),
      linkedin: str(form, "linkedin"),
      amazonProfile: str(form, "amazonProfile"),
      tiktokShopProfile: str(form, "tiktokShopProfile"),
      walmartProfile: str(form, "walmartProfile"),
      ebayProfile: str(form, "ebayProfile"),
      socials: lines(form, "socials"),
      marketplaceProfiles: lines(form, "marketplaceProfiles"),
      address: str(form, "address"),
      description: str(form, "description"),
    };
    const hasContact = data.emails.length || data.phones.length || data.websites.length || data.facebook || data.instagram
      || data.tiktok || data.linkedin || data.amazonProfile || data.tiktokShopProfile || data.walmartProfile || data.ebayProfile
      || data.socials.length || data.marketplaceProfiles.length;
    await db.vendor.update({
      where: { id },
      data: { ...data, lastEditedAt: new Date(), lastEditedById: v.id, ...(hasContact && { researchedById: v.id, researchedAt: new Date() }) },
    });
    await syncContactsWithForm(id, data.emails, data.phones, before.country);
    // A new website is searched again for contacts.
    if (mainWebsite(data.websites) && mainWebsite(data.websites) !== mainWebsite(before.websites)) await queueEnrichment([id]);
    if (hasContact && before.status === "UNTOUCHED") {
      await wf.changeStatus(id, "IN_PROGRESS", "Contacts and links added", v.name);
      return "Saved. The vendor is now In-Progress and ready for outreach.";
    }
  }, "Contacts and links saved");
}

// Step 3, outreach: which client the vendor is hunted for, and the mailbox to write from.
export async function saveOutreachSetup(form: FormData) {
  const id = str(form, "id")!;
  return run(back(form, `/vendors/${id}?tab=lead`), async () => {
    const v = await viewer();
    needRole(v, OUTREACH_ROLES, "change the client or mailbox");
    const clientId = str(form, "clientId");
    let mailboxId = str(form, "mailboxId");
    // A worker mailbox must belong to the vendor's client.
    if (mailboxId) {
      const mb = await db.mailbox.findUnique({ where: { id: mailboxId } });
      if (!mb || mb.clientId !== clientId) mailboxId = null;
    }
    await db.vendor.update({ where: { id }, data: { clientId, mailboxId, lastEditedAt: new Date(), lastEditedById: v.id } });
  }, "Client and mailbox saved");
}

export async function deleteVendor(form: FormData) {
  const id = str(form, "id")!;
  const v = await viewer();
  if (!can.deleteVendor(v)) redirect(withParam(`/vendors/${id}`, "error", "Only admins and managers can delete vendors."));
  const deleted = await db.vendor.delete({ where: { id } });
  revalidatePath("/", "layout");
  redirect(withParam(`/vendors?type=${deleted.type}`, "msg", "Vendor deleted"));
}

export async function setVendorStatus(form: FormData) {
  const id = str(form, "id")!;
  const status = STATUSES.find((s) => s === str(form, "status"));
  return run(back(form, `/vendors/${id}`), async () => {
    const v = await viewer();
    needRole(v, OUTREACH_ROLES, "change the lead status");
    if (!status) throw new Error("Pick a status.");
    if (status === "APPROVED") throw new Error("Use Approve: it asks for the portal links, logins and documents first.");
    await wf.changeStatus(id, status, str(form, "reason") ?? undefined, v.name);
  }, "Status updated");
}

// ---- approval ----

// Vercel accepts request bodies up to 4.5 MB, so one upload holds up to 4 MB of files.
const MAX_UPLOAD = 4 * 1024 * 1024;

function portalRows(form: FormData) {
  const urls = form.getAll("portalUrl").map(String);
  const users = form.getAll("portalUsername").map(String);
  const passwords = form.getAll("portalPassword").map(String);
  return urls
    .map((url, i) => ({ url: url.trim(), username: users[i]?.trim() || null, password: passwords[i] || null }))
    .filter((r) => r.url || r.username || r.password);
}

function files(form: FormData) {
  const list = form.getAll("documents").filter((f): f is File => f instanceof File && f.size > 0);
  const total = list.reduce((n, f) => n + f.size, 0);
  if (total > MAX_UPLOAD) throw new Error(`The files add up to ${(total / 1048576).toFixed(1)} MB. Upload at most 4 MB at a time; add the rest from the Approval tab afterwards.`);
  return list;
}

async function storePortalsAndFiles(vendorId: string, v: Viewer, rows: ReturnType<typeof portalRows>, docs: File[]) {
  const documents = await Promise.all(docs.map(async (f) => ({
    vendorId, name: f.name.slice(0, 200) || "document", mimeType: f.type || "application/octet-stream",
    size: f.size, data: Buffer.from(await f.arrayBuffer()), uploadedById: v.id,
  })));
  await db.$transaction([
    ...rows.map((r) => db.vendorPortal.create({
      data: { vendorId, url: r.url, username: r.username, passwordEnc: r.password ? encrypt(r.password) : null },
    })),
    ...documents.map((d) => db.vendorDocument.create({ data: d, select: { id: true } })),
  ]);
}

// The approval pop-up: a vendor becomes Approved only once its portal link(s),
// login and documents are saved. The hunter then sees them and works on products.
export async function approveVendor(form: FormData) {
  const id = str(form, "id")!;
  return run(`/vendors/${id}?tab=approval`, async () => {
    const v = await viewer();
    needRole(v, OUTREACH_ROLES, "approve vendors");
    const vendor = await vendorFor(v, id);
    if (vendor.status === "APPROVED") throw new Error("This vendor is already approved.");
    const rows = portalRows(form);
    if (!rows.length || rows.some((r) => !r.url)) throw new Error("Add the portal link for every login row.");
    if (!rows.some((r) => r.username && r.password)) throw new Error("Add the portal username and password.");
    const docs = files(form);
    if (!docs.length) throw new Error("Upload at least one document.");
    await storePortalsAndFiles(id, v, rows, docs);
    await db.vendor.update({ where: { id }, data: { approvedById: v.id, approvedAt: new Date() } });
    await wf.changeStatus(id, "APPROVED", str(form, "note") ?? "Portal details and documents saved", v.name);
    return "Vendor approved. The hunter can now see the portal details and documents and work on products.";
  });
}

// More logins or files after approval.
export async function addApprovalDetails(form: FormData) {
  const id = str(form, "id")!;
  return run(`/vendors/${id}?tab=approval`, async () => {
    const v = await viewer();
    needRole(v, OUTREACH_ROLES, "change portal details");
    await vendorFor(v, id);
    const rows = portalRows(form);
    if (rows.some((r) => !r.url)) throw new Error("Add the portal link for every login row.");
    const docs = files(form);
    if (!rows.length && !docs.length) throw new Error("Add a portal or choose a file first.");
    await storePortalsAndFiles(id, v, rows, docs);
  }, "Saved");
}

export async function deletePortal(form: FormData) {
  const id = str(form, "id")!;
  const portal = await db.vendorPortal.findUniqueOrThrow({ where: { id } });
  return run(`/vendors/${portal.vendorId}?tab=approval`, async () => {
    needRole(await viewer(), OUTREACH_ROLES, "change portal details");
    await db.vendorPortal.delete({ where: { id } });
  }, "Portal removed");
}

export async function deleteDocument(form: FormData) {
  const id = str(form, "id")!;
  const doc = await db.vendorDocument.findUniqueOrThrow({ where: { id }, select: { vendorId: true } });
  return run(`/vendors/${doc.vendorId}?tab=approval`, async () => {
    needRole(await viewer(), OUTREACH_ROLES, "delete documents");
    await db.vendorDocument.delete({ where: { id } });
  }, "Document deleted");
}


// ---- products ----

// Products belong to the hunter's own vendors, once a vendor is approved.
async function productVendor(v: Viewer, vendorId: string) {
  needRole(v, PRODUCT_ROLES, "work on products");
  const vendor = await vendorFor(v, vendorId);
  if (v.role === "HUNTER" && vendor.status !== "APPROVED") throw new Error("Products open once the vendor is approved.");
  return vendor;
}

// Checks and saves the product form. Returns the page to go to next.
async function storeProduct(form: FormData): Promise<string> {
  const vendorId = str(form, "vendorId");
  const id = str(form, "id");
  const returnTo = back(form, vendorId ? `/vendors/${vendorId}?tab=products` : "/products");
  // Adding from the Products page opens the new product.
  const fromProductsPage = returnTo.startsWith("/products/new");
  if (!vendorId) throw new Error("Choose the vendor that sells this product.");
  const v = await viewer();
  await productVendor(v, vendorId);
  const existing = id ? await db.product.findUniqueOrThrow({ where: { id } }) : null;
  if (existing) await productVendor(v, existing.vendorId);
  const asin = str(form, "asin")?.toUpperCase();
  if (!asin) throw new Error("ASIN is required.");
  const aPlus = str(form, "aPlus");
  const data = {
    asin,
    subNiche: str(form, "subNiche"),
    bsr: int(form, "bsr"),
    bsrDays: days(form, "bsrDays", BSR_DAYS),
    lengthIn: num(form, "lengthIn"),
    widthIn: num(form, "widthIn"),
    heightIn: num(form, "heightIn"),
    price30: num(form, "price30"),
    price60: num(form, "price60"),
    price90: num(form, "price90"),
    stockRate30: num(form, "stockRate30"),
    stockRate60: num(form, "stockRate60"),
    stockRate90: num(form, "stockRate90"),
    monthlySales: int(form, "monthlySales"),
    fbaFees: num(form, "fbaFees"),
    sellerId: str(form, "sellerId"),
    packOf: int(form, "packOf"),
    // DSR has no window of its own any more.
    dominantSellerPct: num(form, "dominantSellerPct"),
    dominantSellerDays: null,
    aPlus: aPlus === "yes" ? true : aPlus === "no" ? false : null,
    reviews: int(form, "reviews"),
    rating: num(form, "rating"),
    marketplaceProfile: str(form, "marketplaceProfile"),
    forecastPurchase: int(form, "forecastPurchase"),
  };
  if (data.rating !== null && (data.rating < 0 || data.rating > 5)) throw new Error("Rating must be between 0 and 5.");
  // An older single price or stock rate measured over 30 or 90 days was shown
  // in that window's box, so the box now holds it: clear the old copy.
  const legacy = {
    ...(existing && existing.priceDays !== 180 && { price: null, priceDays: null }),
    ...(existing && existing.amazonStockRateDays !== 180 && { amazonStockRate: null, amazonStockRateDays: null }),
  };
  if (id) await db.product.update({ where: { id }, data: { ...data, ...legacy, vendorId } });
  else {
    const created = await db.product.create({ data: { ...data, vendorId } });
    if (fromProductsPage) return `/products/${created.id}`;
  }
  return returnTo;
}

export type ProductFormState = { error: string; values: Record<string, string> } | null;

// Used by the product form: on a problem it returns the error together with
// everything that was typed, so the form shows it again instead of emptying.
export async function saveProductForm(_prev: ProductFormState, form: FormData): Promise<ProductFormState> {
  let target: string;
  try {
    target = await storeProduct(form);
  } catch (err) {
    unstable_rethrow(err); // let a sign-in redirect through
    const values: Record<string, string> = {};
    form.forEach((v, k) => { if (typeof v === "string" && !k.startsWith("$")) values[k] = v; });
    return { error: err instanceof Error ? err.message : String(err), values };
  }
  revalidatePath("/", "layout");
  redirect(withParam(target, "msg", str(form, "id") ? "Product updated" : "Product added"));
}

export async function deleteProduct(form: FormData) {
  const id = str(form, "id")!;
  const existing = await db.product.findUniqueOrThrow({ where: { id } });
  try {
    await productVendor(await viewer(), existing.vendorId);
  } catch (err) {
    redirect(withParam(back(form, `/vendors/${existing.vendorId}?tab=products`), "error", (err as Error).message));
  }
  const p = await db.product.delete({ where: { id } });
  revalidatePath("/", "layout");
  redirect(withParam(back(form, `/vendors/${p.vendorId}?tab=products`), "msg", "Product deleted"));
}

// ---- lead activity ----

export async function addActivity(form: FormData) {
  const vendorId = str(form, "vendorId")!;
  return run(`/vendors/${vendorId}?tab=lead`, async () => {
    const v = await viewer();
    needRole(v, OUTREACH_ROLES, "log calls and activity");
    await vendorFor(v, vendorId);
    const summary = str(form, "summary");
    if (!summary) throw new Error("Write a short summary of the activity.");
    const date = str(form, "date");
    await db.activity.create({
      data: {
        vendorId,
        type: (str(form, "type") ?? "CALL") as ActivityType,
        summary,
        details: str(form, "details"),
        by: str(form, "by") ?? v.name,
        // A picked day is stored at midday UTC so it shows as that day in any time zone.
        date: date ? new Date(`${date}T12:00:00Z`) : new Date(),
      },
    });
  }, "Activity logged");
}

export async function deleteActivity(form: FormData) {
  const id = str(form, "id")!;
  const existing = await db.activity.findUniqueOrThrow({ where: { id } });
  if (!OUTREACH_ROLES.includes((await viewer()).role) || existing.type === "STATUS") {
    redirect(withParam(`/vendors/${existing.vendorId}?tab=lead`, "error", "This entry can't be deleted."));
  }
  const a = await db.activity.delete({ where: { id } });
  revalidatePath("/", "layout");
  redirect(withParam(`/vendors/${a.vendorId}?tab=lead`, "msg", "Activity deleted"));
}

// ---- purchasing plan ----

export async function savePurchaseItem(form: FormData) {
  const vendorId = str(form, "vendorId")!;
  const id = str(form, "id");
  return run(`/vendors/${vendorId}?tab=purchasing`, async () => {
    const v = await viewer();
    needRole(v, PRODUCT_ROLES, "edit the purchasing plan");
    const vendor = await vendorFor(v, vendorId);
    if (id && (await db.purchaseItem.findUniqueOrThrow({ where: { id } })).vendorId !== vendorId) throw new Error("That line belongs to another vendor.");
    if (vendor.status !== "APPROVED") throw new Error("A purchasing plan is only available for Approved vendors.");
    const asin = str(form, "asin")?.toUpperCase();
    const costPrice = num(form, "costPrice");
    const quantity = int(form, "quantity");
    if (!asin) throw new Error("ASIN is required.");
    if (costPrice === null || costPrice < 0) throw new Error("Enter a cost price.");
    if (!quantity || quantity <= 0) throw new Error("Enter a quantity.");
    const unit = str(form, "unit") ?? "Units";
    const data = {
      asin,
      productName: str(form, "productName"),
      moq: int(form, "moq"),
      costPrice,
      quantity,
      unit: PURCHASE_UNITS.includes(unit) ? unit : "Units",
    };
    if (id) await db.purchaseItem.update({ where: { id }, data });
    else await db.purchaseItem.create({ data: { ...data, vendorId } });
  }, id ? "Line updated" : "Line added");
}

export async function deletePurchaseItem(form: FormData) {
  const id = str(form, "id")!;
  const existing = await db.purchaseItem.findUniqueOrThrow({ where: { id } });
  try {
    const v = await viewer();
    needRole(v, PRODUCT_ROLES, "edit the purchasing plan");
    await vendorFor(v, existing.vendorId);
  } catch (err) {
    redirect(withParam(`/vendors/${existing.vendorId}?tab=purchasing`, "error", (err as Error).message));
  }
  const item = await db.purchaseItem.delete({ where: { id } });
  revalidatePath("/", "layout");
  redirect(withParam(`/vendors/${item.vendorId}?tab=purchasing`, "msg", "Line deleted"));
}

// ---- drafts ----

export async function writeDraft(form: FormData) {
  const id = str(form, "vendorId")!;
  return run(back(form, `/vendors/${id}`), async () => {
    needRole(await viewer(), OUTREACH_ROLES, "write emails");
    await wf.writeOutreachDraft(id);
  }, "Outreach draft written");
}

export async function writeFollowUp(form: FormData) {
  const id = str(form, "vendorId")!;
  return run(back(form, `/vendors/${id}`), async () => {
    needRole(await viewer(), OUTREACH_ROLES, "write emails");
    await wf.writeFollowUpDraft(id);
  }, "Follow-up draft written");
}

export async function writeAllFollowUps(form: FormData) {
  return run(back(form, "/"), async () => {
    needRole(await viewer(), OUTREACH_ROLES, "write emails");
    const due = await db.vendor.findMany({ where: wf.followUpDueWhere(), select: { id: true } });
    const failures: string[] = [];
    for (const v of due) {
      await wf.writeFollowUpDraft(v.id).catch((e) => failures.push(e.message));
    }
    const done = due.length - failures.length;
    if (failures.length) throw new Error(`${done} follow-up drafts written, ${failures.length} failed: ${failures[0]}`);
    return `${done} follow-up draft${done === 1 ? "" : "s"} written`;
  });
}

export async function saveDraft(form: FormData) {
  const id = str(form, "id")!;
  return run(back(form, "/"), async () => {
    needRole(await viewer(), OUTREACH_ROLES, "edit emails");
    await wf.updateDraft(id, {
      toAddress: str(form, "toAddress") ?? "",
      subject: str(form, "subject") ?? "",
      body: (form.get("body") as string) ?? "",
    });
  }, "Draft saved");
}

export async function sendDraft(form: FormData) {
  const id = str(form, "id")!;
  return run(back(form, "/"), async () => {
    needRole(await viewer(), OUTREACH_ROLES, "send emails");
    const edits = form.get("body") !== null
      ? { toAddress: str(form, "toAddress") ?? "", subject: str(form, "subject") ?? "", body: (form.get("body") as string) ?? "" }
      : undefined;
    await wf.sendDraft(id, edits);
  }, "Email sent");
}

export async function deleteDraft(form: FormData) {
  const id = str(form, "id")!;
  return run(back(form, "/"), async () => {
    needRole(await viewer(), OUTREACH_ROLES, "delete emails");
    await wf.deleteDraft(id);
  }, "Draft deleted");
}

export async function simulateReply(form: FormData) {
  const id = str(form, "vendorId")!;
  return run(back(form, `/vendors/${id}`), async () => {
    needRole(await viewer(), OUTREACH_ROLES, "do this");
    await wf.simulateReply(id);
  }, "Simulated reply received");
}

// ---- mailboxes ----

// Server settings for common providers, used when the IMAP/SMTP fields are left blank.
const KNOWN_SERVERS: { domains: RegExp; imapHost: string; imapPort: number; smtpHost: string; smtpPort: number }[] = [
  { domains: /^(gmail|googlemail)\.com$/, imapHost: "imap.gmail.com", imapPort: 993, smtpHost: "smtp.gmail.com", smtpPort: 465 },
  { domains: /^(outlook|hotmail|live|msn)\.com$/, imapHost: "outlook.office365.com", imapPort: 993, smtpHost: "smtp.office365.com", smtpPort: 587 },
  { domains: /^zoho(mail)?\.com$/, imapHost: "imap.zoho.com", imapPort: 993, smtpHost: "smtp.zoho.com", smtpPort: 465 },
  { domains: /^(yahoo|ymail)\.com$/, imapHost: "imap.mail.yahoo.com", imapPort: 993, smtpHost: "smtp.mail.yahoo.com", smtpPort: 465 },
];

// Adds a mailbox, or, when the address is already saved for this client, updates its
// connection details (so a failed connection can be fixed by entering the password again).
export async function addMailbox(form: FormData) {
  const clientId = str(form, "clientId")!;
  const provider = (str(form, "provider") ?? "DEMO") as MailProvider;
  // Passwords are kept exactly as typed; only an all-blank field counts as empty.
  const rawPassword = form.get("password");
  const password = typeof rawPassword === "string" && rawPassword.trim() ? rawPassword : null;
  return run(back(form, `/clients/${clientId}`), async () => {
    needRole(await viewer(), MAILBOX_ROLES, "connect mailboxes");
    const address = str(form, "address")?.toLowerCase();
    if (!address) throw new Error("Mailbox address is required.");

    const existing = await db.mailbox.findUnique({ where: { address } });
    if (existing && existing.clientId !== clientId) {
      throw new Error(`${address} is already connected to another client. Remove it there first.`);
    }

    const known = KNOWN_SERVERS.find((s) => s.domains.test(address.split("@")[1] ?? ""));
    const imapHost = str(form, "imapHost") ?? existing?.imapHost ?? known?.imapHost ?? null;
    const smtpHost = str(form, "smtpHost") ?? existing?.smtpHost ?? known?.smtpHost ?? null;
    const imapPort = Number(str(form, "imapPort")) || existing?.imapPort || (imapHost === known?.imapHost ? known?.imapPort : null) || null;
    const smtpPort = Number(str(form, "smtpPort")) || existing?.smtpPort || (smtpHost === known?.smtpHost ? known?.smtpPort : null) || null;
    const passwordEnc = password ? encrypt(password) : existing?.passwordEnc ?? null;

    if (provider === "IMAP") {
      if (!passwordEnc && !existing?.oauthRefreshEnc) throw new Error("Enter the mailbox password (for Gmail, a 16-letter app password). Nothing was saved.");
      if (!imapHost || !smtpHost) {
        throw new Error("Enter the IMAP and SMTP host for this mailbox (see the table under the form). Nothing was saved.");
      }
    }

    const data = {
      displayName: str(form, "displayName") ?? existing?.displayName ?? null,
      provider,
      imapHost,
      imapPort,
      smtpHost,
      smtpPort,
      username: str(form, "username") ?? existing?.username ?? null,
      passwordEnc,
      // A newly typed password replaces a Google sign-in.
      oauthRefreshEnc: password ? null : existing?.oauthRefreshEnc ?? null,
      sentFolder: str(form, "sentFolder") ?? existing?.sentFolder ?? null,
      draftsFolder: str(form, "draftsFolder") ?? existing?.draftsFolder ?? null,
      lastError: null,
    };
    const mailbox = existing
      ? await db.mailbox.update({ where: { id: existing.id }, data })
      : await db.mailbox.create({ data: { clientId, address, ...data } });

    if (provider === "IMAP") {
      try {
        await adapterFor(mailbox).test(mailbox);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await db.mailbox.update({ where: { id: mailbox.id }, data: { lastError: message } });
        throw new Error(`Mailbox saved, but connecting failed: ${message}`);
      }
      const { imported } = await wf.syncMailbox(mailbox.id);
      return `Mailbox connected, ${imported} messages imported`;
    }
    return existing ? "Mailbox updated" : undefined;
  }, "Mailbox added");
}

export async function deleteMailbox(form: FormData) {
  const id = str(form, "id")!;
  if (!can.mailboxes(await viewer())) redirect(withParam("/clients", "error", "Your role can't remove mailboxes."));
  const mb = await db.mailbox.delete({ where: { id } });
  revalidatePath("/", "layout");
  redirect(withParam(`/clients/${mb.clientId}`, "msg", "Mailbox removed"));
}

export async function syncAll(form: FormData) {
  return run(back(form, "/"), async () => {
    needRole(await viewer(), MAILBOX_ROLES, "sync mailboxes");
    const results = await wf.syncAllMailboxes();
    if (!results.length) return "No real mailboxes connected yet";
    const imported = results.reduce((n, r) => n + (r.imported ?? 0), 0);
    const failed = results.filter((r) => r.error);
    if (failed.length) throw new Error(`Synced with ${failed.length} failure(s). ${failed[0].address}: ${failed[0].error}`);
    return `Synced ${results.length} mailbox${results.length === 1 ? "" : "es"}, ${imported} new message${imported === 1 ? "" : "s"}`;
  });
}

export async function syncMailbox(form: FormData) {
  const id = str(form, "id")!;
  return run(back(form, "/"), async () => {
    needRole(await viewer(), MAILBOX_ROLES, "sync mailboxes");
    const { imported } = await wf.syncMailbox(id);
    return `Synced, ${imported} new message${imported === 1 ? "" : "s"}`;
  });
}
