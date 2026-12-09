import type { OutreachStatus } from "@prisma/client";

export const OUTREACH_STATUS_LABELS: Record<OutreachStatus, string> = {
  NOT_CONTACTED: "Not contacted",
  CONTACTED: "Contacted",
  NO_REPLY: "No reply",
  INTERESTED: "Interested",
  REPLIED: "Replied",
  REFERRED: "Referred to distributor",
  NOT_INTERESTED: "Not interested",
  DONE: "Done",
  UNSUBSCRIBED: "Unsubscribed",
  DO_NOT_CONTACT: "Do not contact",
};

export const OUTREACH_STATUS_STYLES: Record<OutreachStatus, string> = {
  NOT_CONTACTED: "bg-slate-100 text-slate-700",
  CONTACTED: "bg-blue-100 text-blue-700",
  NO_REPLY: "bg-slate-200 text-slate-700",
  INTERESTED: "bg-emerald-100 text-emerald-700",
  REPLIED: "bg-indigo-100 text-indigo-700",
  REFERRED: "bg-amber-100 text-amber-800",
  NOT_INTERESTED: "bg-rose-100 text-rose-700",
  DONE: "bg-emerald-200 text-emerald-800",
  UNSUBSCRIBED: "bg-rose-100 text-rose-700",
  DO_NOT_CONTACT: "bg-rose-200 text-rose-800",
};

export const isFinal = (s: OutreachStatus) => ["DONE", "NOT_INTERESTED", "UNSUBSCRIBED", "DO_NOT_CONTACT"].includes(s);
export const stopsFollowUps = (s: OutreachStatus) => isFinal(s) || ["REPLIED", "REFERRED", "INTERESTED"].includes(s);

// Higher is further along. A brand only moves forward, so a later question
// never hides that it already said it is interested.
export const RANK: Record<OutreachStatus, number> = {
  NOT_CONTACTED: 0,
  CONTACTED: 1,
  NO_REPLY: 1,
  REPLIED: 2,
  REFERRED: 3,
  INTERESTED: 4,
  NOT_INTERESTED: 5,
  DONE: 5,
  UNSUBSCRIBED: 5,
  DO_NOT_CONTACT: 5,
};

export function advanced(current: OutreachStatus, next: OutreachStatus): OutreachStatus {
  return !isFinal(current) && RANK[next] > RANK[current] ? next : current;
}
