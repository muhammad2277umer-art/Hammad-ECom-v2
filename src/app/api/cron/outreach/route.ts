import { after, NextResponse, type NextRequest } from "next/server";
import { queueDrafts, runDraftQueue } from "@/lib/ai/draft-queue";
import { runQueuedEnrichment } from "@/lib/enrichment/enricher";
import { entityIds } from "@/lib/outreach/entities";
import { markNoReply } from "@/lib/outreach/followups";
import { readNewEmails } from "@/lib/outreach/inbox";
import { processInboxEmail } from "@/lib/outreach/replies";
import { recordCronRun } from "@/lib/outreach/go-live";
import { checkBounceRate } from "@/lib/outreach/pause";
import { sendNext } from "@/lib/outreach/sender";
import { getSetting, putSetting } from "@/lib/outreach/settings";

export const dynamic = "force-dynamic";
// The answer goes back within a minute; AI drafts for freshly searched brands finish afterwards.
export const maxDuration = 300;

// Called every minute (by the Hostinger cron, or any cron service) with
// "Authorization: Bearer CRON_SECRET" or ?secret=CRON_SECRET.
// Sends at most one email per client, checks bounce rates, reads replies
// every 5 minutes, searches websites of vendors waiting for Find contacts, and once
// a day marks silent brands "No reply".
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const given = req.headers.get("authorization")?.replace(/^Bearer /, "") ?? req.nextUrl.searchParams.get("secret");
  if (!secret || given !== secret) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const startedAt = Date.now();
  const now = new Date(startedAt);
  await recordCronRun(now);
  const results: Record<string, unknown> = {};
  const ids = await entityIds();
  for (const entity of ids) {
    try {
      const sent = await sendNext(entity, now);
      const paused = sent?.status === "SENT" ? await checkBounceRate(entity, now) : false;
      results[entity] = sent ? { id: sent.id, status: sent.status, to: sent.toEmail, paused } : "nothing due";
    } catch (err) {
      results[entity] = { error: err instanceof Error ? err.message : String(err) };
    }
  }

  // Replies and bounces from each company's Gmail, every 5 minutes.
  const lastInbox = await getSetting<string>("outreach.inbox_checked_at");
  if (!lastInbox || now.getTime() - Date.parse(lastInbox) >= 4.5 * 60_000) {
    await putSetting("outreach.inbox_checked_at", now.toISOString());
    for (const entity of ids) {
      try {
        results[`${entity}_inbox`] = await readNewEmails(entity, async (m) => void (await processInboxEmail(m)));
      } catch (err) {
        results[`${entity}_inbox`] = { error: err instanceof Error ? err.message : String(err) };
      }
    }
  }

  const today = now.toISOString().slice(0, 10);
  if (now.getUTCHours() >= 6 && (await getSetting<string>("outreach.no_reply_marked_on")) !== today) {
    await putSetting("outreach.no_reply_marked_on", today);
    for (const entity of ids) results[`${entity}_no_reply`] = await markNoReply(entity, now);
  }

  // Website and contact searches for waiting vendors, with what is left of the minute.
  try {
    const { results: searched, draftsFor } = await runQueuedEnrichment(startedAt, 25_000, 55_000);
    if (Object.keys(searched).length) results.enrichment = searched;
    if (draftsFor.length) results.draftsQueued = await queueDrafts(draftsFor);
  } catch (err) {
    results.enrichment = { error: err instanceof Error ? err.message : String(err) };
  }

  // AI drafts for vendors waiting for them, after the answer has gone back.
  after(async () => {
    const written = await runDraftQueue(startedAt + 290_000);
    if (Object.keys(written).length) console.log("drafts", written);
  });
  return NextResponse.json({ results });
}
