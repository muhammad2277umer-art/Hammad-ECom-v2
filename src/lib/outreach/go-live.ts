import type { OutreachStatus } from "@prisma/client";
import { db } from "../db";
import { entityClient, isTestMode, listEntities, sendingMailbox } from "./entities";
import { getSetting, isPaused, isSendingComplete, loadSending, putSetting } from "./settings";

// The every-minute sending run saves when it last ran, so the app can tell whether
// anything is calling it.
const CRON_KEY = "outreach.cron_last_run_at";
export const recordCronRun = (now: Date) => putSetting(CRON_KEY, now.toISOString());
export async function lastCronRun() {
  const v = await getSetting<string>(CRON_KEY);
  return v ? new Date(v) : null;
}

// Only brands still at these statuses are reset: anything further (a reply, an
// unsubscribe) came from a real person and stays.
const RESETTABLE: OutreachStatus[] = ["NOT_CONTACTED", "CONTACTED", "NO_REPLY"];
const UNDONE = "Test send undone before going live";

// Brands that only ever got test emails: no real email has gone to them yet.
async function testOnlyVendors() {
  const vendors = await db.vendor.findMany({
    where: {
      outreachMessages: { some: { source: "PORTAL", status: "SENT", isTest: true } },
      NOT: { outreachMessages: { some: { source: "PORTAL", status: "SENT", isTest: false } } },
    },
    select: {
      id: true,
      name: true,
      outreachStatus: true,
      client: { select: { name: true } },
      outreachMessages: { where: { source: "PORTAL", status: { in: ["SENT", "QUEUED"] } }, select: { id: true, step: true, status: true, isTest: true, sentAt: true } },
    },
    orderBy: { name: "asc" },
  });
  return vendors.map((v) => ({
    id: v.id,
    name: v.name,
    client: v.client?.name ?? "No client",
    outreachStatus: v.outreachStatus,
    resettable: RESETTABLE.includes(v.outreachStatus),
    testSent: v.outreachMessages.filter((m) => m.status === "SENT").length,
    queuedFollowUps: v.outreachMessages.filter((m) => m.status === "QUEUED" && m.step > 0).length,
  }));
}

export async function goLiveReport() {
  const clients = await Promise.all(
    (await listEntities()).map(async (e) => {
      const [client, s] = await Promise.all([entityClient(e.id), loadSending(e.id)]);
      const [queuedFirst, queuedFollowUps, dueNow] = await Promise.all([
        db.outreachMessage.count({ where: { clientId: e.id, status: "QUEUED", step: 0 } }),
        db.outreachMessage.count({ where: { clientId: e.id, status: "QUEUED", step: { gt: 0 } } }),
        db.outreachMessage.count({ where: { clientId: e.id, status: "QUEUED", OR: [{ scheduledFor: null }, { scheduledFor: { lte: new Date() } }] } }),
      ]);
      return {
        id: e.id,
        name: e.name,
        enabled: s.enabled,
        paused: isPaused(s),
        complete: isSendingComplete(s),
        mailbox: sendingMailbox(client)?.address ?? null,
        queuedFirst,
        queuedFollowUps,
        dueNow,
      };
    }),
  );
  return { testMode: isTestMode(), lastRun: await lastCronRun(), clients, testOnly: await testOnlyVendors() };
}

// Puts brands that only got test emails back where they were before testing.
// requeue: true puts each brand's first email back in the queue, to go out for real;
// false cancels it.
export async function undoTestSends(requeue: boolean) {
  const vendors = (await testOnlyVendors()).filter((v) => v.resettable);
  for (const v of vendors) {
    await db.$transaction(async (tx) => {
      const msgs = await tx.outreachMessage.findMany({
        where: { vendorId: v.id, source: "PORTAL", status: { in: ["SENT", "QUEUED"] } },
        orderBy: { createdAt: "desc" },
      });
      // Real queued first emails (not yet sent) stay as they are.
      const firstTest = msgs.find((m) => m.step === 0 && m.status === "SENT" && m.isTest);
      const realQueuedFirst = msgs.some((m) => m.step === 0 && m.status === "QUEUED");
      for (const m of msgs) {
        if (m.step === 0 && m.status === "QUEUED") continue;
        if (requeue && !realQueuedFirst && m.id === firstTest?.id) {
          await tx.outreachMessage.update({
            where: { id: m.id },
            data: { status: "QUEUED", isTest: false, sentAt: null, scheduledFor: null, openedAt: null, clickedAt: null, failureReason: null },
          });
        } else {
          await tx.outreachMessage.update({ where: { id: m.id }, data: { status: "CANCELLED", failureReason: UNDONE } });
        }
      }
      const vendor = await tx.vendor.findUniqueOrThrow({ where: { id: v.id } });
      const contactedByEmail = vendor.lastContactedAt && vendor.lastEmailedAt && vendor.lastContactedAt.getTime() === vendor.lastEmailedAt.getTime();
      await tx.vendor.update({
        where: { id: v.id },
        data: {
          outreachStatus: "NOT_CONTACTED",
          firstEmailedAt: null,
          lastEmailedAt: null,
          ...(contactedByEmail ? { lastContactedAt: null } : {}),
          ...(vendor.status === "EMAILED" ? { status: "UNTOUCHED" } : {}),
        },
      });
    });
  }
  return vendors.length;
}
