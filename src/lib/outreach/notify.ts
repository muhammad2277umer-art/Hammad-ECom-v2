import { smtpTransport } from "../mail/imap";
import { appUrl } from "./links";
import { entityClient, entityIds, isTestMode, sendingMailbox } from "./entities";
import { loadSending, teamAlertEmail } from "./settings";

// A short email to the team's alert address (Settings > Sending), sent from
// whichever company Gmail is connected. Failures never stop the caller.
export async function notifyTeam(subject: string, text: string, path = "/outreach") {
  try {
    const to = await teamAlertEmail();
    if (!to) return;
    const body = `${text}\n\nOpen in the CRM:\n${appUrl()}${path}`;
    if (isTestMode()) {
      console.log(`[team alert, test mode] ${subject}\n${body}`);
      return;
    }
    for (const entity of await entityIds()) {
      const mailbox = sendingMailbox(await entityClient(entity));
      if (!mailbox) continue;
      const s = await loadSending(entity);
      await (await smtpTransport(mailbox)).sendMail({ from: { name: s.fromName || "CRM", address: s.fromEmail || mailbox.address }, to, subject, text: body });
      return;
    }
  } catch (err) {
    console.error("Team alert failed", err);
  }
}
