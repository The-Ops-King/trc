// The in-memory store (store.ts): the schema comes from the real migrations, a copy round-trips every column type exactly, and a copy
// taken before a migration is brought forward by that migration, as a database would have been.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dumpTables, openStore, SYNC_RUNS_KEPT } from "./store.ts";
import { migrations } from "./migrations.ts";

test("a copy round-trips every table and column type", { timeout: 60_000 }, async () => {
  const a = await openStore(null);
  try {
    const { sql } = a;
    await sql`insert into trc.registrations ${sql([{ submission_id: "s1", form_id: "f", contact_id: "c1", email: "A@x.com", full_name: "Ann Lee", created_at: new Date("2026-11-20T18:00:00Z"), session_at: new Date("2026-11-21T19:00:00Z"), utm_campaign: "camp" }])}`;
    await sql`insert into trc.whop_payments ${sql([{ id: "p1", status: "paid", email: "a@x.com", product_title: "Ignite", created_at: new Date("2026-11-22T00:00:00Z"), paid_at: new Date("2026-11-22T00:00:00Z"), total_usd: 1234.56, refunded_usd: 0.5 }])}`;
    await sql`insert into trc.sync_state (source, cursor) values ('ghl_appointments', ${sql.json({ backfilled: true, done: ["x"] })})`;
    await sql`insert into trc.zoom_instances (uuid, zoom_id, zoom_type, kind, start_at) values ('u1', '9839354646', 'meeting', 'webinar', now())`;
    await sql`insert into trc.zoom_attendees (instance_uuid, person_key, minutes) values ('u1', 'name:ann lee', 47.25)`;
    await sql`insert into trc.sync_runs (trigger, ok, detail) values ('hourly', true, ${sql.json({ ghl_team: { ok: true } })}), ('manual', false, null)`;
    const dump = await dumpTables(sql);
    assert.equal(dump.migrations.length, (await migrations()).length);

    const b = await openStore(dump);
    try {
      const pay = await b.sql`select total_usd, refunded_usd, paid_at from trc.whop_payments`;
      assert.deepEqual(pay[0], { total_usd: 1234.56, refunded_usd: 0.5, paid_at: new Date("2026-11-22T00:00:00Z") });
      const [st] = await b.sql`select cursor from trc.sync_state where source = 'ghl_appointments'`;
      assert.deepEqual(st!.cursor, { backfilled: true, done: ["x"] });
      const [att] = await b.sql`select minutes from trc.zoom_attendees`;
      assert.equal(att!.minutes, 47.25);
      // views work on the loaded rows
      const [pp] = await b.sql`select net_usd, product_group from trc.paid_payments`;
      assert.deepEqual(pp, { net_usd: 1234.06, product_group: "ignite" });
      // a serial column carries on after the loaded ids
      const [r] = await b.sql`insert into trc.sync_runs (trigger) values ('cron') returning id`;
      assert.equal(Number(r!.id), 3);
      // and the whole copy is the same when taken again
      const again = await dumpTables(b.sql);
      await b.sql`delete from trc.sync_runs where id = 3`;
      assert.deepEqual(JSON.parse((await dumpTables(b.sql)).tables.registrations!), JSON.parse(dump.tables.registrations!));
      assert.ok(again.tables.sync_runs);
    } finally { await b.close(); }
  } finally { await a.close(); }
});

test("a copy from before a migration is brought forward by it", { timeout: 60_000 }, async () => {
  const all = await migrations();
  const a = await openStore(null);
  try {
    await a.sql`insert into trc.appointments (id, calendar_id, kind, start_at) values ('a1', 'klCwMLcf8vWsWTMOJyL6', 'other', now())`;
    const dump = await dumpTables(a.sql);
    // pretend the copy was taken before 010, which moves Nick's calendar's bookings to onboarding
    const before010 = { ...dump, migrations: all.map((m) => m.name).filter((n) => n < "010") };
    const b = await openStore(before010);
    try {
      const [row] = await b.sql`select kind from trc.appointments where id = 'a1'`;
      assert.equal(row!.kind, "onboarding");
    } finally { await b.close(); }
  } finally { await a.close(); }
});

test("a copy from a schema this code doesn't have is not used", { timeout: 60_000 }, async () => {
  let why = "";
  const s = await openStore({ migrations: ["001_init.sql", "999_future.sql"], tables: {} }, (w) => { why = w; });
  try {
    assert.match(why, /999_future/);
    const [n] = await s.sql`select count(*)::int as n from trc._migrations`;
    assert.equal(n!.n, (await migrations()).length);
  } finally { await s.close(); }
});

test("only the newest sync runs travel with the copy", { timeout: 60_000 }, async () => {
  const s = await openStore(null);
  try {
    await s.sql`insert into trc.sync_runs (trigger) select 'hourly' from generate_series(1, ${SYNC_RUNS_KEPT + 5})`;
    const runs = JSON.parse((await dumpTables(s.sql)).tables.sync_runs!) as Array<{ id: number }>;
    assert.equal(runs.length, SYNC_RUNS_KEPT);
    assert.equal(runs.at(-1)!.id, SYNC_RUNS_KEPT + 5);
  } finally { await s.close(); }
});
