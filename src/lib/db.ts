import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import postgres from "postgres";
import { env } from "./env";
import { transactionPoolerUrl } from "./db-url";
import { NUMERIC_AS_NUMBER, dumpTables, openStore, type MemStore } from "./store";
import { readPointer, readSnapshot, writeSnapshot, type SnapshotMeta } from "./snapshot";

/**
 * Where the dashboard's tables live. "memory": Postgres inside this server (store.ts), filled from the APIs, copied between servers
 * through Vercel's runtime cache (snapshot.ts). "supabase": the hosted database the dashboard used until 2026-12. TRC_STORE picks one.
 */
export type StoreKind = "memory" | "supabase";
export const storeKind = (): StoreKind => (process.env.TRC_STORE?.trim() === "memory" ? "memory" : "supabase");

/** The copy the dashboard reads in memory mode, and the one the shadow run (shadow.ts) builds beside Supabase until the switch. */
export const LIVE_COPY = "live", SHADOW_COPY = "shadow";

/** Which pooler the connection uses, for diagnostics (host suffix and port only, never credentials). */
export function poolerMode(): string {
  if (storeKind() === "memory") return "in-memory store";
  try {
    const u = new URL(transactionPoolerUrl(env.databaseUrl()));
    const kind = u.hostname.endsWith(".pooler.supabase.com") ? (u.port === "6543" ? "transaction pooler" : "session pooler") : "direct";
    return `${kind} (port ${u.port || "default"})`;
  } catch {
    return "unknown";
  }
}

type Loaded = { store: MemStore; meta: SnapshotMeta | null; loading?: undefined };
const g = globalThis as unknown as {
  trcSql?: postgres.Sql;
  trcQueue?: Promise<unknown>;
  trcMem?: Map<string, Loaded>;
  trcMemLoading?: Map<string, Promise<Loaded>>;
};
const mem = () => (g.trcMem ??= new Map());
const loadingMap = () => (g.trcMemLoading ??= new Map());

/** Queries in `fn` (and everything it calls, through db()) go to `sql`: the shadow run reads both stores with the same code. */
const scoped = new AsyncLocalStorage<postgres.Sql>();
export function withSql<T>(sql: postgres.Sql, fn: () => Promise<T>): Promise<T> {
  return scoped.run(sql, fn);
}

/**
 * Runs `fn` after every earlier `serial` call on this server has finished. Vercel runs several requests at once on one server
 * (2026-11-12: a burst of Zoom webhooks), and they share the one connection below; queries sent on it at the same time stack up
 * and Supabase's pooler stops answering them. Anything that can run alongside other requests goes through here. The in-memory store
 * runs one query at a time too.
 */
export function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = (g.trcQueue ?? Promise.resolve()).then(fn, fn);
  g.trcQueue = run.catch(() => undefined);
  return run;
}

function supabase(): postgres.Sql {
  if (!g.trcSql) {
    g.trcSql = postgres(transactionPoolerUrl(env.databaseUrl()), {
      prepare: false, // the transaction pooler does not support prepared statements
      // One connection per server instance. A second connection opened alongside the first waited in Supabase's pooler and never
      // answered (2026-11-10: alone each query took milliseconds; together the page hung). One connection runs the page's queries
      // back to back in well under a second.
      max: 1,
      idle_timeout: 20,
      // fail in 10s instead of hanging when the database cannot be reached (the page has 60s in all)
      connect_timeout: 10,
      onnotice: () => {},
      types: { numeric: NUMERIC_AS_NUMBER },
    });
  }
  return g.trcSql;
}

/** The Supabase connection whatever TRC_STORE says: the shadow run compares against it until the switch. */
export const supabaseDb = supabase;

export function db(): postgres.Sql {
  const s = scoped.getStore();
  if (s) return s;
  if (storeKind() === "supabase") return supabase();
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
      // The switch off Supabase: the live store's first copy is the shadow run's, built from the same APIs and checked against
      // Supabase (shadow.ts), so the dashboard doesn't start empty and read every source back to August first.
      const from = pointer ?? (name === LIVE_COPY ? await readPointer(SHADOW_COPY).catch(() => null) : null);
      const snap = from ? await readSnapshot(from === pointer ? name : SHADOW_COPY, from) : null;
      if (from && !snap) console.error(`[store] ${name}: copy ${from.id} is missing pieces; starting empty`);
      const store = await openStore(snap?.dump ?? null, (why) => console.error(`[store] ${name}: copy not used: ${why}`));
      // a copy taken from the shadow is not this store's own: the next save writes the first one
      const loaded: Loaded = { store, meta: from === pointer ? snap?.meta ?? null : null };
      await serial(async () => {
        const old = mem().get(name);
        mem().set(name, loaded);
        if (old) await old.store.close();
      });
      console.log(`[store] ${name}: loaded ${snap ? `${from === pointer ? "" : "the shadow's "}copy ${snap.meta.id} of ${snap.meta.createdAt}` : "empty"} in ${Date.now() - t0} ms`);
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

/** Before a request reads db(): in memory mode, the live copy is loaded and current. Nothing to do on Supabase. */
export async function ready(): Promise<void> {
  if (storeKind() === "memory") await memoryStore(LIVE_COPY);
}

/** When the copy this server reads was taken (memory mode), for the page's footer. */
export function loadedCopy(): SnapshotMeta | null {
  return mem().get(LIVE_COPY)?.meta ?? null;
}
