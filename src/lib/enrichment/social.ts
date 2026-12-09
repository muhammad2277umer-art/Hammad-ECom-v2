import { host as urlHost, withScheme } from "./url";

// Profiles stored in a vendor's social links. Marketplaces and link pages are
// included so they are never mistaken for the brand's own website.
export type SocialNetwork = "instagram" | "facebook" | "linkedin" | "tiktok" | "x" | "youtube" | "pinterest" | "linktree" | "amazon";

const HOSTS: [string, SocialNetwork][] = [
  ["instagram.com", "instagram"], ["instagr.am", "instagram"], ["facebook.com", "facebook"], ["fb.com", "facebook"],
  ["linkedin.com", "linkedin"], ["tiktok.com", "tiktok"], ["x.com", "x"], ["twitter.com", "x"],
  ["youtube.com", "youtube"], ["youtu.be", "youtube"], ["pinterest.com", "pinterest"], ["pin.it", "pinterest"],
  ["linktr.ee", "linktree"],
];

export function networkOf(url: string | null | undefined): SocialNetwork | null {
  const h = urlHost(url);
  if (!h) return null;
  if (/(^|\.)amazon\.[a-z.]+$/.test(h) || h === "amzn.to" || h === "amzn.com") return "amazon";
  for (const [known, network] of HOSTS) if (h === known || h.endsWith(`.${known}`)) return network;
  return null;
}

// The network itself, not one of its help, developer or short-link hosts.
function isMainHost(network: SocialNetwork, h: string) {
  if (network === "amazon") return /^(www\.)?amazon\.[a-z.]+$/.test(h);
  const base = HOSTS.find(([known, n]) => n === network && (h === known || h.endsWith(`.${known}`)))?.[0];
  if (!base || base === "youtu.be" || base === "pin.it") return false;
  const sub = h.slice(0, h.length - base.length).replace(/\.$/, "");
  return sub === "" || ["www", "m", "mobile", "web"].includes(sub) || /^[a-z]{2}$/.test(sub);
}

const FB_NOT = ["login", "login.php", "sharer", "sharer.php", "share", "share.php", "dialog", "ads", "policies", "privacy", "help", "legal", "terms", "plugins", "tr", "watch", "groups", "hashtag", "photo.php", "permalink.php", "story.php", "events", "business", "marketplace", "reel", "videos"];
const IG_NOT = ["p", "reel", "reels", "explore", "accounts", "stories", "tv", "legal", "about", "direct", "developer", "web"];
const X_NOT = ["intent", "share", "home", "hashtag", "search", "i", "privacy", "tos", "settings", "login", "explore", "messages", "notifications"];
const YT_NOT = ["watch", "embed", "shorts", "playlist", "results", "redirect", "feed", "t", "about", "yt", "hashtag", "account", "live", "v"];
const PIN_NOT = ["pin", "search", "ideas", "business", "today", "categories", "_"];

// The tidied address of a profile, or null for links that are not one: the network's
// home page, login, share and ads pages, help pages, a single post, a search, a short link.
export function profileUrl(url: string | null | undefined): string | null {
  const network = networkOf(url);
  const full = withScheme(url);
  if (!network || !full) return null;
  let p: URL;
  try {
    p = new URL(full);
  } catch {
    return null;
  }
  const h = p.hostname.toLowerCase();
  if (!isMainHost(network, h)) return null;
  let segments = p.pathname.split("/").filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  let first = (segments[0] ?? "").toLowerCase();
  const second = (segments[1] ?? "").toLowerCase();
  const id = p.searchParams.get("id");

  const isProfile = first !== "" && (() => {
    switch (network) {
      case "facebook": return first === "profile.php" ? !!id : !FB_NOT.includes(first);
      case "instagram": return !IG_NOT.includes(first);
      case "x": return !X_NOT.includes(first) && second !== "status";
      case "youtube": return ["channel", "c", "user"].includes(first) ? second !== "" : !YT_NOT.includes(first);
      case "tiktok": return first.startsWith("@") && second !== "video";
      case "pinterest": return !PIN_NOT.includes(first);
      case "linkedin": return ["company", "in", "showcase", "school"].includes(first) && second !== "";
      case "linktree": return true;
      case "amazon": return segments.some((s) => s.toLowerCase() === "stores");
    }
  })();
  if (!isProfile) return null;

  // Facebook's old "/pg/Brand/about" is the page "/Brand".
  if (network === "facebook" && first === "pg" && second !== "") {
    segments = segments.slice(1);
    first = second;
  }
  const kept =
    network === "amazon" ? segments.length
    : (network === "linkedin" || network === "youtube") && ["company", "in", "showcase", "school", "channel", "c", "user"].includes(first) ? 2
    : network === "facebook" && ["pages", "people"].includes(first) ? 3
    : 1;
  return `https://${h}/${segments.slice(0, kept).join("/")}${first === "profile.php" ? `?id=${id}` : ""}`;
}
