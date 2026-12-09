import { NextResponse, type NextRequest } from "next/server";
import { AUTH_COOKIE, authToken } from "@/lib/auth";

export async function middleware(req: NextRequest) {
  if (!process.env.APP_PASSWORD) return NextResponse.next();
  const { pathname } = req.nextUrl;
  // Public: sign-in, cron calls and the links inside outreach emails.
  if (["/login", "/api/cron", "/unsubscribe/", "/t/o/", "/t/c/"].some((p) => pathname.startsWith(p))) return NextResponse.next();
  if (req.cookies.get(AUTH_COOKIE)?.value === (await authToken())) return NextResponse.next();
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
