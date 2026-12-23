import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { MAILBOX_ROLES } from "@/lib/access";
import { exchangeGoogleCode } from "@/lib/mail/google";
import { saveGoogleMailbox } from "@/lib/mail/google-connect";
import { currentUser } from "@/lib/session";

const STATE_COOKIE = "google_oauth_state";

// Google sends the person back here after "Sign in with Google".
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  let state: { n?: string; c?: string; r?: string } = {};
  try {
    state = JSON.parse(Buffer.from(q.get("state") ?? "", "base64url").toString("utf8"));
  } catch {}
  const returnTo = state.r && state.r.startsWith("/") && !state.r.startsWith("//") ? state.r : "/clients";
  const finish = (key: "msg" | "error", text: string) => {
    const url = new URL(returnTo, req.nextUrl.origin);
    url.searchParams.set(key, text);
    url.hash = "mailbox";
    const res = NextResponse.redirect(url);
    res.cookies.delete({ name: STATE_COOKIE, path: "/api/google" });
    return res;
  };

  const v = await currentUser();
  if (!v) return NextResponse.redirect(new URL("/login", req.nextUrl.origin));
  if (!MAILBOX_ROLES.includes(v.role)) return finish("error", "Your role can't connect mailboxes.");
  if (!state.n || state.n !== req.cookies.get(STATE_COOKIE)?.value || !state.c) {
    return finish("error", "The Google sign-in expired or came from another tab. Please try again.");
  }
  const denied = q.get("error");
  if (denied) return finish("error", denied === "access_denied" ? "Google sign-in was cancelled." : `Google sign-in failed: ${denied}`);
  const code = q.get("code");
  if (!code) return finish("error", "Google didn't send a sign-in code. Please try again.");

  try {
    const { email, refreshToken } = await exchangeGoogleCode(code, `${req.nextUrl.origin}/api/google/callback`);
    const { message } = await saveGoogleMailbox(state.c, email, refreshToken);
    revalidatePath("/", "layout");
    return finish("msg", message);
  } catch (err) {
    return finish("error", err instanceof Error ? err.message : String(err));
  }
}
