// The store's copy in Supabase, beside the runtime cache (snapshot.ts). The runtime cache is a cache: on 2026-12-14 Vercel dropped
// one piece of the copy and the dashboard was empty for an hour and a half while a full sync read every source again. Tyler chose
// Supabase (the project kept for reuse) to hold the copy durably. It holds only the copy: one row per environment and copy name,
// replaced on every save; the dashboard's data still comes from the APIs and GHL. The runtime cache stays the fast path; this is read
// only when the cache's copy is gone or incomplete.
//
// Every call has a time limit: on 2026-11-10 Supabase's pooler took connections and never answered, and a call that waits forever
// would hold the sync lock and every page load behind it.
import "server-only";
import postgres from "postgres";
import type { SnapshotMeta } from "./snapshot";
import { isPreview, previewCopy, previewMeta } from "./preview-copy";

const READ_MS = 8_000;
const WRITE_MS = 20_000;

let client: postgres.Sql | null | undefined;
let ensured = false;
let warnedOff = false;

/**
 * Production only: previews share the integration's POSTGRES_URL and must never replace production's copy. VERCEL_ENV unset (a local
 * run with POSTGRES_URL set on purpose) is keyed "local". A preview only reads production's copy (preview-copy.ts), so it has no scope.
 */
function scope(): string | null {
  const e = process.env.VERCEL_ENV;
  return e === undefined ? "local" : e === "production" ? "production" : null;
}

function db(): postgres.Sql | null {
  if (client !== undefined) return client;
  const url = process.env.POSTGRES_URL?.trim();
  // prepare: false for Supabase's transaction pooler; one connection, closed when idle; Postgres itself also stops a long statement
  client = url ? postgres(url, { max: 1, prepare: false, idle_timeout: 20, connect_timeout: 10, onnotice: () => {}, connection: { statement_timeout: WRITE_MS } }) : null;
  return client;
}

/** Runs `fn` with a time limit; on timeout or error the connection is dropped, so the next call opens a fresh one. */
async function limited<T>(ms: number, what: string, fn: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = db()!;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fn(sql),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`Supabase ${what} took over ${ms / 1000} s`)), ms); }),
    ]);
  } catch (err) {
    client = undefined;
    ensured = false;
    void sql.end({ timeout: 0 }).catch(() => {});
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function ensure(sql: postgres.Sql): Promise<void> {
  if (ensured) return;
  const [have] = await sql<Array<{ ok: boolean }>>`select to_regclass('trc_dash.store_copies') is not null as ok`;
  if (!have?.ok) {
    try {
      await sql.unsafe(`create schema if not exists trc_dash`);
      await sql.unsafe(`create table if not exists trc_dash.store_copies (
        name text primary key,
        id text not null,
        meta jsonb not null,
        data text not null,
        saved_at timestamptz not null default now()
      )`);
    } catch (err) {
      // two servers creating it at the same moment: the other one won
      const code = (err as { code?: string }).code;
      if (code !== "23505" && code !== "42P07" && code !== "42P06") throw err;
    }
  }
  ensured = true;
}

/** Whether this deployment keeps a durable copy (production with a Supabase connection). Logs once when it doesn't. */
export function durableOn(): boolean {
  const on = scope() !== null && db() !== null;
  if (!on && !warnedOff) {
    warnedOff = true;
    console.log(`[store] durable copy off here (${scope() === null ? `VERCEL_ENV=${process.env.VERCEL_ENV}` : "no POSTGRES_URL"})`);
  }
  return on;
}

/**
 * Keeps `zipped` (the copy as snapshot.ts writes it: gzipped JSON, base64) as the durable copy of `name`. A copy older than the one
 * already kept is not written (two runs saving at once).
 */
export async function writeDurable(name: string, meta: SnapshotMeta, zipped: string): Promise<void> {
  if (!durableOn()) return;
  const key = `${scope()}:${name}`;
  await limited(WRITE_MS, "write", async (sql) => {
    await ensure(sql);
    await sql`
      insert into trc_dash.store_copies (name, id, meta, data, saved_at)
      values (${key}, ${meta.id}, ${sql.json(meta as unknown as postgres.JSONValue)}, ${zipped}, now())
      on conflict (name) do update set id = excluded.id, meta = excluded.meta, data = excluded.data, saved_at = excluded.saved_at
      where store_copies.meta->>'createdAt' <= excluded.meta->>'createdAt'`;
  });
}

/** The durable copy of `name`, or null when there is none (or none kept here). Throws when Supabase can't be read in time. */
export async function readDurable(name: string): Promise<{ meta: SnapshotMeta; zipped: string } | null> {
  if (isPreview() && db()) return limited(READ_MS, "read", (sql) => previewCopy(sql, name));
  if (!durableOn()) return null;
  const key = `${scope()}:${name}`;
  return limited(READ_MS, "read", async (sql) => {
    await ensure(sql);
    const [row] = await sql<Array<{ meta: SnapshotMeta; data: string }>>`select meta, data from trc_dash.store_copies where name = ${key}`;
    return row ? { meta: row.meta, zipped: row.data } : null;
  });
}

/** On a preview: the id and time of production's newest copy, read only. Null when there is none. Throws when it can't be read in time. */
export async function readPreviewPointer(name: string): Promise<SnapshotMeta | null> {
  if (!isPreview()) throw new Error("only a preview reads the pointer from Supabase");
  if (!db()) return null;
  return limited(READ_MS, "read", (sql) => previewMeta(sql, name));
}
