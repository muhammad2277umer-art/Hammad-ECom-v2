import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import type { Prisma } from "@prisma/client";
import { fmtDate, fmtDateTime } from "@/components/ui";
import { STATUS_LABELS, VENDOR_LABELS } from "@/lib/constants";
import { db } from "@/lib/db";
import { formatPhone } from "@/lib/enrichment/contacts";
import { bestEmail } from "@/lib/outreach/contacts";
import { countryLabel } from "@/lib/outreach/countries";
import { ENTITY_SHORT, entityForTier } from "@/lib/outreach/entities";
import { OUTREACH_STATUS_LABELS } from "@/lib/outreach/status";
import { suppressedSet } from "@/lib/outreach/vendor";
import { ENRICHMENT_LABELS, TIER_LABELS, type VendorFilters } from "./filters";

// The Vendors list as an Excel sheet (every row) or a printable PDF for the client
// (the first PDF_MAX_ROWS rows; the sheet has them all).

export const PDF_MAX_ROWS = 3000;
const include = { category: true, client: true, contacts: true, lastEditedBy: true } satisfies Prisma.VendorInclude;
type Row = Prisma.VendorGetPayload<{ include: typeof include }>;

async function load(f: VendorFilters, take?: number) {
  return db.vendor.findMany({ where: f.where, include, orderBy: { createdAt: "desc" }, take });
}

const emailsOf = (v: Row) => [...new Set([...v.contacts.filter((c) => c.type === "EMAIL").map((c) => c.value), ...v.emails])];
const phonesOf = (v: Row) => [...new Set([...v.contacts.filter((c) => c.type === "PHONE").map((c) => c.value), ...v.phones])];

export async function vendorsXlsx(f: VendorFilters) {
  const vendors = await load(f);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Vendors");
  ws.columns = [
    { header: "Name", key: "name", width: 28 },
    { header: "Kind", key: "kind", width: 11 },
    { header: "Tier", key: "tier", width: 6 },
    { header: "Handled by", key: "entity", width: 12 },
    { header: "Type", key: "businessType", width: 12 },
    { header: "Category", key: "category", width: 20 },
    { header: "Country", key: "country", width: 14 },
    { header: "Website", key: "website", width: 26 },
    { header: "Emails", key: "emails", width: 32 },
    { header: "Phones", key: "phones", width: 20 },
    { header: "Social links", key: "socials", width: 40 },
    { header: "Notes", key: "notes", width: 30 },
    { header: "Contacts status", key: "contacts", width: 14 },
    { header: "Outreach", key: "outreach", width: 14 },
    { header: "Lead status", key: "status", width: 11 },
    { header: "Client", key: "client", width: 18 },
    { header: "Last emailed", key: "lastContactedAt", width: 13, style: { numFmt: "yyyy-mm-dd" } },
    { header: "Last edited by", key: "editedBy", width: 14 },
    { header: "Last edited on", key: "lastEditedAt", width: 13, style: { numFmt: "yyyy-mm-dd" } },
    { header: "Source", key: "source", width: 9 },
    { header: "Added on", key: "createdAt", width: 12, style: { numFmt: "yyyy-mm-dd" } },
  ];
  for (const v of vendors) {
    const entity = entityForTier(v.tier);
    ws.addRow({
      name: v.name, kind: VENDOR_LABELS[v.type], tier: v.tier ? TIER_LABELS[v.tier] : "", entity: entity ? ENTITY_SHORT[entity] : "",
      businessType: v.businessType ?? "", category: v.category?.name ?? "", country: countryLabel(v.country), website: v.websites[0] ?? "",
      emails: emailsOf(v).join(", "), phones: phonesOf(v).map(formatPhone).join("; "), socials: v.socials.join(" "), notes: v.description ?? "",
      contacts: ENRICHMENT_LABELS[v.enrichmentStatus], outreach: OUTREACH_STATUS_LABELS[v.outreachStatus], status: STATUS_LABELS[v.status],
      client: v.client?.name ?? "", lastContactedAt: v.lastContactedAt, editedBy: v.lastEditedBy?.name ?? "", lastEditedAt: v.lastEditedAt,
      source: v.source.toLowerCase(), createdAt: v.createdAt,
    });
  }
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  ws.autoFilter = { from: "A1", to: { row: 1, column: ws.columns.length } };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// Helvetica only covers Western European letters; anything else prints as "?".
const safe = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/[^\x20-\x7e\xa0-\xff]/g, "?");

function fit(font: PDFFont, size: number, text: string, width: number) {
  let t = safe(text);
  if (font.widthOfTextAtSize(t, size) <= width) return t;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}...`, size) > width) t = t.slice(0, -1);
  return `${t}...`;
}

export async function vendorsPdf(f: VendorFilters, filters: string[], company = "Seller Edge Agency") {
  const total = await db.vendor.count({ where: f.where });
  const vendors = await load(f, PDF_MAX_ROWS);
  const suppressed = await suppressedSet(vendors.flatMap(emailsOf));

  const pdf = await PDFDocument.create();
  pdf.setTitle(`${filters[0] ?? "Vendors"} - ${company}`);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const [W, H] = [841.89, 595.28]; // A4 landscape
  const M = 28;
  const ink = rgb(0.12, 0.16, 0.22), muted = rgb(0.42, 0.45, 0.5), line = rgb(0.9, 0.91, 0.92), zebra = rgb(0.976, 0.98, 0.984);
  const cols: [string, number][] = [
    ["#", 0.03], ["Name", 0.13], ["Tier", 0.04], ["Type", 0.07], ["Category", 0.1], ["Country", 0.07], ["Website", 0.11],
    ["Email", 0.15], ["Phone", 0.08], ["Contacts", 0.07], ["Outreach", 0.08], ["Last emailed", 0.07],
  ];
  const tableW = W - 2 * M;
  const ROWS_PER_PAGE = 25;
  const rowH = 17;

  const pages = Math.max(1, Math.ceil(vendors.length / ROWS_PER_PAGE));
  for (let p = 0; p < pages; p++) {
    const page = pdf.addPage([W, H]);
    let y = H - M;
    if (p === 0) {
      page.drawText(safe(filters[0] ?? "Vendors"), { x: M, y: y - 14, size: 16, font: bold, color: ink });
      y -= 22;
      page.drawRectangle({ x: M, y, width: tableW, height: 3, color: rgb(0.357, 0.424, 0.941) });
      y -= 12;
      const shown = vendors.length === total ? `${total.toLocaleString("en-US")} ${total === 1 ? "vendor" : "vendors"}` : `first ${vendors.length.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}; the Excel export has them all`;
      page.drawText(safe(`${company} · generated ${fmtDateTime(new Date())} · ${shown}`), { x: M, y, size: 8, font, color: muted });
      y -= 11;
      page.drawText(safe(filters.length > 1 ? `Filtered by: ${filters.slice(1).join(" · ")}` : "No filters"), { x: M, y, size: 8, font, color: muted });
      y -= 12;
      const counts = Object.entries(OUTREACH_STATUS_LABELS)
        .map(([s, label]) => [label, vendors.filter((v) => v.outreachStatus === s).length] as const)
        .filter(([, n]) => n > 0);
      let x = M;
      for (const [label, n] of counts) {
        const t = `${label}: ${n}`;
        const w = font.widthOfTextAtSize(t, 7.5) + 10;
        page.drawRectangle({ x, y: y - 4, width: w, height: 13, color: zebra, borderColor: line, borderWidth: 0.8 });
        page.drawText(t, { x: x + 5, y, size: 7.5, font, color: ink });
        x += w + 4;
      }
      y -= 18;
    }
    if (vendors.length === 0) {
      page.drawText("No vendors match these filters.", { x: M, y: y - 10, size: 9, font, color: muted });
      break;
    }
    // Header row.
    page.drawRectangle({ x: M, y: y - rowH + 4, width: tableW, height: rowH, color: rgb(0.067, 0.094, 0.153) });
    let x = M;
    for (const [label, share] of cols) {
      page.drawText(label, { x: x + 3, y: y - 8, size: 7.5, font: bold, color: rgb(1, 1, 1) });
      x += share * tableW;
    }
    y -= rowH;
    const slice = vendors.slice(p * ROWS_PER_PAGE, (p + 1) * ROWS_PER_PAGE);
    slice.forEach((v, i) => {
      if (i % 2 === 1) page.drawRectangle({ x: M, y: y - rowH + 4, width: tableW, height: rowH, color: zebra });
      const email = bestEmail(v, v.contacts, suppressed) ?? emailsOf(v)[0] ?? "-";
      const cells = [
        String(p * ROWS_PER_PAGE + i + 1), v.name, v.tier ? TIER_LABELS[v.tier] : "-", v.businessType ?? VENDOR_LABELS[v.type], v.category?.name ?? "-",
        countryLabel(v.country) || "-", v.domain ?? v.websites[0] ?? "-", email, phonesOf(v)[0] ? formatPhone(phonesOf(v)[0]) : "-",
        ENRICHMENT_LABELS[v.enrichmentStatus], OUTREACH_STATUS_LABELS[v.outreachStatus], v.lastContactedAt ? fmtDate(v.lastContactedAt) : "-",
      ];
      let cx = M;
      cells.forEach((c, ci) => {
        const w = cols[ci][1] * tableW;
        page.drawText(fit(font, 7.5, c, w - 6), { x: cx + 3, y: y - 8, size: 7.5, font, color: ci === 0 ? muted : ink });
        cx += w;
      });
      page.drawLine({ start: { x: M, y: y - rowH + 4 }, end: { x: M + tableW, y: y - rowH + 4 }, thickness: 0.6, color: line });
      y -= rowH;
    });
  }
  const all = pdf.getPages();
  all.forEach((pg, i) => pg.drawText(`Page ${i + 1} of ${all.length}`, { x: W - M - 50, y: 16, size: 7, font, color: muted }));
  return Buffer.from(await pdf.save());
}
