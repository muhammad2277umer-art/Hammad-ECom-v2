import type { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { vendorsPdf, vendorsXlsx } from "@/lib/vendors/export";
import { filterLabels, vendorFilters } from "@/lib/vendors/filters";
import { currentUser, isLead } from "@/lib/session";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// GET /api/vendors/export?format=xlsx|pdf plus the Vendors list's own filters.
export async function GET(req: NextRequest) {
  const viewer = await currentUser();
  if (!isLead(viewer)) return new Response("Exports are for admins and managers.", { status: 403 });
  const sp = req.nextUrl.searchParams;
  const f = vendorFilters(sp);
  const stamp = new Date().toISOString().slice(0, 10);
  const name = `${f.type.toLowerCase()}s-${stamp}`;
  if (sp.get("format") === "pdf") {
    const [client, category] = await Promise.all([
      f.clientId && f.clientId !== "none" ? db.client.findUnique({ where: { id: f.clientId } }) : null,
      f.categoryId ? db.category.findUnique({ where: { id: f.categoryId } }) : null,
    ]);
    const body = await vendorsPdf(f, await filterLabels(f, { client: client?.name, category: category?.name }));
    return new Response(new Uint8Array(body), { headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${name}.pdf"` } });
  }
  const body = await vendorsXlsx(f);
  return new Response(new Uint8Array(body), {
    headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": `attachment; filename="${name}.xlsx"` },
  });
}
