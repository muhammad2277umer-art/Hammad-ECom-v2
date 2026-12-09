// One email read from a company inbox, with the checks the reply processor needs.
export type InboxMessage = {
  messageId: string;
  fromEmail: string;
  fromName: string | null;
  subject: string | null;
  textBody: string;
  receivedAt: Date;
  inReplyTo: string | null;
  references: string[];
  headers: Record<string, string>;
};

// Message-IDs of the emails this one answers, without angle brackets.
export function threadIds(m: InboxMessage) {
  return [...new Set([m.inReplyTo, ...m.references].filter((x): x is string => !!x).map((id) => id.trim().replace(/^<|>$/g, "")))];
}

// Only what the sender wrote now: quoted earlier emails are cut off.
export function newText(m: InboxMessage) {
  const first = `\n${m.textBody}`.split(/\r?\n\s*(?:On\s[^\n]{5,200}?(?:\r?\n[^\n]{0,200}?)?wrote:|-{2,}\s*Original Message\s*-{2,}|_{10,})/i)[0] ?? "";
  return first
    .split(/\r?\n/)
    .filter((l) => !l.trimStart().startsWith(">"))
    .join("\n")
    .trim();
}

export function isBounce(m: InboxMessage) {
  const local = m.fromEmail.split("@")[0].toLowerCase();
  return (
    ["mailer-daemon", "postmaster"].includes(local) ||
    (m.headers["content-type"] ?? "").toLowerCase().includes("report-type=delivery-status") ||
    /delivery status notification|undeliver|returned mail|delivery (has )?failed|mail delivery failed/i.test(m.subject ?? "")
  );
}

// Out-of-office and other replies sent by software, not a person.
export function isAutoReply(m: InboxMessage) {
  const auto = (m.headers["auto-submitted"] ?? "").toLowerCase();
  return (
    (auto !== "" && auto !== "no") ||
    "x-autoreply" in m.headers ||
    "x-autorespond" in m.headers ||
    /automatic reply|auto[\s-]?reply|out of (the )?office|away from (the )?office/i.test(m.subject ?? "")
  );
}

const normalizeEmail = (v: string) => {
  const e = v.trim().replace(/^mailto:/i, "").toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
};

// Addresses a bounce says could not be reached.
export function failedRecipients(m: InboxMessage) {
  const found = [...m.textBody.matchAll(/(?:Final|Original)-Recipient:\s*rfc822;\s*<?([^\s>]+@[^\s>]+)>?/gi)].map((x) => x[1]);
  const header = (m.headers["x-failed-recipients"] ?? "").split(/[,\s]+/);
  return [...new Set([...header, ...found].map(normalizeEmail).filter((x): x is string => !!x))];
}

// Message-IDs quoted in the body; bounces include the original email's headers.
export function quotedMessageIds(m: InboxMessage) {
  return [...new Set([...m.textBody.matchAll(/Message-ID:\s*<([^>]+)>/gi)].map((x) => x[1]))];
}
