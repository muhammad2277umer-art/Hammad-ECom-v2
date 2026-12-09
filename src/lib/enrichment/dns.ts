import { promises as dns } from "node:dns";
import net from "node:net";

// DNS checks that discard dead domains before fetching or emailing them. Cached per run.
export class DnsLookup {
  private hosts = new Map<string, Promise<string[]>>();
  private mail = new Map<string, Promise<boolean>>();

  addresses(host: string): Promise<string[]> {
    if (net.isIP(host)) return Promise.resolve([host]);
    let p = this.hosts.get(host);
    if (!p) {
      p = Promise.all([dns.resolve4(host).catch(() => []), dns.resolve6(host).catch(() => [])]).then(([a, b]) => [...a, ...b]);
      this.hosts.set(host, p);
    }
    return p;
  }

  async hostResolves(host: string) {
    return (await this.addresses(host)).length > 0;
  }

  // True when the domain publishes a real mail server. A "null MX" (".") refuses all mail.
  acceptsMail(domain: string): Promise<boolean> {
    let p = this.mail.get(domain);
    if (!p) {
      p = dns.resolveMx(domain).then((r) => r.some((x) => x.exchange !== "" && x.exchange !== "."), () => false);
      this.mail.set(domain, p);
    }
    return p;
  }
}

// Loopback, private, link-local and similar ranges a public brand site never uses.
export function isPrivateAddress(ip: string) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith("::ffff:")) return isPrivateAddress(v.slice(7));
  return v === "::" || v === "::1" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80");
}
