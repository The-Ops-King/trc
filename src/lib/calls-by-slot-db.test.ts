// Migration 028 on the in-memory store: a call counts on the day it happened, a buyer is one person whichever email they pay with, and a
// deposit on a closed sale is high ticket. The people are made up; each case is one the 2026-12-26 accuracy audit found.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openStore } from "./store.ts";
import { funnelRows, htPurchases } from "./funnel-sql.ts";
import { attendedPeople, buyersFromCalls, funnelFromRows } from "./funnel.ts";

const DAY = 86_400_000, HOUR = 3_600_000;
const now = Date.now();
const ago = (days: number) => new Date(now - days * DAY);
const win: [Date, Date] = [ago(20), new Date(now + 20 * DAY)];

test("a moved booking's call counts on the slot it happened on, never on the new date", async () => {
  const store = await openStore(null);
  const { sql } = store;
  try {
    const appt = (id: string, start: Date, more = {}) => ({ id, calendar_id: "c", kind: "onboarding", contact_id: `k_${id}`, email: `${id}@x.com`, start_at: start, appointment_status: "confirmed", zoom_attended: null as boolean | null, ...more });
    const sc = (id: string, a: string, slot: Date, outcome: string | null, more = {}) => ({ id, external_id: id, appointment_id: a, contact_id: `k_${a}`, slot_at: slot, outcome, disposition: null as string | null, recording_url: null as string | null, duration_min: null as number | null, ...more });
    const rec = (n: number) => ({ recording_url: `https://rec/${n}`, duration_min: 45 });
    await sql`insert into trc.appointments ${sql([
      appt("ahead", ago(-5)),                                  // held 6 days ago, rebooked for 5 days from now, new record filed showed too
      appt("again", ago(1)),                                   // held 6 days ago (Zoom saw it), rebooked for yesterday, where nobody came
      appt("plain", ago(3)),                                   // never moved
      appt("missed", ago(2)),                                  // moved after a no-show
      appt("won", ago(4), { appointment_status: "cancelled" }),   // closed on the call, then cancelled in GHL
      appt("off", ago(4), { appointment_status: "cancelled" }),
      appt("stamped", ago(1), { appointment_status: "showed" }),   // held 6 days ago, moved, and this dashboard marked the new date showed
      appt("host", ago(1), { appointment_status: "showed" }),      // a person marked it: that stands
      appt("blank", ago(3)),                                   // no outcome filed, but there is a recording
      appt("near", new Date(+ago(3) + 20 * 60_000)),           // nudged 20 minutes: the same call
    ].map((a) => (a.id === "again" ? { ...a, zoom_attended: true } : a)))}`;
    await sql`insert into trc.zoom_instances (uuid, zoom_id, zoom_type, kind, start_at, appointment_id) values ('z1', '1', 'meeting', 'onboarding', ${ago(6)}, 'again')`;
    await sql`insert into trc.sales_calls ${sql([
      sc("s1", "ahead", ago(6), "scheduled", rec(1)), sc("s2", "ahead", ago(-5), "showed", { ...rec(1), disposition: "follow_up" }),
      sc("s3", "again", ago(6), "rescheduled", { ...rec(2), disposition: "follow_up" }), sc("s4", "again", ago(1), "showed", { ...rec(2), disposition: "follow_up" }),
      sc("s5", "plain", ago(3), "showed"),
      sc("s6", "missed", ago(7), "no_show", rec(3)), sc("s7", "missed", ago(2), "no_show"),
      sc("s8", "won", ago(4), "showed", { disposition: "closed_won" }),
      sc("s10", "stamped", ago(6), "showed"), sc("s11", "stamped", ago(1), "rescheduled"),
      sc("s12", "blank", ago(3), null, rec(4)),
      sc("s9", "near", ago(3), "showed"),
    ])}`;
    await sql`insert into trc.welcome_status_writes (appointment_id, status, evidence) values ('stamped', 'showed', 'sales_call')`;
    const got = await sql<Array<{ appointment_id: string; start_at: Date; attended: boolean | null; current_slot: boolean; cancelled: boolean }>>`
      select appointment_id, start_at, attended, current_slot, cancelled from trc.welcome_calls order by appointment_id, start_at`;
    const days = (d: Date) => Math.round((+d - now) / DAY);
    assert.deepEqual(got.map((r) => [r.appointment_id, days(r.start_at), r.attended, r.current_slot, r.cancelled]), [
      ["again", -6, true, false, false], ["again", -1, null, true, false],
      ["ahead", -6, true, false, false], ["ahead", 5, null, true, false],
      ["blank", -3, true, true, false],
      ["host", -1, true, true, false],
      ["missed", -2, false, true, false],
      ["near", -3, true, true, false],
      ["off", -4, null, true, true],
      ["plain", -3, true, true, false],
      ["stamped", -6, true, false, false], ["stamped", -1, null, true, false],
      ["won", -4, true, true, false],
    ]);
    const f = funnelFromRows(await funnelRows(sql, ...win, null));
    assert.equal(f.onb_attended, 8);                                   // again, ahead, blank, host, near, plain, stamped, won: once each
    const future = await funnelRows(sql, new Date(now), win[1], null);
    assert.equal(attendedPeople(future.calls).length, 0);              // nobody has attended a call that hasn't come
  } finally { await store.close(); }
});

test("a buyer is matched to their call by GHL contact, and two checkout emails are one buyer", async () => {
  const store = await openStore(null);
  const { sql } = store;
  try {
    await sql`insert into trc.ghl_contacts (contact_id, full_name, email) values ('k1', 'Rae Sun', 'rae@home.com'), ('k2', 'Lee Moss', 'lee@x.com'), ('k3', 'Pat Oak', 'pat@x.com')`;
    await sql`insert into trc.appointments (id, calendar_id, kind, contact_id, email, start_at, appointment_status) values
      ('a1', 'c', 'onboarding', 'k1', 'rae@home.com', ${ago(5)}, 'confirmed'), ('a2', 'c', 'onboarding', 'k2', 'lee@x.com', ${ago(5)}, 'confirmed')`;
    await sql`insert into trc.sales_calls (id, external_id, appointment_id, contact_id, slot_at, outcome, disposition, closer) values
      ('s1', 'a1', 'a1', 'k1', ${ago(5)}, 'showed', 'closed_won', 'tiffany'), ('s2', 'a2', 'a2', 'k2', ${ago(5)}, 'showed', 'closed_won', 'tiffany')`;
    const at = (h: number) => new Date(+ago(5) + h * HOUR);
    await sql`insert into trc.whop_payments (id, status, email, product_id, product_title, method, created_at, paid_at, total_usd) values
      ('w1', 'paid', 'rae@home.com', 'p_dep', '$500 Deposit', 'card', ${at(1)}, ${at(1)}, 500),
      ('w2', 'paid', 'rae@work.com', 'p_ign', 'Ignite Academy', 'card', ${at(5)}, ${at(5)}, 4500),
      ('w3', 'paid', 'lee@x.com', 'p_leap', 'LEAP', 'card', ${at(-48)}, ${at(-48)}, 97),
      ('w4', 'paid', 'lee@other.com', 'p_ign', 'Ignite Academy', 'card', ${at(2)}, ${at(2)}, 9000),
      ('w5', 'paid', 'pat@x.com', 'p_dep', '$500 Deposit', 'card', ${at(1)}, ${at(1)}, 500)`;
    await sql`insert into trc.ghl_payments (id, transaction_id, processor, type, status, amount, occurred_at, contact_id) values
      ('g1', 'w1', 'whop', 'deposit', 'succeeded', 500, ${at(1)}, 'k1'), ('g2', 'w2', 'whop', 'installment', 'succeeded', 4500, ${at(5)}, 'k1'),
      ('g3', 'w3', 'whop', 'paid_in_full', 'succeeded', 97, ${at(-48)}, 'k2'), ('g4', 'w4', 'whop', 'paid_in_full', 'succeeded', 9000, ${at(2)}, 'k2'),
      ('g5', 'w5', 'whop', 'deposit', 'succeeded', 500, ${at(1)}, 'k3')`;
    const pays = await sql<Array<{ id: string; email_key: string; product_group: string }>>`select id, email_key, product_group from trc.paid_payments order by id`;
    assert.deepEqual(pays.map((p) => [p.id, p.email_key, p.product_group]), [
      ["w1", "rae@home.com", "ignite"],        // her deposit belongs to the Ignite sale it was put down on
      ["w2", "rae@home.com", "ignite"],
      ["w3", "lee@x.com", "other"],            // a $97 sale stays out, though a closer closed him later
      ["w4", "lee@x.com", "ignite"],
      ["w5", "pat@x.com", "other"],            // a deposit from someone no closer closed
    ]);
    const buys = await htPurchases(sql, ...win, null);
    assert.deepEqual(buys.map((b) => [b.name, b.cash_usd, b.payment_type]).sort(), [["Lee Moss", 9000, "pif"], ["Rae Sun", 5000, "payment_plan"]]);
    assert.deepEqual(buyersFromCalls(buys).map((b) => b.name).sort(), ["Lee Moss", "Rae Sun"]);
    const f = funnelFromRows(await funnelRows(sql, ...win, null));
    assert.deepEqual([f.ht_buyers, f.ht_after_onb_attended, f.ht_cash], [2, 2, 14000]);
  } finally { await store.close(); }
});
