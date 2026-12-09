import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { DEFAULT_COMPANY_NAME, isEntity } from "@/lib/outreach/entities";
import { loadProfile } from "@/lib/outreach/settings";
import { unsubscribeVendor } from "@/lib/outreach/vendor";

export const dynamic = "force-dynamic";

// The footer link and the List-Unsubscribe header. Opening the link shows a
// confirm button, so link scanners cannot unsubscribe anyone; mail apps'
// one-click unsubscribe posts directly.

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function find(token: string) {
  const m = await db.outreachMessage.findUnique({ where: { trackingToken: token }, include: { client: true } });
  if (!m) return null;
  const entity = m.client.entityKey;
  const company = isEntity(entity) ? (await loadProfile(entity)).companyName || DEFAULT_COMPANY_NAME[entity] : m.client.name;
  return { m, company };
}

function page(company: string, email: string, token: string, done: boolean) {
  const body = done
    ? `<h1>You are unsubscribed</h1><p>We will not email ${esc(email)} again. Sorry for the interruption.</p>`
    : `<h1>Unsubscribe</h1><p>Stop all emails from us to ${esc(email)}?</p>
       <form method="post" action="/unsubscribe/${esc(token)}"><button type="submit">Unsubscribe</button></form>`;
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Unsubscribe · ${esc(company)}</title><style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:48px 16px;
font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#1e293b;background:linear-gradient(155deg,#050b17,#0a1426 55%,#0f1d38)}
.card{width:100%;max-width:440px;background:#fff;border-radius:20px;padding:32px;box-shadow:0 40px 100px -30px rgba(0,0,0,.7)}
strong{display:block;font-size:15px;letter-spacing:.06em;color:#0a1426;margin-bottom:24px}h1{margin:0 0 10px;font-size:21px;color:#0a1426}
p{margin:0 0 22px;line-height:1.6;color:#475569}button{padding:11px 20px;border:0;border-radius:10px;background:#be123c;color:#fff;font-size:15px;font-weight:600;cursor:pointer}
footer{margin-top:24px;font-size:12px;color:#94a3b8}</style></head><body><div class="card"><strong>${esc(company)}</strong>${body}</div>
<footer>© ${new Date().getFullYear()} ${esc(company)}</footer></body></html>`;
  return new NextResponse(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const found = await find(token);
  if (!found) return new NextResponse("Not found", { status: 404 });
  return page(found.company, found.m.toEmail ?? "", token, false);
}

export async function POST(_req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const found = await find(token);
  if (!found) return new NextResponse("Not found", { status: 404 });
  if (found.m.toEmail) await unsubscribeVendor(found.m.vendorId, found.m.toEmail);
  return page(found.company, found.m.toEmail ?? "", token, true);
}
