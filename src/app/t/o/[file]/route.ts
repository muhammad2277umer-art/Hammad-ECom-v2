import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

// Open tracking pixel. Opens are only an estimate: some mail apps load images for every email, others never do.
const PIXEL = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

export async function GET(_req: NextRequest, ctx: { params: Promise<{ file: string }> }) {
  const token = (await ctx.params).file.replace(/\.gif$/, "");
  await db.outreachMessage.updateMany({ where: { trackingToken: token, status: "SENT", openedAt: null }, data: { openedAt: new Date() } });
  return new NextResponse(PIXEL, { headers: { "Content-Type": "image/gif", "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0" } });
}
