// Starting a sync, wherever the tables live (db.ts storeKind). On Supabase it is runSync as it always was. In memory mode the sync
// runs on this server's copy, brought up to the newest one first, and the result is saved to the runtime cache for every other server.
import "server-only";
import { getCache } from "@vercel/functions";
import { LIVE_COPY, memoryStore, saveMemoryStore, storeKind, withSql } from "./db";
import { runSync, type SyncTrigger } from "./sync";

/** One sync at a time across servers: the hourly cron, the daily one and Sync now can land together on different servers. */
const LOCK_KEY = "live:sync-lock";
const LOCK_TTL_S = 15 * 60;
const lockCache = () => getCache({ namespace: "trc-store" });

export async function syncNow(trigger: SyncTrigger, budgetMs?: number): ReturnType<typeof runSync> {
  if (storeKind() === "supabase") return runSync(trigger, budgetMs);
  const held = (await lockCache().get(LOCK_KEY).catch(() => null)) as { at?: string } | null;
  if (held?.at && Date.now() - Date.parse(held.at) < LOCK_TTL_S * 1000) {
    return { ok: true, results: {}, skipped: `a sync started at ${held.at} is still running` };
  }
  await lockCache().set(LOCK_KEY, { at: new Date().toISOString() }, { ttl: LOCK_TTL_S, name: "" });
  try {
    const { sql } = await memoryStore(LIVE_COPY);
    const result = await withSql(sql, () => runSync(trigger, budgetMs, { zoomEventsFromGhl: true }));
    const meta = await saveMemoryStore(LIVE_COPY);
    console.log(`[store] live: saved copy ${meta.id} (${Math.round(meta.bytes / 1024)} KB in ${meta.pieces} piece${meta.pieces === 1 ? "" : "s"})`);
    return result;
  } finally {
    await lockCache().delete(LOCK_KEY).catch(() => {});
  }
}
