// The dashboard's tables without a hosted database (Tyler, 2026-12-07: "transition TRC off of Supabase and move it to the actual APIs
// and GHL"). Postgres runs inside the server process (PGlite: Postgres compiled to WebAssembly), built from the same migrations, so
// every view, rule and query the dashboard has is unchanged. Nothing in it is a record of its own: the sync fills it from GHL, Whop,
// Meta, Zoom and the tracker sheet, and a copy (snapshot.ts) is kept in Vercel's runtime cache only so a new server, or the next sync,
// starts from the last one instead of reading every source back to August. Lose the copy and the next sync reads everything again.
//
// The app talks to it with the same postgres.js client it used for Supabase, over a local socket (PGlite's socket server), so not one
// query had to change. No "server-only" import, so the tests can use it.
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import postgres from "postgres";
import { migrations as allMigrations, type Migration } from "./migrations.ts";

export const NUMERIC_AS_NUMBER = { to: 1700, from: [1700], serialize: (x: number) => String(x), parse: (x: string) => Number(x) };

export type MemStore = { sql: postgres.Sql; close: () => Promise<void> };

/** The tables' rows, one JSON array (as text) per table, and the migrations the schema had when they were taken. */
export type TableDump = { migrations: string[]; tables: Record<string, string> };

/** sync_runs is a log: only the newest runs travel with the copy. */
export const SYNC_RUNS_KEPT = 300;

/** An empty store with no schema. */
async function openEmpty(): Promise<MemStore> {
  const pg = await PGlite.create();
  const server = new PGLiteSocketServer({ db: pg, host: "127.0.0.1", port: 0, maxConnections: 1 });
  await server.start();
  const [host, port] = server.getServerConn().split(":");
  const sql = postgres({
    host, port: Number(port), user: "postgres", database: "postgres",
    max: 1, idle_timeout: 0, prepare: false, onnotice: () => {},
    types: { numeric: NUMERIC_AS_NUMBER },
  });
  return {
    sql,
    close: async () => {
      await sql.end({ timeout: 5 }).catch(() => {});
      await server.stop().catch(() => {});
      await pg.close().catch(() => {});
    },
  };
}

async function apply(sql: postgres.Sql, list: Migration[]) {
  await sql`create schema if not exists trc`;
  await sql`create table if not exists trc._migrations (name text primary key, applied_at timestamptz not null default now())`;
  for (const m of list) {
    await sql.begin(async (tx) => {
      await tx.unsafe(m.sql);
      await tx`insert into trc._migrations (name) values (${m.name})`;
    });
  }
}

/** The trc schema's tables (not views), the bookkeeping table left out. */
async function tableNames(sql: postgres.Sql): Promise<string[]> {
  const rows = await sql<{ table_name: string }[]>`
    select table_name from information_schema.tables
    where table_schema = 'trc' and table_type = 'BASE TABLE' and table_name <> '_migrations' order by table_name`;
  return rows.map((r) => r.table_name);
}

const ident = (name: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`unexpected table name ${name}`);
  return name;
};

/** Every table's rows as JSON text, by Postgres itself (so numeric, jsonb and timestamps come back exactly as stored). */
export async function dumpTables(sql: postgres.Sql): Promise<TableDump> {
  const applied = (await sql<{ name: string }[]>`select name from trc._migrations order by name`).map((r) => r.name);
  const tables: Record<string, string> = {};
  for (const t of await tableNames(sql)) {
    const q = t === "sync_runs"
      ? `select coalesce(json_agg(x order by x.id), '[]')::text as j from (select * from trc.sync_runs order by id desc limit ${SYNC_RUNS_KEPT}) x`
      : `select coalesce(json_agg(x), '[]')::text as j from trc.${ident(t)} x`;
    const [row] = await sql.unsafe<{ j: string }[]>(q);
    tables[t] = row!.j;
  }
  return { migrations: applied, tables };
}

/**
 * Loads a dump into a store whose schema is at the dump's migrations, then runs the migrations added since, so a data change a new
 * migration makes (an update, a backfill marker) reaches the rows exactly as it would have reached them in a database.
 */
async function load(sql: postgres.Sql, dump: TableDump) {
  await sql.begin(async (tx) => {
    // foreign keys (zoom_attendees → zoom_instances) are not checked while the copy goes in: it came out of a consistent database
    await tx`set local session_replication_role = replica`;
    const have = new Set(await tableNames(tx as unknown as postgres.Sql));
    for (const [t, json] of Object.entries(dump.tables)) {
      if (!have.has(t) || json === "[]") continue;
      await tx.unsafe(`insert into trc.${ident(t)} select * from json_populate_recordset(null::trc.${ident(t)}, $1::text::json)`, [json]);
    }
  });
  // serial columns carry on after the highest id loaded
  const seqs = await sql<{ table_name: string; column_name: string }[]>`
    select table_name, column_name from information_schema.columns
    where table_schema = 'trc' and column_default like 'nextval(%'`;
  for (const s of seqs) {
    await sql.unsafe(`select setval(pg_get_serial_sequence('trc.${ident(s.table_name)}', '${ident(s.column_name)}'),
      greatest(coalesce((select max(${ident(s.column_name)}) from trc.${ident(s.table_name)}), 0), 1))`);
  }
}

/**
 * A store built from `dump` (or empty when there is none, or when the dump is from a schema this code doesn't have: a rolled-back
 * deploy). `onDiscard` hears why a dump was not used.
 */
export async function openStore(dump: TableDump | null, onDiscard: (why: string) => void = () => {}): Promise<MemStore> {
  const list = await allMigrations();
  const names = list.map((m) => m.name);
  let usable = dump;
  if (dump) {
    const unknown = dump.migrations.filter((m) => !names.includes(m));
    const gap = dump.migrations.some((m, i) => names[i] !== m);
    if (unknown.length || gap) { onDiscard(`its schema (${dump.migrations.at(-1)}) is not this code's`); usable = null; }
  }
  const store = await openEmpty();
  try {
    const done = usable?.migrations.length ?? 0;
    await apply(store.sql, list.slice(0, done));
    if (usable) await load(store.sql, usable);
    await apply(store.sql, list.slice(done));
    return store;
  } catch (err) {
    await store.close();
    throw err;
  }
}
