import "server-only";
import { db } from "@/lib/db";
import { encrypt } from "@/lib/crypto";
import { adapterFor } from "@/lib/mail";
import { GMAIL_SERVERS } from "@/lib/mail/google";
import * as wf from "@/lib/workflow";

// Saves (or updates) a client's mailbox after "Sign in with Google", then checks it connects.
export async function saveGoogleMailbox(clientId: string, email: string, refreshToken: string) {
  const client = await db.client.findUnique({ where: { id: clientId } });
  if (!client) throw new Error("That client no longer exists.");
  const existing = await db.mailbox.findUnique({ where: { address: email } });
  if (existing && existing.clientId !== clientId) {
    throw new Error(`${email} is already connected to another client. Remove it there first.`);
  }
  const data = {
    provider: "IMAP" as const,
    ...GMAIL_SERVERS,
    username: null,
    oauthRefreshEnc: encrypt(refreshToken),
    lastError: null,
  };
  const mailbox = existing
    ? await db.mailbox.update({ where: { id: existing.id }, data })
    : await db.mailbox.create({ data: { clientId, address: email, ...data } });
  try {
    await adapterFor(mailbox).test(mailbox);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db.mailbox.update({ where: { id: mailbox.id }, data: { lastError: message } });
    throw new Error(`Signed in with Google, but connecting to ${email} failed: ${message}`);
  }
  const { imported } = await wf.syncMailbox(mailbox.id);
  return { mailbox, message: `${email} connected with Google, ${imported} messages imported` };
}
