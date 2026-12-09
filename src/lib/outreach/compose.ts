import type { OutreachMessage } from "@prisma/client";
import { pixelUrl, signedClickUrl, unsubscribeUrl } from "./links";
import type { OutreachProfile, SendingSettings } from "./settings";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// What anti-spam laws ask for: who is sending, a postal address, and a way to stop.
// The first email has no links (better delivery), so it offers reply-to-unsubscribe.
export function footerText(m: Pick<OutreachMessage, "step" | "trackingToken">, s: SendingSettings, p: OutreachProfile) {
  const identity = [p.companyName, s.postalAddress.replace(/\n/g, ", "), s.phone].filter(Boolean).join(" · ");
  const optOut =
    m.step === 0
      ? 'If you would rather not hear from us, simply reply "unsubscribe".'
      : `If you would rather not hear from us, reply "unsubscribe" or open ${unsubscribeUrl(m.trackingToken!)}`;
  return `--\n${identity}\n${optOut}`;
}

// Escaped text with line breaks kept. Body links go through the click tracker; footer links never do.
function toHtml(text: string, token: string | null) {
  const out = esc(text).replace(/https?:\/\/[^\s<]+/gi, (match) => {
    const url = match.replace(/&amp;/g, "&").replace(/&quot;/g, '"');
    const href = token ? signedClickUrl(token, url) : url;
    return `<a href="${esc(href)}">${esc(url)}</a>`;
  });
  return out.replace(/\r?\n/g, "<br>\n");
}

export function composeOutreach(
  m: Pick<OutreachMessage, "step" | "trackingToken" | "messageId" | "subject" | "body" | "toEmail">,
  s: SendingSettings,
  p: OutreachProfile,
  earlierMessageIds: string[],
) {
  const footer = footerText(m, s, p);
  const token = m.trackingToken!;
  const html =
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"></head>` +
    `<body style="font-family: Arial, Helvetica, sans-serif; font-size: 14px; line-height: 1.5; color: #222222;">` +
    `<div>${toHtml(m.body ?? "", token)}</div>` +
    `<p style="margin-top: 24px; font-size: 12px; color: #777777;">${toHtml(footer, null)}</p>` +
    `<img src="${esc(pixelUrl(token))}" width="1" height="1" alt="" style="display: block; border: 0;">` +
    `</body></html>`;
  const ids = earlierMessageIds.map((id) => (id.startsWith("<") ? id : `<${id}>`));
  return {
    from: { name: s.fromName, address: s.fromEmail },
    to: m.toEmail!,
    subject: m.subject ?? "",
    text: `${m.body ?? ""}\n\n${footer}`,
    html,
    messageId: m.messageId!.startsWith("<") ? m.messageId! : `<${m.messageId}>`,
    inReplyTo: ids.at(-1),
    references: ids.length ? ids : undefined,
    headers: {
      "List-Unsubscribe": `<${unsubscribeUrl(token)}>, <mailto:${s.fromEmail}?subject=unsubscribe>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}
