import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { verifyClick } from "@/lib/outreach/links";

export const dynamic = "force-dynamic";

// Click tracking. The target URL is part of the signed link, so this cannot send people to any other site.
export async function GET(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const url = req.nextUrl.searchParams.get("url") ?? "";
  const signature = req.nextUrl.searchParams.get("signature") ?? "";
  if (!/^https?:\/\//i.test(url) || !verifyClick(token, url, signature)) return new NextResponse("Not found", { status: 404 });
  const m = await db.outreachMessage.findUnique({ where: { trackingToken: token } });
  if (!m) return new NextResponse("Not found", { status: 404 });
  const now = new Date();
  await db.outreachMessage.update({ where: { id: m.id }, data: { clickedAt: m.clickedAt ?? now, openedAt: m.openedAt ?? now } });
  return NextResponse.redirect(url, 302);
}
