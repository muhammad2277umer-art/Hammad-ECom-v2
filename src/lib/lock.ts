import type { Prisma } from "@prisma/client";
import { db } from "./db";

// Runs fn while holding a Postgres lock named by key, so two requests for the same
// thing (a double-clicked button, two open tabs) run one after the other, never together.
// The lock is released when the transaction ends.
export async function withLock<T>(key: string, fn: (tx: Prisma.TransactionClient) => Promise<T>, timeoutMs = 60_000) {
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
      return fn(tx);
    },
    { maxWait: timeoutMs, timeout: timeoutMs },
  );
}

// A short-lived marker that only one request can hold, for work too slow to run
// inside a transaction (sending over SMTP, writing AI drafts). Returns false when
// another request holds it. A claim left behind by a crash expires after ttlMs.
export async function claim(key: string, ttlMs: number) {
  const name = `claim.${key}`;
  return withLock(name, async (tx) => {
    const row = await tx.setting.findUnique({ where: { key: name } });
    if (typeof row?.value === "number" && row.value > Date.now()) return false;
    const until = Date.now() + ttlMs;
    await tx.setting.upsert({ where: { key: name }, update: { value: until }, create: { key: name, value: until } });
    return true;
  }, 15_000);
}

export async function release(key: string) {
  await db.setting.deleteMany({ where: { key: `claim.${key}` } });
}
