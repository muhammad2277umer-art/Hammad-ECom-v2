import { DnsLookup, isPrivateAddress } from "./dns";

// Polite fetching of public brand websites: identifies itself, respects robots.txt,
// uses short timeouts, only accepts HTML and never follows a link into a private network.

export const USER_AGENT = "Mozilla/5.0 (compatible; AKZamZamPortal/1.0; +https://www.akzamzam.com)";
const MAX_BYTES = 2_000_000;
const TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 5;

export type Page = { url: string; html: string };

export class PageFetcher {
  private robots = new Map<string, Promise<string[]>>();

  constructor(private dns: DnsLookup, private deadline = Infinity) {}

  // The final URL after redirects and the page HTML, or null.
  async get(url: string): Promise<Page | null> {
    if (!(await this.allowedByRobots(url))) return null;
    const got = await this.request(url);
    if (!got || !got.res.ok) return null;
    const res = got.res;
    const type = (res.headers.get("content-type") ?? "").toLowerCase();
    if (type && !type.includes("html")) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    return { url: got.url, html: await readLimited(res) };
  }

  private async safeHost(url: URL) {
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    const addresses = await this.dns.addresses(url.hostname.replace(/^\[|\]$/g, ""));
    return addresses.length > 0 && !addresses.some(isPrivateAddress);
  }

  private async request(start: string): Promise<{ res: Response; url: string } | null> {
    let url: URL;
    try {
      url = new URL(start);
    } catch {
      return null;
    }
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const left = this.deadline - Date.now();
      if (left < 1000 || !(await this.safeHost(url))) return null;
      let res: Response;
      try {
        res = await fetch(url, {
          headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5" },
          redirect: "manual",
          signal: AbortSignal.timeout(Math.min(TIMEOUT_MS, left)),
          cache: "no-store",
        });
      } catch {
        return null;
      }
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        await res.body?.cancel().catch(() => {});
        try {
          url = new URL(location, url);
        } catch {
          return null;
        }
        continue;
      }
      return { res, url: url.toString() };
    }
    return null;
  }

  private async allowedByRobots(url: string) {
    let p: URL;
    try {
      p = new URL(url);
    } catch {
      return false;
    }
    let rules = this.robots.get(p.origin);
    if (!rules) {
      rules = this.disallowedPaths(p.origin);
      this.robots.set(p.origin, rules);
    }
    const path = p.pathname || "/";
    return !(await rules).some((prefix) => path.startsWith(prefix));
  }

  // The "User-agent: *" group of robots.txt. A missing or unreadable file allows everything.
  private async disallowedPaths(origin: string): Promise<string[]> {
    const got = await this.request(`${origin}/robots.txt`);
    if (!got || !got.res.ok) return [];
    const body = (await readLimited(got.res)).split(/\r?\n|\r/);
    const disallowed: string[] = [];
    let appliesToUs = false;
    for (const raw of body) {
      const line = raw.split("#")[0].trim();
      const i = line.indexOf(":");
      if (i < 0) continue;
      const field = line.slice(0, i).trim().toLowerCase();
      const value = line.slice(i + 1).trim();
      if (field === "user-agent") appliesToUs = value === "*" || value.toLowerCase().includes("akzamzam");
      else if (field === "disallow" && appliesToUs && value) disallowed.push(value);
    }
    return disallowed;
  }
}

async function readLimited(res: Response) {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < MAX_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
    }
  } catch {
    // A cut-off page still has whatever arrived.
  } finally {
    reader.cancel().catch(() => {});
  }
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, MAX_BYTES));
}
