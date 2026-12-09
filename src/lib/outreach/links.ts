import { createHmac, randomBytes, timingSafeEqual } from "crypto";

// Public links inside outreach emails. They keep the PHP CRM's paths
// (/unsubscribe/{token}, /t/o/{token}.gif, /t/c/{token}) so emails already
// sent keep working once crm.selleredge.agency points here.

export function appUrl() {
  const url = process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");
  return url.replace(/\/+$/, "");
}

export const newToken = () => randomBytes(30).toString("base64url").slice(0, 40);

export const unsubscribeUrl = (token: string) => `${appUrl()}/unsubscribe/${token}`;
export const pixelUrl = (token: string) => `${appUrl()}/t/o/${token}.gif`;

// PHP's http_build_query with RFC 3986 encoding, as Laravel signs it.
const rfc3986 = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

function sign(unsigned: string) {
  // Set TRACKING_SECRET to the PHP app's APP_KEY and links in emails it sent stay valid.
  const key = process.env.TRACKING_SECRET || process.env.APP_SECRET || "";
  return createHmac("sha256", key).update(unsigned).digest("hex");
}

const clickBase = (token: string, url: string) => `${appUrl()}/t/c/${token}?url=${rfc3986(url)}`;

export function signedClickUrl(token: string, url: string) {
  const unsigned = clickBase(token, url);
  return `${unsigned}&signature=${sign(unsigned)}`;
}

export function verifyClick(token: string, url: string, signature: string) {
  const expected = Buffer.from(sign(clickBase(token, url)));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
