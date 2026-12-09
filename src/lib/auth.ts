export const AUTH_COOKIE = "crm_session";
export const SESSION_DAYS = 30;

// Sign-in is on when APP_PASSWORD is set (it is also the team password used
// until the first person has an account).
export const authEnabled = () => !!process.env.APP_PASSWORD;

// The session cookie is "<user id>.<expiry>.<signature>", signed with APP_SECRET.
// "team" stands for the shared team password. Web Crypto, so it runs in middleware too.
async function sign(payload: string) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(`session:${process.env.APP_SECRET ?? ""}:${process.env.APP_PASSWORD ?? ""}`),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sessionToken(userId: string, days = SESSION_DAYS) {
  const payload = `${userId}.${Date.now() + days * 86_400_000}`;
  return `${payload}.${await sign(payload)}`;
}

// The signed-in user id, or null for a missing, forged or expired cookie.
export async function verifySession(token: string | undefined): Promise<string | null> {
  if (!token) return null;
  const [id, exp, sig] = token.split(".");
  if (!id || !exp || !sig || Number(exp) < Date.now()) return null;
  const expected = await sign(`${id}.${exp}`);
  if (expected.length !== sig.length) return null;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0 ? id : null;
}
