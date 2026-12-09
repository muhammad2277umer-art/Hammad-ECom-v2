import { db } from "@/lib/db";
import { getSetting, putSetting } from "@/lib/outreach/settings";
import { writeDrafts } from "./draft-writer";

// Vendors waiting for AI drafts. Writing takes up to a couple of minutes per brand,
// so the cron works through the list after it answers, one runner at a time.

const QUEUE = "drafts.queue";
const LOCK = "drafts.lock_until";

export async function queueDrafts(ids: string[]) {
  const queue = (await getSetting<string[]>(QUEUE)) ?? [];
  const next = [...queue, ...ids.filter((id) => !queue.includes(id))];
  await putSetting(QUEUE, next);
  return next.length;
}

export async function draftsWaiting() {
  return ((await getSetting<string[]>(QUEUE)) ?? []).length;
}

// Writes drafts for waiting vendors until the time is up. Returns what it did.
export async function runDraftQueue(stopAt: number) {
  const lock = await getSetting<number>(LOCK);
  if (lock && lock > Date.now()) return { skipped: "another run is writing drafts" };
  await putSetting(LOCK, stopAt + 30_000);
  const done: Record<string, string> = {};
  try {
    // A brand takes up to about two minutes with thinking mode; start one only with time for it.
    while (Date.now() < stopAt - 120_000) {
      const queue = (await getSetting<string[]>(QUEUE)) ?? [];
      const id = queue[0];
      if (!id) break;
      await putSetting(QUEUE, queue.slice(1));
      const v = await db.vendor.findUnique({ where: { id }, select: { id: true } });
      if (!v) continue;
      done[id] = await writeDrafts(id).then(() => "written", (e) => `failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  } finally {
    await putSetting(LOCK, 0);
  }
  return done;
}
