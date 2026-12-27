// A preview reads production's copy and can never write, create or replace anything: not in Supabase, not in the runtime cache.
// Runs the app's own modules against a throwaway Postgres (PGlite) standing in for Supabase, with the runtime cache recorded.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

type Calls = { set: string[]; delete: string[]; get: string[] };
const g = globalThis as unknown as { cacheCalls: Calls };
g.cacheCalls = { set: [], delete: [], get: [] };

// what Next does for the app: "server-only" is empty, imports need no extension; and the runtime cache is a recorder
registerHooks({
  resolve(s, c, next) {
    if (s === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    if (s === "@vercel/functions") {
      const code = `const c = globalThis.cacheCalls; export const getCache = () => ({ get: async (k) => { c.get.push(k); return null; }, set: async (k) => { c.set.push(k); }, delete: async (k) => { c.delete.push(k); } });`;
      return { url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true };
    }
    if (s === "./sync") return { url: `data:text/javascript,${encodeURIComponent("export const runSync = () => { throw new Error('a preview started a sync'); };")}`, shortCircuit: true };
    if (s.startsWith(".") && !/\.(ts|js|json)$/.test(s)) {
      const u = new URL(`${s}.ts`, c.parentURL);
      if (existsSync(fileURLToPath(u))) return next(u.href, c);
    }
    return next(s, c);
  },
});

const was = { env: process.env.VERCEL_ENV, url: process.env.POSTGRES_URL };
let pg: PGlite, server: PGLiteSocketServer;
const table = async () => (await pg.query<{ name: string; id: string; data: string; saved_at: Date }>("select name, id, data, saved_at::text from trc_dash.store_copies order by name")).rows;

before(async () => {
  pg = await PGlite.create();
  server = new PGLiteSocketServer({ db: pg, host: "127.0.0.1", port: 0, maxConnections: 4 });
  await server.start();
  process.env.VERCEL_ENV = "preview";
  process.env.POSTGRES_URL = `postgres://postgres@${server.getServerConn()}/postgres`;
});
after(async () => {
  for (const [k, v] of [["VERCEL_ENV", was.env], ["POSTGRES_URL", was.url]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  await server.stop();
  await pg.close();
  setImmediate(() => process.exit()); // the app keeps its connection open between requests
});

test("with no copy in Supabase a preview says so and creates nothing", async () => {
  const { readDurable } = await import("./durable-copy.ts");
  await assert.rejects(readDurable("live"), /store_copies|does not exist/);
  const { rows } = await pg.query("select 1 from information_schema.schemata where schema_name = 'trc_dash'");
  assert.equal(rows.length, 0);
});

test("a preview reads production's copy, and only that one", async () => {
  const { openStore, dumpTables } = await import("./store.ts");
  const s = await openStore(null);
  await s.sql`insert into trc.calendars (id, name, kind) values ('cal-1', 'Leap Welcome Call', 'onboarding')`;
  const zip = gzipSync(Buffer.from(JSON.stringify(await dumpTables(s.sql)))).toString("base64");
  await s.close();
  await pg.exec("create schema trc_dash; create table trc_dash.store_copies (name text primary key, id text not null, meta jsonb not null, data text not null, saved_at timestamptz not null default now())");
  const meta = (id: string) => JSON.stringify({ id, createdAt: "2026-01-01T00:00:00.000Z", pieces: 1, bytes: 1, rows: {} });
  await pg.query("insert into trc_dash.store_copies (name, id, meta, data) values ('production:live', 'prod', $1, $2), ('preview:live', 'other', $3, 'x')", [meta("prod"), zip, meta("other")]);
  const { memoryStore } = await import("./db.ts");
  const m = await memoryStore("live");
  assert.equal(m.meta?.id, "prod");
  assert.deepEqual([...(await m.sql`select id from trc.calendars`)], [{ id: "cal-1" }]);
  assert.deepEqual(g.cacheCalls.get, []); // the runtime cache isn't used at all
});

test("every function that writes does nothing on a preview", async () => {
  const before = await table();
  const { writeDurable } = await import("./durable-copy.ts");
  const { writeSnapshot } = await import("./snapshot.ts");
  const { saveMemoryStore } = await import("./db.ts");
  const { syncNow } = await import("./run-sync.ts");
  await writeDurable("live", { id: "mine", createdAt: "2099-01-01T00:00:00.000Z", pieces: 1, bytes: 1, rows: {} }, "mine");
  await writeSnapshot("live", { migrations: [], tables: {} });
  assert.equal((await saveMemoryStore("live")).id, "prod");
  for (const t of ["manual", "hourly", "cron", "payments"] as const) assert.match((await syncNow(t)).skipped ?? "", /never syncs/);
  assert.deepEqual(await table(), before);
  assert.deepEqual([g.cacheCalls.set, g.cacheCalls.delete], [[], []]);
});

test("Postgres itself refuses a write inside a preview's transaction", async () => {
  const { readOnly } = await import("./preview-copy.ts");
  const { default: postgres } = await import("postgres");
  const sql = postgres(process.env.POSTGRES_URL!, { max: 1, prepare: false });
  for (const q of ["delete from trc_dash.store_copies", "update trc_dash.store_copies set id = 'x'", "create table trc_dash.other (a int)"]) {
    await assert.rejects(readOnly(sql, (tx) => tx.unsafe(q)), /read-only transaction/);
  }
  await sql.end();
  assert.equal((await table()).length, 2);
});
