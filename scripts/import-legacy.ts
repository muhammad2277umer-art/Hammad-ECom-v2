// One-time copy of the Seller Edge (Laravel, Hostinger MySQL) CRM into this app's database.
//
// 1. In Hostinger hPanel open Databases > phpMyAdmin, pick the CRM database,
//    Export > Custom > Format "JSON" > Go. That saves one .json file with every table.
// 2. Run:  npm run import:legacy -- path/to/export.json
//
// Safe to run again: every row is matched on its old id (legacyId), so a second
// run updates instead of duplicating. Nothing in the export is deleted.
import { readFileSync } from "node:fs";
import {
  PrismaClient,
  type BrandTier,
  type Confidence,
  type ContactType,
  type DataSource,
  type DraftStatus,
  type EnrichmentStatus,
  type LeadStatus,
  type MessageSource,
  type MessageStatus,
  type OutreachStatus,
  type ReplyIntent,
  type ReplyKind,
  type SuppressionReason,
  type UserRole,
  type VendorType,
} from "@prisma/client";

type Row = Record<string, string | null>;

const db = new PrismaClient();

const ENTITIES = {
  akzamzam: "AKZamZam",
  sm_kareem: "SM Kareem Merchant LLC",
} as const;

function loadTables(file: string): Record<string, Row[]> {
  const parsed = JSON.parse(readFileSync(file, "utf8")) as Array<{ type: string; name?: string; data?: Row[] }>;
  const tables: Record<string, Row[]> = {};
  for (const item of parsed) if (item.type === "table" && item.name) tables[item.name] = item.data ?? [];
  if (!tables.brands) throw new Error("No `brands` table in this file. Export the CRM database as JSON from phpMyAdmin.");
  return tables;
}

const up = <T extends string>(v: string | null | undefined) => (v ? (v.toUpperCase() as T) : null);
const date = (v: string | null | undefined) => (v ? new Date(v.replace(" ", "T") + "Z") : null);
const int = (v: string | null | undefined) => (v == null || v === "" ? null : Number(v));
const json = (v: string | null | undefined): unknown => {
  if (v == null) return null;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
};

// The PHP app had seven business types; this app groups vendors into three.
function vendorType(businessType: string | null): VendorType {
  if (businessType === "reseller") return "RETAILER";
  if (businessType && ["wholesaler", "distributor", "supplier", "vendor"].includes(businessType)) return "WHOLESALER";
  return "BRAND";
}

// Rough lead status from the outreach status, so the Vendors pipeline isn't all "UnTouched".
function leadStatus(outreach: string | null): LeadStatus {
  switch (outreach) {
    case "contacted":
    case "no_reply":
    case "replied":
    case "referred":
    case "done":
      return "EMAILED";
    case "interested":
      return "FOLLOW_UP";
    case "not_interested":
    case "unsubscribed":
    case "do_not_contact":
      return "REJECTED";
    default:
      return "UNTOUCHED";
  }
}

const CONFIDENCE_ORDER = ["high", "medium", "low", "unverified", null];

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error("Usage: npm run import:legacy -- path/to/export.json");
  const t = loadTables(file);
  const count = (name: string) => `${(t[name] ?? []).length} ${name}`;
  console.log("Found", ["users", "categories", "brands", "brand_contacts", "email_drafts", "outreach_messages", "outreach_replies", "suppressions", "settings", "ai_usages"].map(count).join(", "));

  // Companies that send outreach become Clients.
  const clientId: Record<string, string> = {};
  for (const [key, name] of Object.entries(ENTITIES)) {
    const c = await db.client.upsert({ where: { entityKey: key }, update: {}, create: { entityKey: key, name } });
    clientId[key] = c.id;
  }

  const userId = new Map<string, string>();
  for (const u of t.users ?? []) {
    const data = {
      name: u.name ?? u.email ?? "User",
      email: (u.email ?? "").toLowerCase(),
      passwordHash: u.password ?? "",
      role: (up<UserRole>(u.role) ?? "AGENT") as UserRole,
      isActive: u.is_active !== "0",
    };
    const existing = await db.user.findFirst({ where: { OR: [{ legacyId: int(u.id)! }, { email: data.email }] } });
    const row = existing
      ? await db.user.update({ where: { id: existing.id }, data: { ...data, legacyId: int(u.id) } })
      : await db.user.create({ data: { ...data, legacyId: int(u.id), createdAt: date(u.created_at) ?? undefined } });
    userId.set(u.id!, row.id);
  }

  const categoryId = new Map<string, string>();
  for (const c of t.categories ?? []) {
    const row = await db.category.upsert({ where: { name: c.name! }, update: {}, create: { name: c.name! } });
    categoryId.set(c.id!, row.id);
  }

  // Contacts grouped by brand, best confidence first, to fill the vendor's email/phone lists.
  const contactsByBrand = new Map<string, Row[]>();
  for (const c of t.brand_contacts ?? []) {
    const list = contactsByBrand.get(c.brand_id!) ?? [];
    list.push(c);
    contactsByBrand.set(c.brand_id!, list);
  }
  for (const list of contactsByBrand.values())
    list.sort((a, b) => CONFIDENCE_ORDER.indexOf(a.confidence) - CONFIDENCE_ORDER.indexOf(b.confidence));

  const vendorId = new Map<string, string>();
  let done = 0;
  for (const b of t.brands) {
    const socials = Object.values((json(b.social_links) as Record<string, string> | null) ?? {}).filter(Boolean);
    const contacts = contactsByBrand.get(b.id!) ?? [];
    const tier = up<BrandTier>(b.tier);
    const data = {
      name: b.name!,
      nameKey: b.name_key,
      type: vendorType(b.business_type),
      businessType: b.business_type,
      categoryId: b.category_id ? (categoryId.get(b.category_id) ?? null) : null,
      country: b.country,
      domain: b.domain,
      websites: b.website ? [b.website] : [],
      socials,
      emails: contacts.filter((c) => c.type === "email").map((c) => c.value!),
      phones: contacts.filter((c) => c.type === "phone").map((c) => c.value!),
      description: b.notes,
      aboutText: b.about_text,
      personalNote: b.personal_note,
      tier,
      // A brand's tier decides which company emails it: Hot is AKZamZam, Mid and Low are SM Kareem.
      clientId: tier ? clientId[tier === "HOT" ? "akzamzam" : "sm_kareem"] : null,
      source: (up<DataSource>(b.source) ?? "MANUAL") as DataSource,
      enrichmentStatus: (up<EnrichmentStatus>(b.enrichment_status) ?? "PENDING") as EnrichmentStatus,
      enrichmentNote: b.enrichment_note,
      enrichedAt: date(b.enriched_at),
      outreachStatus: (up<OutreachStatus>(b.outreach_status) ?? "NOT_CONTACTED") as OutreachStatus,
      status: leadStatus(b.outreach_status),
      lastContactedAt: date(b.last_contacted_at),
      lastEmailedAt: date(b.last_contacted_at),
      lastEditedById: b.last_edited_by ? (userId.get(b.last_edited_by) ?? null) : null,
      lastEditedAt: date(b.last_edited_at),
    };
    const row = await db.vendor.upsert({
      where: { legacyId: int(b.id)! },
      update: data,
      create: { ...data, legacyId: int(b.id), createdAt: date(b.created_at) ?? undefined },
    });
    vendorId.set(b.id!, row.id);

    for (const c of contacts) {
      const contact = {
        source: (up<DataSource>(c.source) ?? "MANUAL") as DataSource,
        sourceUrl: c.source_url,
        confidence: up<Confidence>(c.confidence),
        checkedAt: date(c.checked_at),
      };
      await db.vendorContact.upsert({
        where: { vendorId_type_value: { vendorId: row.id, type: up<ContactType>(c.type)!, value: c.value! } },
        update: contact,
        create: { ...contact, vendorId: row.id, type: up<ContactType>(c.type)!, value: c.value! },
      });
    }
    if (++done % 200 === 0) console.log(`  ${done}/${t.brands.length} brands`);
  }

  const draftId = new Map<string, string>();
  for (const d of t.email_drafts ?? []) {
    const vid = vendorId.get(d.brand_id!);
    if (!vid) continue;
    const data = {
      vendorId: vid,
      clientId: clientId[d.entity ?? "akzamzam"],
      position: int(d.position) ?? 0,
      angle: d.angle,
      subject: d.subject ?? "",
      body: d.body ?? "",
      status: (up<DraftStatus>(d.status) ?? "PENDING") as DraftStatus,
      editedAt: date(d.edited_at),
      reviewedById: d.reviewed_by ? (userId.get(d.reviewed_by) ?? null) : null,
      reviewedAt: date(d.reviewed_at),
    };
    const row = await db.outreachDraft.upsert({
      where: { legacyId: int(d.id)! },
      update: data,
      create: { ...data, legacyId: int(d.id), createdAt: date(d.created_at) ?? undefined },
    });
    draftId.set(d.id!, row.id);
  }

  const messageId = new Map<string, string>();
  for (const m of t.outreach_messages ?? []) {
    const vid = vendorId.get(m.brand_id!);
    if (!vid) continue;
    const data = {
      vendorId: vid,
      clientId: clientId[m.entity ?? "akzamzam"],
      draftId: m.email_draft_id ? (draftId.get(m.email_draft_id) ?? null) : null,
      createdById: m.created_by ? (userId.get(m.created_by) ?? null) : null,
      toEmail: m.to_email,
      step: int(m.step) ?? 0,
      subject: m.subject,
      body: m.body,
      status: up<MessageStatus>(m.status)!,
      source: (up<MessageSource>(m.source) ?? "PORTAL") as MessageSource,
      isTest: m.is_test === "1",
      messageId: m.message_id,
      trackingToken: m.tracking_token,
      scheduledFor: date(m.scheduled_for),
      sentAt: date(m.sent_at),
      openedAt: date(m.opened_at),
      clickedAt: date(m.clicked_at),
      repliedAt: date(m.replied_at),
      bouncedAt: date(m.bounced_at),
      failureReason: m.failure_reason,
    };
    const row = await db.outreachMessage.upsert({
      where: { legacyId: int(m.id)! },
      update: data,
      create: { ...data, legacyId: int(m.id), createdAt: date(m.created_at) ?? undefined },
    });
    messageId.set(m.id!, row.id);
  }

  for (const r of t.outreach_replies ?? []) {
    const data = {
      vendorId: r.brand_id ? (vendorId.get(r.brand_id) ?? null) : null,
      messageRefId: r.outreach_message_id ? (messageId.get(r.outreach_message_id) ?? null) : null,
      messageId: r.message_id!,
      fromEmail: r.from_email ?? "",
      fromName: r.from_name,
      subject: r.subject,
      body: r.body,
      receivedAt: date(r.received_at) ?? new Date(),
      kind: up<ReplyKind>(r.kind)!,
      intent: up<ReplyIntent>(r.intent),
      summary: r.summary,
      handledAt: date(r.handled_at),
      handledById: r.handled_by ? (userId.get(r.handled_by) ?? null) : null,
    };
    await db.outreachReply.upsert({
      where: { legacyId: int(r.id)! },
      update: data,
      create: { ...data, legacyId: int(r.id), createdAt: date(r.created_at) ?? undefined },
    });
  }

  for (const s of t.suppressions ?? []) {
    const data = {
      reason: up<SuppressionReason>(s.reason)!,
      vendorId: s.brand_id ? (vendorId.get(s.brand_id) ?? null) : null,
      note: s.note,
    };
    await db.suppression.upsert({
      where: { email: s.email!.toLowerCase() },
      update: data,
      create: { ...data, email: s.email!.toLowerCase(), createdAt: date(s.created_at) ?? undefined },
    });
  }

  for (const s of t.settings ?? []) {
    const value = json(s.value) as object | null;
    await db.setting.upsert({ where: { key: s.key! }, update: { value: value ?? undefined }, create: { key: s.key!, value: value ?? undefined } });
  }

  // AI usage is only history for the cost chart, so it is replaced wholesale.
  if (t.ai_usages?.length) {
    await db.aiUsage.deleteMany({});
    await db.aiUsage.createMany({
      data: t.ai_usages.map((a) => ({
        purpose: a.purpose ?? "",
        model: a.model ?? "",
        promptTokens: int(a.prompt_tokens) ?? 0,
        cachedTokens: int(a.cached_tokens) ?? 0,
        completionTokens: int(a.completion_tokens) ?? 0,
        vendorId: a.brand_id ? (vendorId.get(a.brand_id) ?? null) : null,
        createdAt: date(a.created_at) ?? undefined,
      })),
    });
  }

  console.log(
    `Done: ${userId.size} users, ${vendorId.size} brands, ${draftId.size} drafts, ${messageId.size} emails, ` +
      `${(t.outreach_replies ?? []).length} replies, ${(t.suppressions ?? []).length} do-not-contact, ${(t.settings ?? []).length} settings.`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
