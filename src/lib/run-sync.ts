// Starting a sync: it runs on this server's copy of the tables, brought up to the newest one first, and the result is saved to the
// runtime cache for every other server (db.ts).
import "server-only";
import { getCache } from "@vercel/functions";
import { LIVE_COPY, memoryStore, saveMemoryStore, withSql } from "./db";
import { readPointer } from "./snapshot";
import { runSync, type SyncTrigger } from "./sync";

/** One sync at a time across servers: the hourly cron, the daily one, the 5-minute payments run and Sync now can land together. */
const LOCK_KEY = "live:sync-lock";
const LOCK_TTL_S = 15 * 60;
/** A full run that finds a payments run going waits for it (it is short) instead of being skipped: the daily report must not miss. */
const WAIT_FOR_PAYMENTS_MS = 4 * 60_000;
const lockCache = () => getCache({ namespace: "trc-store" });
type Lock = { at?: string; trigger?: SyncTrigger };
const heldLock = async () => {
  const l = (await lockCache().get(LOCK_KEY).catch(() => null)) as Lock | null;
  return l?.at && Date.now() - Date.parse(l.at) < LOCK_TTL_S * 1000 ? l : null;
};

export async function syncNow(trigger: SyncTrigger, budgetMs?: number): ReturnType<typeof runSync> {
  const t0 = Date.now();
  let held = await heldLock();
  if (held && trigger !== "payments" && held.trigger === "payments") {
    const until = Date.now() + WAIT_FOR_PAYMENTS_MS;
    while (held?.trigger === "payments" && Date.now() < until) { await new Promise((r) => setTimeout(r, 5_000)); held = await heldLock(); }
  }
  if (held) return { ok: true, results: {}, skipped: `a ${held.trigger ?? "sync"} run started at ${held.at} is still running` };
  await lockCache().set(LOCK_KEY, { at: new Date().toISOString(), trigger } satisfies Lock, { ttl: LOCK_TTL_S, name: "" });
  try {
    const { sql, meta: base } = await memoryStore(LIVE_COPY);
    // The lock is not atomic (two servers can both pass it), so the save below only goes ahead when the cache still names the copy
    // this run started from: a run never writes its tables over a copy another run saved meanwhile. A payments run whose copy can't
    // be checked (cache unreadable) is not saved either: it may be hours old.
    const checkable = async () => readPointer(LIVE_COPY).catch(() => undefined);
    if (trigger === "payments" && (await checkable()) === undefined) return { ok: true, results: {}, skipped: "the runtime cache is unreadable" };
    // time spent waiting for a payments run comes off this run's budget, so it still ends inside the route's limit
    const result = await withSql(sql, () => runSync(trigger, budgetMs === undefined ? undefined : Math.max(60_000, budgetMs - (Date.now() - t0))));
    const now = await checkable();
    if ((now === undefined && trigger === "payments") || (now !== undefined && (now?.id ?? null) !== (base?.id ?? null))) {
      console.error(`[store] live: not saved: the cache names ${now === undefined ? "nothing readable" : `copy ${now?.id ?? "none"}`}, this run started from ${base?.id ?? "none"}`);
      return { ...result, ok: false, skipped: "another run saved a newer copy meanwhile (or the cache was unreadable); this run's result was not saved" };
    }
    const meta = await saveMemoryStore(LIVE_COPY);
    console.log(`[store] live: saved copy ${meta.id} (${Math.round(meta.bytes / 1024)} KB in ${meta.pieces} piece${meta.pieces === 1 ? "" : "s"})`);
    return result;
  } finally {
    await lockCache().delete(LOCK_KEY).catch(() => {});
  }
}
