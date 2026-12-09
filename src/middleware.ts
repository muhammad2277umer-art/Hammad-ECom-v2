import { NextResponse, type NextRequest } from "next/server";
import { AUTH_COOKIE, authEnabled, verifySession } from "@/lib/auth";

export async function middleware(req: NextRequest) {
  if (!authEnabled()) return NextResponse.next();
  const { pathname } = req.nextUrl;
  // Public: sign-in, cron calls and the links inside outreach emails.
  if (["/login", "/api/cron", "/unsubscribe/", "/t/o/", "/t/c/"].some((p) => pathname.startsWith(p))) return NextResponse.next();
  // The signature is checked here; whether the account is still active is checked on each page.
  if (await verifySession(req.cookies.get(AUTH_COOKIE)?.value)) return NextResponse.next();
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
