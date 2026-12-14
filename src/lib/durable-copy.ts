// The store's copy in Supabase, beside the runtime cache (snapshot.ts). The runtime cache is a cache: on 2026-12-14 Vercel dropped
// one piece of the copy and the dashboard was empty for an hour and a half while a full sync read every source again. Tyler chose
// Supabase (the project kept for reuse) to hold the copy durably. It holds only the copy: one row per copy name, replaced on every
// save; the dashboard's data still comes from the APIs and GHL. The runtime cache stays the fast path; this is read only when the
// cache's copy is gone or incomplete.
import "server-only";
import postgres from "postgres";
import type { SnapshotMeta } from "./snapshot";

const TABLE = "trc_dash.store_copies";

let client: postgres.Sql | null | undefined;
let ensured = false;

/** The Supabase connection the Vercel integration set (POSTGRES_URL), or null where there is none (local runs). */
function db(): postgres.Sql | null {
  if (client !== undefined) return client;
  const url = process.env.POSTGRES_URL?.trim() || process.env.POSTGRES_URL_NON_POOLING?.trim();
  // prepare: false for Supabase's transaction pooler; one connection, closed when idle
  client = url ? postgres(url, { max: 1, prepare: false, idle_timeout: 20, connect_timeout: 10, onnotice: () => {} }) : null;
  return client;
}

async function ensure(sql: postgres.Sql): Promise<void> {
  if (ensured) return;
  await sql.unsafe(`create schema if not exists trc_dash`);
  await sql.unsafe(`create table if not exists ${TABLE} (
    name text primary key,
    id text not null,
    meta jsonb not null,
    data text not null,
    saved_at timestamptz not null default now()
  )`);
  ensured = true;
}

/** Keeps `zipped` (the copy as snapshot.ts writes it: gzipped JSON, base64) as the durable copy of `name`. */
export async function writeDurable(name: string, meta: SnapshotMeta, zipped: string): Promise<boolean> {
  const sql = db();
  if (!sql) return false;
  await ensure(sql);
  await sql`
    insert into trc_dash.store_copies (name, id, meta, data, saved_at)
    values (${name}, ${meta.id}, ${sql.json(meta as unknown as postgres.JSONValue)}, ${zipped}, now())
    on conflict (name) do update set id = excluded.id, meta = excluded.meta, data = excluded.data, saved_at = excluded.saved_at`;
  return true;
}

/** The durable copy of `name`, or null when there is none (or no Supabase connection). Throws when Supabase can't be read. */
export async function readDurable(name: string): Promise<{ meta: SnapshotMeta; zipped: string } | null> {
  const sql = db();
  if (!sql) return null;
  await ensure(sql);
  const [row] = await sql<Array<{ meta: SnapshotMeta; data: string }>>`select meta, data from trc_dash.store_copies where name = ${name}`;
  return row ? { meta: row.meta, zipped: row.data } : null;
}
