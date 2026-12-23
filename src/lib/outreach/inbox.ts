import { ImapFlow } from "imapflow";
import { simpleParser, type AddressObject } from "mailparser";
import { decrypt } from "../crypto";
import { connectImap } from "../mail/imap";
import { entityClient, sendingMailbox, settingKey, type Entity } from "./entities";
import type { InboxMessage } from "./inbox-message";
import { getSetting, putSetting } from "./settings";

// Reads new emails from a company's Gmail inbox over IMAP. Emails stay unread,
// and the last UID read is remembered, so each email is handled once.
// Small batches keep one cron call inside its time limit; the rest wait for the next run.
export const BATCH_SIZE = 15;
export const FIRST_RUN_DAYS = 14;
const KEPT_HEADERS = ["auto-submitted", "x-autoreply", "x-autorespond", "content-type", "x-failed-recipients"];

const htmlToText = (html: string) =>
  html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, "").replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

const ids = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? v.split(/\s+/) : []).filter(Boolean);

export async function readNewEmails(entity: Entity, handle: (m: InboxMessage) => Promise<void>) {
  const client = await entityClient(entity);
  const mailbox = sendingMailbox(client);
  if (!mailbox?.imapHost) return { read: 0, skipped: "Gmail not connected" };

  const key = settingKey(entity, "inbox");
  let lastUid = Number((await getSetting<{ last_uid?: number }>(key))?.last_uid ?? 0);
  const port = mailbox.imapPort ?? 993;
  const imap = new ImapFlow({
    host: mailbox.imapHost,
    port,
    secure: port === 993,
    auth: { user: mailbox.username || mailbox.address, pass: decrypt(mailbox.passwordEnc!) },
    logger: false,
  });
  await connectImap(imap, mailbox.imapHost);
  let read = 0;
  try {
    const lock = await imap.getMailboxLock("INBOX");
    try {
      const uids = (
        lastUid > 0
          ? await imap.search({ uid: `${lastUid + 1}:*` }, { uid: true })
          : await imap.search({ since: new Date(Date.now() - FIRST_RUN_DAYS * 86_400_000) }, { uid: true })
      ) || [];
      // "UID n:*" always matches the newest email, even one read before.
      const todo = uids.filter((u) => u > lastUid).sort((a, b) => a - b).slice(0, BATCH_SIZE);
      for (const uid of todo) {
        const msg = await imap.fetchOne(String(uid), { source: true }, { uid: true });
        if (msg && msg.source) {
          try {
            await handle(await toInboxMessage(msg.source, uid));
          } catch (err) {
            console.error(`Inbox email ${uid} failed`, err);
          }
        }
        lastUid = uid;
        read++;
        await putSetting(key, { last_uid: lastUid, checked_at: new Date().toISOString() });
      }
      if (!todo.length) await putSetting(key, { last_uid: lastUid, checked_at: new Date().toISOString() });
    } finally {
      lock.release();
    }
  } finally {
    await imap.logout().catch(() => {});
  }
  return { read };
}

export async function toInboxMessage(source: Buffer, uid: number): Promise<InboxMessage> {
  const p = await simpleParser(source);
  const headers: Record<string, string> = {};
  for (const name of KEPT_HEADERS) {
    const line = p.headerLines.find((h) => h.key === name);
    if (line) headers[name] = line.line.slice(line.line.indexOf(":") + 1).trim();
  }
  const from = (p.from as AddressObject | undefined)?.value?.[0];
  let text = p.text ?? (p.html ? htmlToText(p.html) : "");
  // Delivery reports keep the failed address and original Message-ID outside the text part.
  if ((headers["content-type"] ?? "").toLowerCase().includes("multipart/report")) {
    text += `\n\n${source.toString("utf8").split(/\r?\n\r?\n/).slice(1).join("\n\n")}`;
  }
  return {
    messageId: (p.messageId ?? "").replace(/^<|>$/g, "").trim() || `uid-${uid}@inbox`,
    fromEmail: (from?.address ?? "").toLowerCase(),
    fromName: from?.name || null,
    subject: p.subject ?? null,
    textBody: text,
    receivedAt: p.date ?? new Date(),
    inReplyTo: p.inReplyTo ?? null,
    references: ids(p.references),
    headers,
  };
}
