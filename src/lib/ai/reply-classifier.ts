import type { ReplyIntent } from "@prisma/client";
import { entityForTier } from "../outreach/entities";
import { loadProfile } from "../outreach/settings";
import { AiRequestFailed, aiJson } from "./deepseek";

const INTENTS: Record<string, ReplyIntent> = {
  positive: "POSITIVE",
  question: "QUESTION",
  referral: "REFERRAL",
  not_interested: "NOT_INTERESTED",
  unsubscribe: "UNSUBSCRIBE",
  out_of_office: "OUT_OF_OFFICE",
};

// Asks DeepSeek what a brand's reply means and for a one-line summary.
export async function classifyReply(replyText: string, ourSubject: string | null, vendor: { id: string; name: string; tier: string | null } | null) {
  const company = (await loadProfile(entityForTier(vendor?.tier) ?? "akzamzam")).companyName || "our company";
  const system = `${company} emailed a brand asking to open a direct wholesale account or to be pointed to its authorized distributor.
Read the brand's reply and pick exactly one intent:
- "positive": open to working with us, sends a catalog, price list, application or asks to set up an account.
- "question": asks us something before deciding (who we are, where we sell, volumes, documents).
- "referral": does not sell direct but names a distributor, wholesaler or another person to contact.
- "not_interested": declines, is not taking new accounts, or does not sell to resellers.
- "unsubscribe": asks us to stop emailing or to be removed.
- "out_of_office": an automatic away or holiday message.
Also write a summary of at most 20 words in English, naming any distributor, person or email address the reply mentions.
Answer with a JSON object only: {"intent": "...", "summary": "..."}`;
  const user = [vendor ? `Brand: ${vendor.name}` : null, ourSubject ? `Our email's subject: ${ourSubject}` : null, `Their reply:\n${replyText.slice(0, 3000)}`]
    .filter(Boolean)
    .join("\n");
  const answer = await aiJson([{ role: "system", content: system }, { role: "user", content: user }], "reply", { vendorId: vendor?.id });
  const intent = INTENTS[String(answer.intent ?? "")];
  if (!intent) throw new AiRequestFailed("DeepSeek answered with an unknown reply type.");
  const summary = String(answer.summary ?? "").replace(/\s+/g, " ").trim().slice(0, 250);
  return { intent, summary: summary || null };
}

export const REPLY_INTENT_LABELS: Record<ReplyIntent, string> = {
  POSITIVE: "Interested",
  QUESTION: "Question",
  REFERRAL: "Referred to distributor",
  NOT_INTERESTED: "Not interested",
  UNSUBSCRIBE: "Unsubscribe",
  OUT_OF_OFFICE: "Out of office",
};

export const needsAPerson = (i: ReplyIntent | null) => i === null || ["POSITIVE", "QUESTION", "REFERRAL"].includes(i);
