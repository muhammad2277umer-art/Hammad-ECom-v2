import { db } from "../db";
import { entityClient, entityIds, entityName, type Entity } from "./entities";
import { notifyTeam } from "./notify";
import { loadSending, saveSending } from "./settings";

// Bounces are measured over the emails sent in this many days.
export const BOUNCE_WINDOW_DAYS = 7;

export async function recentBounces(entity: Entity, now = new Date()) {
  const client = await entityClient(entity);
  const where = { clientId: client.id, source: "PORTAL" as const, status: "SENT" as const, sentAt: { gte: new Date(now.getTime() - BOUNCE_WINDOW_DAYS * 86_400_000) } };
  const [sent, bounced] = await Promise.all([db.outreachMessage.count({ where }), db.outreachMessage.count({ where: { ...where, bouncedAt: { not: null } } })]);
  return { sent, bounced };
}

// Stops sending at once: by hand for every client, or by itself for one when
// too many recent emails bounce (a high bounce rate gets the Gmail blocked).
// Only an admin switching sending back on restarts it.
export async function emergencyPause(reason: string, entity?: Entity, now = new Date()) {
  for (const e of entity ? [entity] : await entityIds()) {
    const s = await loadSending(e);
    await saveSending(e, { ...s, enabled: false, pausedReason: reason, pausedAt: now.toISOString() });
  }
  await notifyTeam(
    entity ? `Emergency pause: ${await entityName(entity)} sending stopped` : "Emergency pause: all sending stopped",
    `${reason}\nNothing is sent until an admin switches sending on again on Outreach > Sending.`,
    "/outreach/sending",
  );
}

export async function checkBounceRate(entity: Entity, now = new Date()) {
  const s = await loadSending(entity);
  const { sent, bounced } = await recentBounces(entity, now);
  if (!s.enabled || sent < s.bounceCheckAfter || bounced * 100 <= s.maxBounceRatePercent * sent) return false;
  await emergencyPause(
    `${bounced} of the ${sent} emails sent in the last ${BOUNCE_WINDOW_DAYS} days bounced (limit ${s.maxBounceRatePercent}%).`,
    entity,
    now,
  );
  return true;
}
