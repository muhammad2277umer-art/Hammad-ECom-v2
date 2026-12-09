import type { Confidence, Prisma, VendorContact } from "@prisma/client";
import { canWriteAutomatically, writeDrafts } from "@/lib/ai/draft-writer";
import { db } from "@/lib/db";
import { bestEmail, nameAppearsIn, nameKey } from "@/lib/outreach/contacts";
import { countryFromDomain } from "@/lib/outreach/countries";
import { suppressedSet } from "@/lib/outreach/vendor";
import { normalizeEmail, normalizePhone } from "./contacts";
import { crawl } from "./crawler";
import { DnsLookup } from "./dns";
import { extract } from "./extractor";
import { PageFetcher } from "./fetcher";
import { description, mainText } from "./html";
import { networkOf, type SocialNetwork } from "./social";
import { domain as urlDomain, host as urlHost, registrableDomain, withScheme } from "./url";
import { mainWebsite } from "./sync";
import { findWebsite } from "./website-finder";

// The automatic search for one vendor: find the website when it is missing, read its
// contact pages, save what is published there, grade every email and decide whether
// the vendor is ready or needs a person. Saved values are never overwritten; new
// findings are only added.

const ABOUT_TEXT_LIMIT = 4000;
// Shown, never sent to, when the website publishes no address.
export const GUESSED_MAILBOXES = ["info", "sales"];
export const SEARCHING_NOTE = "Searching the website now…";
const ERROR_NOTE = "The search stopped because of an error. Try again later.";

type Vendor = Prisma.VendorGetPayload<{ include: { contacts: true; category: true } }>;

// Tests pass their own DNS and fetcher; real runs use the network.
export type Deps = { dns?: DnsLookup; fetcher?: PageFetcher };

class Run {
  dns: DnsLookup;
  fetcher: PageFetcher;
  constructor(public v: Vendor, public deadline: number, deps: Deps = {}) {
    this.dns = deps.dns ?? new DnsLookup();
    this.fetcher = deps.fetcher ?? new PageFetcher(this.dns, deadline);
  }

  async reload() {
    this.v = await db.vendor.findUniqueOrThrow({ where: { id: this.v.id }, include: { contacts: true, category: true } });
  }

  // Adds a contact unless it is already saved; a saved one only gains a missing source page.
  async addContact(type: "EMAIL" | "PHONE", raw: string, source: "MANUAL" | "WEBSITE" | "GUESSED", sourceUrl?: string) {
    const value = type === "EMAIL" ? normalizeEmail(raw) : normalizePhone(raw, this.v.country);
    if (!value) return;
    const existing = this.v.contacts.find((c) => c.type === type && c.value === value);
    if (existing) {
      if (sourceUrl && !existing.sourceUrl) {
        Object.assign(existing, await db.vendorContact.update({ where: { id: existing.id }, data: { sourceUrl } }));
      }
      return;
    }
    const created = await db.vendorContact.upsert({
      where: { vendorId_type_value: { vendorId: this.v.id, type, value } },
      update: {},
      create: { vendorId: this.v.id, type, value, source, sourceUrl: sourceUrl ?? null },
    });
    this.v.contacts.push(created);
    // The Contact tab lists the vendor's own emails and phones; guesses stay on the Outreach tab.
    if (source !== "GUESSED") {
      const list = type === "EMAIL" ? this.v.emails : this.v.phones;
      const same = (x: string) => (type === "EMAIL" ? normalizeEmail(x) : normalizePhone(x, this.v.country)) === value;
      if (!list.some(same)) {
        list.push(value);
        await db.vendor.update({ where: { id: this.v.id }, data: type === "EMAIL" ? { emails: this.v.emails } : { phones: this.v.phones } });
      }
    }
  }

  emails() {
    return this.v.contacts.filter((c) => c.type === "EMAIL");
  }
}

const siteOf = (v: Vendor) => mainWebsite(v.websites);

async function claimDomain(vendorId: string, domain: string | null) {
  if (!domain) return null;
  const taken = await db.vendor.findFirst({ where: { domain, NOT: { id: vendorId } }, select: { id: true } });
  return taken ? null : domain;
}

export async function enrich(vendorId: string, deadline = Date.now() + 240_000, deps: Deps = {}) {
  const run = new Run(await db.vendor.findUniqueOrThrow({ where: { id: vendorId }, include: { contacts: true, category: true } }), deadline, deps);
  let v = run.v;

  // Emails and phones typed into the vendor form become graded contacts too.
  for (const e of v.emails) await run.addContact("EMAIL", e, "MANUAL");
  for (const p of v.phones) await run.addContact("PHONE", p, "MANUAL");

  let website = siteOf(v);
  if (!website) {
    website = await findWebsite(
      { name: v.name, country: v.country, category: v.category?.name ?? null, emails: run.emails().map((c) => c.value) },
      run.dns, run.fetcher, deadline,
    );
    if (website) await db.vendor.update({ where: { id: v.id }, data: { websites: [website, ...v.websites] } });
  }
  if (website && !v.domain) {
    const domain = await claimDomain(v.id, urlDomain(website));
    if (domain) {
      await db.vendor.update({
        where: { id: v.id },
        // A country domain ending ("brand.co.uk") says where the brand is.
        data: { domain, ...(v.country ? {} : { country: countryFromDomain(domain) }) },
      });
    }
  }
  await run.reload();
  v = run.v;

  const pages = website ? await crawl(run.fetcher, withScheme(website)!) : [];
  const linksPerPage: string[][] = [];
  let aboutText = v.aboutText;
  for (const page of pages) {
    const found = extract(page.html, v.country, page.kind === "contact");
    for (const email of found.emails) await run.addContact("EMAIL", email, "WEBSITE", page.url);
    for (const phone of found.phones) await run.addContact("PHONE", phone, "WEBSITE", page.url);
    if (page.kind === "about" && !aboutText) aboutText = mainText(page.html).slice(0, ABOUT_TEXT_LIMIT) || null;
    linksPerPage.push(found.socialLinks);
  }

  const socials = mergeSocials(v.socials, pickSocialLinks(v.name, v.domain, linksPerPage));
  // Without an About page, the home page's own summary still says what the brand sells.
  if (!aboutText && pages.length > 0) {
    const summary = description(pages[0].html);
    if (summary.length >= 40) aboutText = summary.slice(0, ABOUT_TEXT_LIMIT);
  }
  await db.vendor.update({ where: { id: v.id }, data: { socials, aboutText } });
  run.v.socials = socials;

  await guessEmails(run);
  await gradeEmails(run, false);
  await updateStatus(run, pages.length > 0);
}

// Grades emails added by hand and refreshes the status, without searching the web.
export async function refresh(vendorId: string) {
  const run = new Run(await db.vendor.findUniqueOrThrow({ where: { id: vendorId }, include: { contacts: true, category: true } }), Date.now() + 30_000);
  for (const e of run.v.emails) await run.addContact("EMAIL", e, "MANUAL");
  await gradeEmails(run, true);
  await updateStatus(run, null);
}

// One profile per network. Pages also link to stores, customers and partners, so a
// profile named after the brand wins; one without the brand's name only counts when
// every page links it (header or footer).
export function pickSocialLinks(name: string, domain: string | null, linksPerPage: string[][]) {
  const pagesLinking = new Map<string, number>();
  for (const links of linksPerPage) for (const url of new Set(links)) pagesLinking.set(url, (pagesLinking.get(url) ?? 0) + 1);
  const byNetwork = new Map<SocialNetwork, string[]>();
  for (const url of pagesLinking.keys()) {
    const n = networkOf(url)!;
    byNetwork.set(n, [...(byNetwork.get(n) ?? []), url]);
  }
  const picked: string[] = [];
  for (const urls of byNetwork.values()) {
    const named = urls.filter((u) => profileNamesTheBrand(name, domain, u));
    const candidates = named.length ? named : urls.filter((u) => pagesLinking.get(u) === linksPerPage.length);
    const best = candidates.sort((a, b) => pagesLinking.get(b)! - pagesLinking.get(a)!)[0];
    if (best) picked.push(best);
  }
  return picked;
}

// The handle carries the brand's name, or the start of its domain name
// ("vanicream" for Pharmaceutical Specialties at vanicream.com).
function profileNamesTheBrand(name: string, domain: string | null, url: string) {
  let handle = "";
  try {
    handle = decodeURIComponent(new URL(url).pathname);
  } catch {
    return false;
  }
  const label = nameKey((domain ?? "").split(".")[0] ?? "");
  return nameAppearsIn(name, handle) || (label.length >= 5 && nameKey(handle).includes(label.slice(0, 5)));
}

// Adds profiles for networks the vendor has none for yet.
function mergeSocials(existing: string[], found: string[]) {
  const have = new Set(existing.map((u) => networkOf(u)).filter(Boolean));
  const out = [...existing];
  for (const url of found) {
    const n = networkOf(url);
    if (n && !have.has(n)) {
      out.push(url);
      have.add(n);
    }
  }
  return out;
}

// With no address anywhere, common mailboxes at the vendor's domain give the team
// something to try; they stay Unverified and are never sent to until a person picks
// one. Once a real address turns up, the guesses go.
async function guessEmails(run: Run) {
  const emails = run.emails();
  if (emails.some((e) => e.source !== "GUESSED")) {
    const guessed = emails.filter((e) => e.source === "GUESSED").map((e) => e.id);
    if (guessed.length) {
      await db.vendorContact.deleteMany({ where: { id: { in: guessed } } });
      run.v.contacts = run.v.contacts.filter((c) => !guessed.includes(c.id));
    }
    return;
  }
  const domain = run.v.domain;
  if (emails.length > 0 || !domain || !(await run.dns.acceptsMail(domain))) return;
  for (const box of GUESSED_MAILBOXES) await run.addContact("EMAIL", `${box}@${domain}`, "GUESSED");
}

// Grades an email without sending anything: the mail server of its domain and where it
// was published. A site may also list a sister brand's or an agency's address; only its
// own earns High.
async function confidence(run: Run, c: VendorContact): Promise<Confidence> {
  if (c.source === "GUESSED") return "UNVERIFIED";
  const emailDomain = c.value.split("@")[1] ?? "";
  if (!(await run.dns.acceptsMail(emailDomain))) return "LOW";
  const brand = run.v.domain ? registrableDomain(run.v.domain) : null;
  const isOwn = (h: string | null) => !!brand && !!h && registrableDomain(h) === brand;
  return isOwn(urlHost(c.sourceUrl)) && isOwn(emailDomain) ? "HIGH" : "MEDIUM";
}

async function gradeEmails(run: Run, onlyUnchecked: boolean) {
  const now = new Date();
  for (const c of run.emails()) {
    if (onlyUnchecked && c.checkedAt) continue;
    Object.assign(c, await db.vendorContact.update({ where: { id: c.id }, data: { confidence: await confidence(run, c), checkedAt: now } }));
  }
}

// websiteOpened is null when the website was not visited in this run.
async function updateStatus(run: Run, websiteOpened: boolean | null) {
  const v = run.v;
  const emails = run.emails();
  const suppressed = await suppressedSet(emails.map((e) => e.value));
  const ready = bestEmail(v, v.contacts, suppressed) !== null;
  const passedMailCheck = emails.some((e) => e.confidence === "HIGH" || e.confidence === "MEDIUM");
  const note = ready ? null
    : passedMailCheck ? "Only no-reply, legal, privacy or hiring addresses were found, or the address is on the Do Not Contact list. Add a sales or info email."
    : !siteOf(v) ? "No website found. Add the website and press Find contacts to search again."
    : websiteOpened === false ? "The website could not be opened. Check the address, or add an email by hand."
    : emails.length > 0 && emails.every((e) => e.source === "GUESSED") ? `No email is published on the website. Guessed addresses are listed as Unverified: press "Use this email" only if you trust one.`
    : emails.length === 0 ? "No email found on the website. Add one by hand if you know it."
    : "The saved emails failed the mail-server check. Add a different email.";
  await db.vendor.update({
    where: { id: v.id },
    data: { enrichmentStatus: ready ? "READY" : "NEEDS_REVIEW", enrichmentNote: note, enrichedAt: new Date() },
  });
}

// ---- Queue ----

// Marks vendors as waiting; the cron (or the button's background task) runs the search.
export async function queueEnrichment(ids: string[]) {
  await db.vendor.updateMany({ where: { id: { in: ids } }, data: { enrichmentStatus: "QUEUED", enrichmentNote: null } });
}

// Takes one waiting vendor so that two runs never search the same one.
async function claim(id: string) {
  const r = await db.vendor.updateMany({ where: { id, enrichmentStatus: "QUEUED" }, data: { enrichmentStatus: "PENDING", enrichmentNote: SEARCHING_NOTE } });
  return r.count === 1;
}

// Whether the vendor should get AI drafts now: it turned out ready, has never had
// drafts, and its company's outreach profile allows automatic writing.
export async function wantsDrafts(id: string) {
  const v = await db.vendor.findUniqueOrThrow({ where: { id }, include: { _count: { select: { drafts: true } } } });
  return !!v.tier && v.enrichmentStatus === "READY" && v.outreachStatus === "NOT_CONTACTED" && v._count.drafts === 0 && (await canWriteAutomatically(v.tier));
}

// Runs the search for one vendor (taking it from the queue first). A failed search
// leaves a vendor that already has a usable email ready.
export async function runEnrichment(id: string, deadline?: number): Promise<"done" | "failed" | "skipped"> {
  if (!(await claim(id))) return "skipped";
  try {
    await enrich(id, deadline);
    return "done";
  } catch (err) {
    console.error(`Contact search for vendor ${id} failed`, err);
    const v = await db.vendor.findUniqueOrThrow({ where: { id }, include: { contacts: true } });
    const ready = bestEmail(v, v.contacts, await suppressedSet(v.contacts.map((c) => c.value))) !== null;
    await db.vendor.update({ where: { id }, data: { enrichmentStatus: ready ? "READY" : "NEEDS_REVIEW", enrichmentNote: ready ? null : ERROR_NOTE } });
    return "failed";
  }
}

// Search, then drafts when wanted. Used by the button's background task.
export async function enrichAndDraft(id: string, deadline?: number) {
  const result = await runEnrichment(id, deadline);
  if (result === "done" && (await wantsDrafts(id))) await writeDrafts(id);
  return result;
}

// Called by the cron: searches waiting vendors one after another while time allows,
// and puts back searches that were cut off. Returns the vendors that now want drafts.
export async function runQueuedEnrichment(startedAt: number, stopStartingAfterMs: number, finishByMs: number) {
  await db.vendor.updateMany({
    where: { enrichmentStatus: "PENDING", enrichmentNote: SEARCHING_NOTE, updatedAt: { lt: new Date(Date.now() - 10 * 60_000) } },
    data: { enrichmentStatus: "QUEUED", enrichmentNote: null },
  });
  const results: Record<string, string> = {};
  const draftsFor: string[] = [];
  while (Date.now() - startedAt < stopStartingAfterMs) {
    const next = await db.vendor.findFirst({ where: { enrichmentStatus: "QUEUED" }, orderBy: { updatedAt: "asc" }, select: { id: true } });
    if (!next) break;
    results[next.id] = await runEnrichment(next.id, startedAt + finishByMs);
    if (results[next.id] === "done" && (await wantsDrafts(next.id))) draftsFor.push(next.id);
  }
  return { results, draftsFor };
}

