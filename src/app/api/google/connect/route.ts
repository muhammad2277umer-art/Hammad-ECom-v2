import { randomBytes } from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { MAILBOX_ROLES } from "@/lib/access";
import { googleAuthUrl, googleConfigured } from "@/lib/mail/google";
import { currentUser } from "@/lib/session";

const STATE_COOKIE = "google_oauth_state";

// Starts "Sign in with Google" for a client's Gmail mailbox.
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const clientId = q.get("clientId") ?? "";
  const r = q.get("returnTo");
  const returnTo = r && r.startsWith("/") && !r.startsWith("//") ? r : `/clients/${clientId}`;
  const back = (error: string) => {
    const url = new URL(returnTo, req.nextUrl.origin);
    url.searchParams.set("error", error);
    return NextResponse.redirect(url);
  };
  const v = await currentUser();
  if (!v) return NextResponse.redirect(new URL("/login", req.nextUrl.origin));
  if (!MAILBOX_ROLES.includes(v.role)) return back("Your role can't connect mailboxes.");
  if (!clientId) return back("Missing client.");
  if (!googleConfigured()) return back("Google sign-in isn't set up yet: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are missing in Vercel.");

  const nonce = randomBytes(16).toString("hex");
  const state = Buffer.from(JSON.stringify({ n: nonce, c: clientId, r: returnTo })).toString("base64url");
  const redirectUri = `${req.nextUrl.origin}/api/google/callback`;
  const res = NextResponse.redirect(googleAuthUrl(redirectUri, state, q.get("hint") ?? undefined));
  res.cookies.set(STATE_COOKIE, nonce, { httpOnly: true, secure: req.nextUrl.protocol === "https:", sameSite: "lax", path: "/api/google", maxAge: 600 });
  return res;
}
