import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import type postgres from "postgres";
import { dumpTables, openStore, type MemStore } from "./store";
import { readPointer, readSnapshot, writeSnapshot, type SnapshotMeta } from "./snapshot";

/**
 * The dashboard's tables: Postgres inside this server (store.ts), filled from the APIs and GHL, copied between servers through
 * Vercel's runtime cache (snapshot.ts). Until 2026-12-07 they lived in Supabase; Tyler: "transition TRC off of Supabase and move it
 * to the actual APIs and GHL".
 */
export const LIVE_COPY = "live";

type Loaded = { store: MemStore; meta: SnapshotMeta | null; loading?: undefined };
const g = globalThis as unknown as {
  trcSql?: postgres.Sql;
  trcQueue?: Promise<unknown>;
  trcMem?: Map<string, Loaded>;
  trcMemLoading?: Map<string, Promise<Loaded>>;
};
const mem = () => (g.trcMem ??= new Map());
const loadingMap = () => (g.trcMemLoading ??= new Map());

/** Queries in `fn` (and everything it calls, through db()) go to `sql`. */
const scoped = new AsyncLocalStorage<postgres.Sql>();
export function withSql<T>(sql: postgres.Sql, fn: () => Promise<T>): Promise<T> {
  return scoped.run(sql, fn);
}

/**
 * Runs `fn` after every earlier `serial` call on this server has finished. Vercel runs several requests at once on one server
 * (2026-11-12: a burst of Zoom webhooks), and they share the store's one connection, which runs one query at a time. Anything that
 * can run alongside other requests goes through here.
 */
export function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = (g.trcQueue ?? Promise.resolve()).then(fn, fn);
  g.trcQueue = run.catch(() => undefined);
  return run;
}

export function db(): postgres.Sql {
  const s = scoped.getStore();
  if (s) return s;
  const live = mem().get(LIVE_COPY);
  if (!live) throw new Error("the in-memory store is not loaded: call ready() first");
  return live.store.sql;
}

/**
 * The named copy on this server, brought up to the newest one in the runtime cache (one small read when it already is). A server
 * that has none starts from the cache's copy, or empty when the cache has none (the next sync then reads every source). Swapped in
 * between queries (serial), never under one.
 */
export async function memoryStore(name: string): Promise<{ sql: postgres.Sql; meta: SnapshotMeta | null }> {
  const pointer = await readPointer(name).catch((err) => {
    console.error(`[store] ${name}: runtime cache unreadable, using what this server has: ${err instanceof Error ? err.message : String(err)}`);
    return undefined;
  });
  const have = mem().get(name);
  // keep this server's copy when it is the newest, and when the cache has nothing newer to offer (unreadable or emptied)
  if (have && (!pointer || pointer.id === have.meta?.id)) {
    return { sql: have.store.sql, meta: have.meta };
  }
  let p = loadingMap().get(name);
  if (!p) {
    p = (async () => {
      const t0 = Date.now();
      const snap = pointer ? await readSnapshot(name, pointer) : null;
      if (pointer && !snap) console.error(`[store] ${name}: copy ${pointer.id} is missing pieces; starting empty`);
      const store = await openStore(snap?.dump ?? null, (why) => console.error(`[store] ${name}: copy not used: ${why}`));
      const loaded: Loaded = { store, meta: snap?.meta ?? null };
      await serial(async () => {
        const old = mem().get(name);
        mem().set(name, loaded);
        if (old) await old.store.close();
      });
      console.log(`[store] ${name}: loaded ${snap ? `copy ${snap.meta.id} of ${snap.meta.createdAt}` : "empty"} in ${Date.now() - t0} ms`);
      return loaded;
    })().finally(() => loadingMap().delete(name));
    loadingMap().set(name, p);
  }
  const l = await p;
  return { sql: l.store.sql, meta: l.meta };
}

/** Writes this server's copy of `name` to the runtime cache, for every other server and the next sync. */
export async function saveMemoryStore(name: string): Promise<SnapshotMeta> {
  const l = mem().get(name);
  if (!l) throw new Error(`no ${name} store on this server`);
  const dump = await serial(() => dumpTables(l.store.sql));
  const meta = await writeSnapshot(name, dump);
  l.meta = meta;
  return meta;
}

/** Before a request reads db(): the live copy is loaded and current. */
export async function ready(): Promise<void> {
  await memoryStore(LIVE_COPY);
}

/** When the copy this server reads was taken, for the page's footer. */
export function loadedCopy(): SnapshotMeta | null {
  return mem().get(LIVE_COPY)?.meta ?? null;
}
