import { seesApproval } from "@/lib/access";
import { db } from "@/lib/db";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

// Downloads a vendor document for people who may see the vendor's approval details.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await currentUser();
  if (!viewer) return new Response("Sign in first.", { status: 401 });
  const { id } = await params;
  const doc = await db.vendorDocument.findUnique({ where: { id }, include: { vendor: { select: { huntedById: true } } } });
  if (!doc || !seesApproval(viewer, doc.vendor)) return new Response("Not found.", { status: 404 });
  return new Response(new Uint8Array(doc.data), {
    headers: {
      "Content-Type": doc.mimeType,
      "Content-Length": String(doc.size),
      "Content-Disposition": `attachment; filename="${doc.name.replace(/["\\\r\n]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(doc.name)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
