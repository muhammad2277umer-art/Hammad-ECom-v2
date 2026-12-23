import type { Client, Mailbox } from "@prisma/client";
import { db } from "../db";

// The two companies that send outreach. Each is a Client (Client.entityKey)
// with its own Gmail mailbox, sending limits and sender profile. A brand's
// tier decides which one emails it: Hot brands go to AKZamZam, Mid and Low to SM Kareem.
export const ENTITIES = ["akzamzam", "sm_kareem"] as const;
export type Entity = (typeof ENTITIES)[number];

export const ENTITY_LABELS: Record<Entity, string> = {
  akzamzam: "AKZamZam",
  sm_kareem: "SM Kareem Merchant LLC",
};

export const ENTITY_SHORT: Record<Entity, string> = { akzamzam: "AKZamZam", sm_kareem: "SM Kareem" };

export const DEFAULT_COMPANY_NAME: Record<Entity, string> = {
  akzamzam: "AK ZAM ZAM LLC",
  sm_kareem: "SM Kareem Merchant LLC",
};

export function isEntity(v: unknown): v is Entity {
  return typeof v === "string" && (ENTITIES as readonly string[]).includes(v);
}

// AKZamZam keeps the setting keys from before there were two entities, so the
// settings copied from the PHP app keep working.
export function settingKey(entity: Entity, base: string) {
  return entity === "akzamzam" ? base : `${base}_${entity}`;
}

export function entityForTier(tier: string | null | undefined): Entity | null {
  if (!tier) return null;
  return tier === "HOT" ? "akzamzam" : "sm_kareem";
}

// "log" (the default) is test mode: emails are recorded but nothing leaves.
// Set OUTREACH_MAILER=gmail on Vercel to send for real.
export function isTestMode() {
  return process.env.OUTREACH_MAILER !== "gmail";
}

export type EntityClient = Client & { mailboxes: Mailbox[] };

export async function entityClient(entity: Entity): Promise<EntityClient> {
  const existing = await db.client.findUnique({ where: { entityKey: entity }, include: { mailboxes: true } });
  if (existing) return existing;
  return db.client.create({ data: { entityKey: entity, name: ENTITY_LABELS[entity] }, include: { mailboxes: true } });
}

// The mailbox an entity sends from: the first one with SMTP set up.
export function sendingMailbox(client: EntityClient): Mailbox | null {
  return client.mailboxes.find((m) => m.provider === "IMAP" && m.smtpHost && (m.passwordEnc || m.oauthRefreshEnc)) ?? null;
}
