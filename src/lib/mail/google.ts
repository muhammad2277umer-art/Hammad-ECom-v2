import type { Mailbox } from "@prisma/client";
import { decrypt } from "../crypto";

// "Sign in with Google" for Gmail mailboxes: the mailbox keeps a Google refresh token
// (encrypted) and IMAP/SMTP log in with a short-lived access token (XOAUTH2),
// so no app password is needed.

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
// Full Gmail access over IMAP/SMTP needs this scope; email tells us which account signed in.
const SCOPES = ["https://mail.google.com/", "openid", "email"];

export const GMAIL_SERVERS = { imapHost: "imap.gmail.com", imapPort: 993, smtpHost: "smtp.gmail.com", smtpPort: 465 };

export const googleConfigured = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

export function googleAuthUrl(redirectUri: string, state: string, loginHint?: string) {
  const p = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: SCOPES.join(" "),
    access_type: "offline",
    // Always ask, so Google always returns a refresh token.
    prompt: "consent select_account",
    include_granted_scopes: "true",
    state,
  });
  if (loginHint) p.set("login_hint", loginHint);
  return `${AUTH_URL}?${p}`;
}

async function tokenRequest(params: Record<string, string>) {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!, ...params }),
    cache: "no-store",
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, string | number | undefined>;
  if (!res.ok) {
    if (body.error === "invalid_grant") {
      throw new Error("Google sign-in for this mailbox has expired or was removed. Click \"Sign in with Google\" again to reconnect it.");
    }
    throw new Error(`Google refused the sign-in: ${body.error_description ?? body.error ?? res.status}`);
  }
  return body;
}

// Swaps the one-time code from Google's redirect for tokens, and reads the signed-in address.
export async function exchangeGoogleCode(code: string, redirectUri: string) {
  const t = await tokenRequest({ code, redirect_uri: redirectUri, grant_type: "authorization_code" });
  const refreshToken = t.refresh_token as string | undefined;
  if (!refreshToken) throw new Error("Google didn't return a long-term sign-in. Please try again.");
  // The ID token came straight from Google over HTTPS, so its claims can be read without re-checking the signature.
  const claims = JSON.parse(Buffer.from(String(t.id_token ?? "").split(".")[1] ?? "", "base64url").toString("utf8") || "{}");
  const email = String(claims.email ?? "").toLowerCase();
  if (!email) throw new Error("Google didn't say which email address signed in.");
  if (claims.email_verified === false) throw new Error(`Google hasn't verified ${email}.`);
  const scope = String(t.scope ?? "");
  if (!scope.includes("https://mail.google.com/")) {
    throw new Error("Gmail access wasn't granted. Sign in again and tick the box that lets the app read, send and manage your email.");
  }
  return { email, refreshToken, accessToken: String(t.access_token), expiresIn: Number(t.expires_in ?? 3600) };
}

const cache = new Map<string, { token: string; until: number; source: string }>();

// A current access token for a Google-connected mailbox, refreshed when it is about to expire.
export async function googleAccessToken(mailbox: Mailbox) {
  if (!mailbox.oauthRefreshEnc) throw new Error("This mailbox isn't signed in with Google.");
  if (!googleConfigured()) throw new Error("Google sign-in isn't set up on the server (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).");
  const hit = cache.get(mailbox.id);
  if (hit && hit.source === mailbox.oauthRefreshEnc && hit.until > Date.now() + 60_000) return hit.token;
  const t = await tokenRequest({ refresh_token: decrypt(mailbox.oauthRefreshEnc), grant_type: "refresh_token" });
  const token = String(t.access_token);
  cache.set(mailbox.id, { token, until: Date.now() + Number(t.expires_in ?? 3600) * 1000, source: mailbox.oauthRefreshEnc });
  return token;
}
