import type { Client, Mailbox } from "@prisma/client";
import { db } from "../db";

// Every client sends its own outreach: its own mailbox, sending limits and sender
// profile. An "entity" is a client's id. A brand is emailed by the client it is
// assigned to (Vendor.clientId); its tier only sets the writing style
// (Hot brands get long, polished emails; Mid and Low get short ones).
export type Entity = string;
export type EntityInfo = { id: Entity; name: string; key: string | null };

// The two companies from the old PHP CRM keep their setting keys, so their saved
// settings, limits and inbox position carry on.
const LEGACY_KEYS = ["akzamzam", "sm_kareem"];

export async function listEntities(): Promise<EntityInfo[]> {
  const clients = await db.client.findMany({ select: { id: true, name: true, entityKey: true }, orderBy: { name: "asc" } });
  return clients.map((c) => ({ id: c.id, name: c.name, key: c.entityKey }));
}

export async function entityIds(): Promise<Entity[]> {
  return (await listEntities()).map((e) => e.id);
}

// A client from a URL or form value: its id, or an old company key such as "akzamzam".
export async function findEntity(v: unknown): Promise<EntityInfo | null> {
  if (typeof v !== "string" || !v) return null;
  const c = await db.client.findFirst({ where: { OR: [{ id: v }, { entityKey: v }] }, select: { id: true, name: true, entityKey: true } });
  return c ? { id: c.id, name: c.name, key: c.entityKey } : null;
}

export async function entityName(entity: Entity) {
  return (await db.client.findUnique({ where: { id: entity }, select: { name: true } }))?.name ?? "this client";
}

export async function settingKey(entity: Entity, base: string) {
  const key = (await db.client.findUnique({ where: { id: entity }, select: { entityKey: true } }))?.entityKey;
  if (key === "akzamzam") return base;
  if (key && LEGACY_KEYS.includes(key)) return `${base}_${key}`;
  return `${base}_client_${entity}`;
}

// Which client emails a brand: the one it is assigned to.
export function entityForVendor(v: { clientId: string | null } | null | undefined): Entity | null {
  return v?.clientId ?? null;
}

// The writing style a brand's tier asks for.
export type DraftStyle = "hot" | "simple";
export const styleForTier = (tier: string | null | undefined): DraftStyle => (tier === "HOT" ? "hot" : "simple");

// "log" (the default) is test mode: emails are recorded but nothing leaves.
// Set OUTREACH_MAILER=gmail on Vercel to send for real.
export function isTestMode() {
  return process.env.OUTREACH_MAILER !== "gmail";
}

export type EntityClient = Client & { mailboxes: Mailbox[] };

export async function entityClient(entity: Entity): Promise<EntityClient> {
  return db.client.findUniqueOrThrow({ where: { id: entity }, include: { mailboxes: true } });
}

// The mailbox a client sends from: the first one with SMTP set up.
export function sendingMailbox(client: EntityClient): Mailbox | null {
  return client.mailboxes.find((m) => m.provider === "IMAP" && m.smtpHost && (m.passwordEnc || m.oauthRefreshEnc)) ?? null;
}

// The client a page shows: the one asked for, otherwise the first one.
export async function pickEntity(v: unknown): Promise<EntityInfo | null> {
  return (await findEntity(v)) ?? (await listEntities())[0] ?? null;
}
