// Reconciliation against a real Postgres: the welcome-call and high-ticket numbers counted from the popup rows (funnel.ts +
// funnel-sql.ts) equal what the dashboard counted before the popups existed (the aggregate query kept below, frozen as it was on
// 2026-11-30), for every window and host on seeded data. Runs on the in-memory store (store.ts), built from the same migrations.
import { test } from "node:test";
import assert from "node:assert/strict";
import type postgres from "postgres";
import { attendedPeople, buyersFromCalls, funnelFromRows, type PeriodFunnel } from "./funnel.ts";
import { funnelRows } from "./funnel-sql.ts";
import { openStore } from "./store.ts";

type Conn = Parameters<typeof funnelRows>[0];
const NICK = "H8UbUee6hajfvonGAHOS", TIFF = "mnOeNUNPmTiuwZSH890N";

/** The cards counted straight in SQL, separately from the rows the popups list (src/lib/metrics.ts at 2e1421f, on migration 028's views). */
async function before(sql: postgres.TransactionSql, from: Date, to: Date, host: string | null): Promise<PeriodFunnel> {
  const [row] = await sql<PeriodFunnel[]>`
    with onb as (
      select * from trc.welcome_calls
      where start_at >= ${from} and start_at < ${to} and not cancelled
        and (${host}::text is null or host_user_id = ${host})
    ),
    ht as (
      select * from trc.purchases
      where trc.is_high_ticket(product_group) and first_paid_at >= ${from} and first_paid_at < ${to}
    )
    select
      (select count(distinct email_key)::int from onb) as onb_booked,
      (select count(distinct email_key) filter (where attended)::int from onb) as onb_attended,
      (select count(distinct email_key) - count(distinct email_key) filter (where attended is not null) from onb)::int as onb_unknown,   -- nobody with a result on another call
      (select count(distinct email_key)::int from ht) as ht_buyers,
      (select count(distinct ht.email_key)::int from ht where exists (
         select 1 from trc.welcome_calls o
         where (o.email_key = ht.email_key or o.contact_id = ht.contact_id) and o.start_at <= ht.first_paid_at and o.attended and not o.cancelled
           and (${host}::text is null or o.host_user_id = ${host})
       )) as ht_after_onb_attended,
      (select coalesce(sum(net_usd), 0) from trc.paid_payments
        where trc.is_high_ticket(product_group) and paid_at >= ${from} and paid_at < ${to}) as ht_cash,
      (select count(*)::int from ht) as ht_purchases,
      (select count(*) filter (where payment_type = 'pif')::int from ht) as ht_pif,
      (select count(*) filter (where payment_type = 'third_party_financing')::int from ht) as ht_financing,
      (select count(*) filter (where payment_type = 'payment_plan')::int from ht) as ht_plan`;
  return row!;
}

const d = (s: string) => new Date(s);

async function seed(tx: postgres.TransactionSql) {
  await tx`insert into trc.ghl_contacts (contact_id, full_name, email) values
    ('c_ann', 'Ann Able', 'ann@x.com'), ('c_bo', 'Bo Baker', 'BO@x.com'), ('c_cy', 'Cy Cole', 'cy@x.com'),
    ('c_di', 'Di Dunn', 'di@x.com'), ('c_ed', 'Ed Eves', null), ('c_fay', 'Fay Ford', 'fay@x.com'), ('c_gus', 'Gus Gray', 'gus@x.com')`;
  await tx`insert into trc.registrations (submission_id, form_id, contact_id, email, created_at, session_at, full_name) values
    ('r1', 'f', 'c_ann', 'ann@x.com', '2026-11-01T10:00Z', '2026-11-04T19:00Z', 'Ann Able'),
    ('r2', 'f', 'c_bo', 'Bo@x.com', '2026-11-02T10:00Z', '2026-11-04T19:00Z', 'Bo Baker'),
    ('r3', 'f', null, 'hal@x.com', '2026-11-02T10:00Z', '2026-11-04T19:00Z', 'Hal Hunt')`;
  // welcome calls: showed / no-show / unknown / cancelled / Zoom-showed / two calls for one person / no email / no host
  await tx`insert into trc.appointments (id, calendar_id, kind, contact_id, email, start_at, appointment_status, zoom_attended, host_user_id) values
    ('a1', '7ZrKZZSaU9VvDxZ5X1h6', 'onboarding', 'c_ann', 'ann@x.com', '2026-11-05T17:00Z', 'showed', null, ${NICK}),
    ('a2', '7ZrKZZSaU9VvDxZ5X1h6', 'onboarding', 'c_bo', 'bo@x.com', '2026-11-06T17:00Z', 'confirmed', true, ${TIFF}),
    ('a3', '7ZrKZZSaU9VvDxZ5X1h6', 'onboarding', 'c_bo', 'bo@x.com', '2026-11-12T17:00Z', 'showed', null, ${NICK}),
    ('a4', '7ZrKZZSaU9VvDxZ5X1h6', 'onboarding', 'c_cy', 'cy@x.com', '2026-11-07T17:00Z', 'noshow', null, ${TIFF}),
    ('a5', '7ZrKZZSaU9VvDxZ5X1h6', 'onboarding', 'c_di', 'di@x.com', '2026-11-08T17:00Z', 'confirmed', null, ${NICK}),
    ('a6', '7ZrKZZSaU9VvDxZ5X1h6', 'onboarding', 'c_fay', 'fay@x.com', '2026-11-09T17:00Z', 'cancelled', true, ${TIFF}),
    ('a7', '7ZrKZZSaU9VvDxZ5X1h6', 'onboarding', 'c_ed', null, '2026-11-09T18:00Z', 'showed', null, ${TIFF}),
    ('a8', '7ZrKZZSaU9VvDxZ5X1h6', 'onboarding', 'c_gus', 'gus@x.com', '2026-10-20T17:00Z', 'showed', null, null),
    ('a9', '3gEXPQqCm2HLzC3FikYL', 'onboarding', 'c_fay', 'fay@x.com', '2026-11-14T17:00Z', 'showed', null, ${TIFF}),
    ('s1', '8kPJriAVj2KqMyWqamjZ', 'sales', 'c_cy', 'cy@x.com', '2026-11-07T17:00Z', 'showed', null, ${NICK})`;
  // Whop: Ann Ignite PIF, Bo Mastermind plan + Ignite financing, Gus Ignite (call before the window), Hal Ignite with no call,
  // a partial refund, a full refund, a failed attempt, an excluded payment, a low-ticket sale
  await tx`insert into trc.whop_payments (id, status, email, product_title, method, billing_reason, created_at, paid_at, total_usd, refunded_usd, excluded) values
    ('w1', 'paid', 'Ann@x.com', 'Ignite', 'card', null, '2026-11-06T00:00Z', '2026-11-06T00:00Z', 5000, 0, false),
    ('w2', 'paid', 'bo@x.com', '4M Mastermind', 'card', 'subscription_create', '2026-11-13T00:00Z', '2026-11-13T00:00Z', 2000, 0, false),
    ('w3', 'paid', 'bo@x.com', '4M Mastermind', 'card', 'subscription_cycle', '2026-11-20T00:00Z', '2026-11-20T00:00Z', 2000, 500, false),
    ('w4', 'paid', 'bo@x.com', 'Ignite', 'klarna', null, '2026-11-15T00:00Z', '2026-11-15T00:00Z', 3000, 0, false),
    ('w5', 'paid', 'gus@x.com', 'Ignite', 'card', null, '2026-11-02T00:00Z', '2026-11-02T00:00Z', 4000, 0, false),
    ('w6', 'paid', 'hal@x.com', 'Ignite', 'card', null, '2026-11-10T00:00Z', '2026-11-10T00:00Z', 4500, 0, false),
    ('w7', 'paid', 'di@x.com', 'Ignite', 'card', null, '2026-11-10T00:00Z', '2026-11-10T00:00Z', 4500, 4500, false),
    ('w8', 'failed', 'cy@x.com', 'Ignite', 'sezzle', null, '2026-11-08T00:00Z', null, 6000, 0, false),
    ('w9', 'paid', 'cy@x.com', 'Ignite', 'card', null, '2026-11-08T00:00Z', '2026-11-08T00:00Z', 25, 0, true),
    ('w10', 'paid', 'ann@x.com', 'LEAP', 'card', null, '2026-11-01T00:00Z', '2026-11-01T00:00Z', 97, 0, false)`;
  // Shop Pay closes on Sales Calls: Fay (no package, balance due), Cy (Whop terms: not Shop Pay), Ed (no email: keyed by contact)
  await tx`insert into trc.sales_calls (id, external_id, appointment_id, contact_id, slot_at, closer, disposition, package, cash_collected, contract_value, payment_terms) values
    ('sc1', 'a9', 'a9', 'c_fay', '2026-11-14T17:00Z', 'tiffany', 'closed_won', null, 3000, 6000, 'Shop Pay'),
    ('sc2', 'a4', 'a4', 'c_cy', '2026-11-07T17:00Z', 'tiffany', 'closed_won', 'ignite', 5000, 5000, 'Whop'),
    ('sc3', 'a7', 'a7', 'c_ed', '2026-11-09T18:00Z', 'tiffany', 'deposit', 'ignite', 1000, 5000, 'shop pay installments')`;
  // the Shop Pay money itself comes from GHL's Payment records (migration 025)
  await tx`insert into trc.ghl_payments (id, processor, type, status, amount, occurred_at, contact_id) values
    ('sc1', 'shopify', 'deposit', 'succeeded', 3000, '2026-11-14T18:00Z', 'c_fay'),
    ('sc3', 'shopify', 'deposit', 'succeeded', 1000, '2026-11-09T19:00Z', 'c_ed')`;
}

const WINDOWS: Array<[string, string]> = [
  ["2026-11-01T07:00Z", "2026-12-01T08:00Z"],
  ["2026-11-05T08:00Z", "2026-11-12T08:00Z"],
  ["2026-11-12T08:00Z", "2026-11-19T08:00Z"],
  ["2026-11-14T08:00Z", "2026-11-15T08:00Z"],
  ["2026-12-01T08:00Z", "2026-12-02T08:00Z"],   // empty
  ["2026-10-01T07:00Z", "2026-12-01T08:00Z"],
];

test("popup rows count to exactly what the cards counted before, every window and host", async () => {
  const store = await openStore(null);
  const sql = store.sql;
  try {
    await sql.begin(async (tx) => {
      await seed(tx);
      let nonEmpty = 0;
      for (const [f, t] of WINDOWS) for (const host of [null, NICK, TIFF]) {
        const rows = await funnelRows(tx as unknown as Conn, d(f), d(t), host);
        const now = funnelFromRows(rows);
        const was = await before(tx, d(f), d(t), host);
        assert.deepEqual(now, { ...was, ht_cash: Number(was.ht_cash) }, `${f} – ${t}, host ${host}`);
        // the popups list one row per counted person / payment
        assert.equal(attendedPeople(rows.calls).length, now.onb_attended);
        assert.equal(buyersFromCalls(rows.purchases).length, now.ht_after_onb_attended);
        assert.equal(rows.payments.length === 0 ? 0 : rows.payments.reduce((a, p) => a + p.net_usd, 0), now.ht_cash);
        if (now.onb_attended && now.ht_after_onb_attended && now.ht_cash) nonEmpty++;
      }
      assert.ok(nonEmpty >= 3, "the seed exercises every card");

      // spot checks, whole month, everyone
      const all = await funnelRows(tx as unknown as Conn, d(WINDOWS[0]![0]), d(WINDOWS[0]![1]), null);
      const att = attendedPeople(all.calls);
      assert.deepEqual(att.map((p) => p.name).sort(), ["Ann Able", "Bo Baker", "Fay Ford"]);   // Ed has no email: counted nowhere
      const bo = att.find((p) => p.email_key === "bo@x.com")!;
      assert.equal(bo.calls.length, 2);
      assert.deepEqual(bo.bought, { group: "mastermind", at: d("2026-11-13T00:00Z"), cash: 3500 });
      const buyers = buyersFromCalls(all.purchases);
      assert.deepEqual(buyers.map((b) => b.name).sort(), ["Ann Able", "Bo Baker", "Ed Eves", "Fay Ford", "Gus Gray"]);   // Gus: call in October; Ed: no email, matched by contact
      assert.equal(buyers.find((b) => b.name === "Bo Baker")!.purchases.length, 2);
      const fay = all.payments.find((p) => p.id === "ghl_payment:sc1")!;
      assert.equal(fay.closer, "tiffany");
      assert.equal(fay.payment_type, "payment_plan");
      assert.equal(fay.name, "Fay Ford");
      const ed = all.payments.find((p) => p.id === "ghl_payment:sc3")!;
      assert.equal(ed.name, "Ed Eves");
      assert.equal(ed.payment_type, "third_party_financing");
      assert.equal(all.payments.find((p) => p.id === "w1")!.closer, NICK);
      assert.equal(all.purchases.find((p) => p.email_key === "hal@x.com")!.call_at, null);
      throw new Rollback();
    }).catch((e) => { if (!(e instanceof Rollback)) throw e; });
  } finally {
    await store.close();
  }
});

class Rollback extends Error {}

// 2026-12-03 (Tyler: "no-show means they scheduled a call, and didn't show up to the call"): a past Zoom welcome call nobody opened a
// meeting for, with no Sales Call result, is a no-show (db/migrations/017). Each other case keeps saying nothing.
test("a welcome call with no Zoom meeting at all is a no-show; moved, too early, too recent or unseen calls say nothing", async () => {
  const store = await openStore(null);
  const sql = store.sql;
  try {
    await sql.begin(async (tx) => {
      const zoom = (id: string) => `https://us02web.zoom.us/j/${id}?pwd=x`;
      const recent = new Date(Date.now() - 60 * 60_000);   // 1 hour ago: the host can still open the room
      await tx`insert into trc.appointments (id, calendar_id, kind, contact_id, email, start_at, appointment_status, meeting_url, zoom_attended) values
        ('n1', 'c', 'onboarding', 'k1', 'n1@x.com', '2026-11-20T19:00Z', 'confirmed', ${zoom("1")}, null),   -- nobody opened it
        ('n2', 'c', 'onboarding', 'k2', 'n2@x.com', '2026-11-20T19:00Z', 'confirmed', ${zoom("2")}, null),   -- prospect came briefly
        ('n3', 'c', 'onboarding', 'k3', 'n3@x.com', '2026-11-20T19:00Z', 'confirmed', ${zoom("3")}, null),   -- moved before the call
        ('n4', 'c', 'onboarding', 'k4', 'n4@x.com', '2026-11-05T19:00Z', 'confirmed', ${zoom("4")}, null),   -- before the webhook
        ('n5', 'c', 'onboarding', 'k5', 'n5@x.com', ${recent}, 'confirmed', ${zoom("5")}, null),                -- too recent
        ('n6', 'c', 'onboarding', 'k6', 'n6@x.com', '2026-11-20T19:00Z', 'confirmed', 'tel:+15555550100', null), -- not Zoom
        ('n7', 'c', 'onboarding', 'k7', 'n7@x.com', '2026-11-20T19:00Z', 'confirmed', ${zoom("7")}, null),   -- Sales Call says held
        ('n8', 'c', 'onboarding', 'k8', 'n8@x.com', '2026-11-20T19:00Z', 'confirmed', ${zoom("8")}, true),   -- Zoom says showed
        ('n9', 'c', 'onboarding', 'k9', 'n9@x.com', '2026-11-20T19:00Z', 'showed', ${zoom("9")}, null)        -- GHL says showed`;
      await tx`insert into trc.zoom_instances (uuid, zoom_id, zoom_type, kind, start_at, appointment_id) values
        ('u2', '2', 'meeting', 'onboarding', '2026-11-20T19:02Z', 'n2')`;
      await tx`insert into trc.sales_calls (id, external_id, appointment_id, contact_id, slot_at, outcome, disposition) values
        ('m3', 'n3', 'n3', 'k3', '2026-11-20T19:00Z', 'rescheduled', null),
        ('m7', 'n7', 'n7', 'k7', '2026-11-20T19:00Z', 'scheduled', 'follow_up')`;
      const attended = async () => Object.fromEntries((await tx<{ id: string; attended: boolean | null }[]>`
        select id, attended from trc.onboarding_attribution where id like 'n%' order by id`).map((r) => [r.id, r.attended]));

      // the Zoom webhook has said nothing since: nothing can be concluded
      await tx`delete from trc.zoom_events`;
      assert.equal((await attended()).n1, null);

      await tx`insert into trc.zoom_events (event, zoom_type, zoom_id, instance_uuid, participant_key, at, received_at) values
        ('meeting.ended', 'meeting', '0', 'u0', '', now(), now())`;
      assert.deepEqual(await attended(), { n1: false, n2: null, n3: null, n4: null, n5: null, n6: null, n7: true, n8: true, n9: true });
      // and what decided each (migration 018: the GHL marks read this)
      const by = Object.fromEntries((await tx<{ id: string; attended_by: string | null }[]>`
        select id, attended_by from trc.onboarding_attribution where id like 'n%' order by id`).map((r) => [r.id, r.attended_by]));
      assert.deepEqual(by, { n1: "no_meeting", n2: null, n3: null, n4: null, n5: null, n6: null, n7: "sales_call", n8: "zoom", n9: "ghl" });
      throw new Rollback();
    }).catch((e) => { if (!(e instanceof Rollback)) throw e; });
  } finally {
    await store.close();
  }
});
