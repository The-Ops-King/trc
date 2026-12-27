import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import type postgres from "postgres";
import { dumpTables, openStore, type MemStore } from "./store";
import { readDurableSnapshot, readPointer, readSnapshot, writeSnapshot, type SnapshotMeta } from "./snapshot";
import { writeDurable } from "./durable-copy";
import { isPreview } from "./preview-copy";
import { baseFor, keepsLocal, type Base } from "./store-copy-core";

/**
 * The dashboard's tables: Postgres inside this server (store.ts), filled from the APIs and GHL, copied between servers through
 * Vercel's runtime cache (snapshot.ts). Until 2026-12-07 they lived in Supabase; Tyler: "transition TRC off of Supabase and move it
 * to the actual APIs and GHL".
 */
export const LIVE_COPY = "live";

/** `meta`: the copy the tables were loaded from (null when empty). `base`: the cache copy they stand in for (store-copy-core.ts). */
type Loaded = { store: MemStore; meta: SnapshotMeta | null; base: Base; loading?: undefined };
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
export async function memoryStore(name: string): Promise<{ sql: postgres.Sql; meta: SnapshotMeta | null; base: Base }> {
  const pointer = await readPointer(name).catch((err) => {
    console.error(`[store] ${name}: runtime cache unreadable, using what this server has: ${err instanceof Error ? err.message : String(err)}`);
    return undefined;
  });
  const have = mem().get(name);
  // keep this server's copy when it is the newest (or replaces a lost one), and when the cache has nothing newer to offer
  if (have && keepsLocal(have.base, pointer === undefined ? undefined : pointer?.id ?? null)) {
    return { sql: have.store.sql, meta: have.meta, base: have.base };
  }
  let p = loadingMap().get(name);
  if (!p) {
    p = (async () => {
      const t0 = Date.now();
      // a piece that can't be read (the cache threw, or a corrupt piece) falls back to Supabase only when Supabase has that very copy
      let cacheErr: unknown;
      const cached = pointer ? await readSnapshot(name, pointer).catch((err) => { cacheErr = err; return null; }) : null;
      // the runtime cache's copy is gone, incomplete or unreadable: Supabase keeps the newest one saved (durable-copy.ts)
      const durable = cached ? null : await readDurableSnapshot(name);
      if (cacheErr !== undefined && durable?.meta.id !== pointer?.id) throw cacheErr;
      if (pointer && !cached && !isPreview()) console.error(`[store] ${name}: copy ${pointer.id} is ${cacheErr !== undefined ? "unreadable" : "missing pieces"}; ${durable ? `using the Supabase copy ${durable.meta.id} of ${durable.meta.createdAt}` : "no Supabase copy, starting empty until the next full sync rebuilds it"}`);
      const snap = cached ?? durable;
      let discarded = false;
      const store = await openStore(snap?.dump ?? null, (why) => { discarded = true; console.error(`[store] ${name}: copy not used: ${why}`); });
      // a lost copy is stood in for, so this server does not reload it on every request and the next full sync can save over it; a copy
      // this code could not use (another schema) is lost too, so a payments run never saves its empty tables as the copy
      const found = baseFor(pointer === undefined ? undefined : pointer?.id ?? null, cached?.meta.id ?? null, durable?.meta.id ?? null);
      const base: Base = discarded ? { id: pointer === undefined ? found.id : pointer?.id ?? null, lost: true } : found;
      const loaded: Loaded = { store, meta: snap?.meta ?? null, base };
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
  return { sql: l.store.sql, meta: l.meta, base: l.base };
}

/** Writes this server's copy of `name` to the runtime cache, for every other server and the next sync. */
export async function saveMemoryStore(name: string): Promise<SnapshotMeta> {
  const l = mem().get(name);
  if (!l) throw new Error(`no ${name} store on this server`);
  if (isPreview()) { // a preview saves nothing
    if (!l.meta) throw new Error(`a preview has no ${name} copy and saves none`);
    return l.meta;
  }
  const dump = await serial(() => dumpTables(l.store.sql));
  const { meta, zipped } = await writeSnapshot(name, dump);
  l.meta = meta;
  l.base = { id: meta.id, lost: false };
  // the durable copy after the cache's (time-limited): a failure leaves the cache's copy in use and is logged as an error
  await writeDurable(name, meta, zipped).catch((err) => console.error(`[store] ${name}: durable copy not saved: ${err instanceof Error ? err.message : String(err)}`));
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
