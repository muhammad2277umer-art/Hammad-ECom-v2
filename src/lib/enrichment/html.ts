// Forgiving helpers for reading real-world HTML, which is often invalid.

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", mdash: "—", ndash: "–",
  rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", copy: "©", reg: "®", trade: "™", middot: "·", bull: "•",
  commat: "@", period: ".", lbrack: "[", rbrack: "]", lpar: "(", rpar: ")", colon: ":",
};

export function decodeEntities(s: string) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

export const squish = (s: string) => s.replace(/\s+/g, " ").trim();

// Readable text with line breaks kept between blocks.
export function text(html: string) {
  let h = html.replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");
  h = h.replace(/<br\s*\/?>|<\/?(p|div|li|ul|ol|h[1-6]|tr|td|table|section|article|main|nav|footer|header|address)\b[^>]*>/gi, "\n");
  // Every other tag becomes a space, so text in neighbouring elements never runs together.
  h = h.replace(/<[^>]+>/g, " ");
  return decodeEntities(h)
    .replace(/[ \t ]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

// The main readable content of a page, without menus, headers and footers.
export function mainText(html: string) {
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const h = main ? main[1] : html;
  return text(h.replace(/<(nav|header|footer|aside|form)\b[^>]*>[\s\S]*?<\/\1>/gi, " "));
}

export function resolve(href: string, pageUrl: string): string | null {
  if (!href || /^(#|javascript:|mailto:|tel:|data:)/i.test(href)) return null;
  try {
    const url = new URL(href, pageUrl);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

// Every link on the page, resolved to an absolute URL.
export function links(html: string, pageUrl: string) {
  const out: { url: string; text: string }[] = [];
  for (const m of html.matchAll(/<a\b[^>]*\bhref\s*=\s*(["'])([\s\S]*?)\1[^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = resolve(decodeEntities(m[2].trim()), pageUrl);
    if (url) out.push({ url, text: squish(text(m[3])) });
  }
  return out;
}

// The content of a meta tag, in either attribute order.
export function metaContent(html: string, attribute: string, value: string): string | null {
  const v = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const a = new RegExp(`<meta\\b[^>]*\\b${attribute}=(["'])${v}\\1[^>]*?\\bcontent=(["'])([\\s\\S]*?)\\2`, "i").exec(html);
  if (a) return a[3];
  const b = new RegExp(`<meta\\b[^>]*?\\bcontent=(["'])([\\s\\S]*?)\\1[^>]*\\b${attribute}=(["'])${v}\\3`, "i").exec(html);
  return b ? b[2] : null;
}

// The page title, plus og:site_name and og:title (JavaScript sites often leave <title> empty).
export function title(html: string) {
  const parts: string[] = [];
  const t = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (t) parts.push(t[1]);
  for (const p of ["og:site_name", "og:title"]) {
    const c = metaContent(html, "property", p);
    if (c) parts.push(c);
  }
  return squish(decodeEntities(parts.join(" ")));
}

// The page's own summary from its description meta tags, or "".
export function description(html: string) {
  for (const [attr, value] of [["name", "description"], ["property", "og:description"]]) {
    const d = squish(decodeEntities(metaContent(html, attr, value) ?? ""));
    if (d) return d;
  }
  return "";
}
