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
    const appt = (id: string, start: Date, more = {}) => ({ id, calendar_id: "c", kind: "onboarding", contact_id: `k_${id}`, email: `${id}@x.com`, start_at: start, appointment_status: "confirmed", zoom_attended: null as boolean | null, meeting_url: null as string | null, ...more });
    const sc = (id: string, a: string, slot: Date, outcome: string | null, more = {}) => ({ id, external_id: id, appointment_id: a, contact_id: `k_${a}`, slot_at: slot, outcome, disposition: null as string | null, recording_url: null as string | null, duration_min: null as number | null, updated_at: null as Date | null, ...more });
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
      appt("lone", ago(1)),                                    // held 6 days ago; the recording was filed only on the new date, before it came
      appt("late", ago(1)),                                    // the same, and the new record was touched again after its slot
      appt("twice", ago(1)),                                   // held on both dates: Zoom saw a meeting on the second
      appt("ns", ago(1)),                                      // a no-show filed before the slot
      appt("zmoved", ago(1), { appointment_status: "showed" }),   // this dashboard marked it from Zoom, then it was moved
      appt("nmoved", ago(1), { appointment_status: "noshow" }),   // this dashboard marked a no-show, then it was moved, held and closed
      appt("hours", new Date(+ago(4) + 2 * HOUR), { zoom_attended: true }),   // held, then moved to two hours later
      appt("nudged", ago(1)),                                  // two records 20 minutes apart for one call, then moved
      appt("redo", ago(2)),                                    // the recording is on a cancelled slot too; the call was held and closed
      appt("alone", ago(1)),                                   // as "late", and only the host was in the room on the new date
      appt("empty", ago(1), { appointment_status: "noshow", meeting_url: "https://zoom.us/j/9" }),   // marked a no-show, moved, and no room was opened again
      appt("both", ago(1)),                                    // held on both dates, Zoom saw them both times, the first recording is on both
      appt("verdict", ago(1), { zoom_attended: true, meeting_url: "https://zoom.us/j/8" }),         // Zoom's verdict with no meeting on file, and moved: whose slot it is about is unknown
      appt("pushed", new Date(+ago(2) + 45 * 60_000), { meeting_url: "https://zoom.us/j/7" }),   // moved 45 minutes later beforehand; the room opened in between
      appt("reopen", new Date(+ago(2) + 45 * 60_000)),         // as "pushed", the old record never closed, and the host reopened the room alone after
      appt("near", new Date(+ago(3) + 20 * 60_000)),           // nudged 20 minutes: the same call
    ].map((a) => (a.id === "again" ? { ...a, zoom_attended: true } : a)))}`;
    await sql`insert into trc.zoom_instances (uuid, zoom_id, zoom_type, kind, start_at, appointment_id) values ('z1', '1', 'meeting', 'onboarding', ${ago(6)}, 'again'), ('z2', '2', 'meeting', 'onboarding', ${ago(1)}, 'twice'), ('z3', '3', 'meeting', 'onboarding', ${ago(4)}, 'hours'), ('z4', '4', 'meeting', 'onboarding', ${ago(1)}, 'alone'), ('z5', '5', 'meeting', 'onboarding', ${ago(6)}, 'empty'), ('z6', '6', 'meeting', 'onboarding', ${ago(6)}, 'both'), ('z7', '7', 'meeting', 'onboarding', ${ago(1)}, 'both'), ('z8', '8', 'meeting', 'onboarding', ${new Date(+ago(2) + 20 * 60_000)}, 'pushed'), ('z9', '9', 'meeting', 'onboarding', ${new Date(+ago(2) + 20 * 60_000)}, 'reopen'), ('z10', '9', 'meeting', 'onboarding', ${new Date(+ago(2) + 70 * 60_000)}, 'reopen')`;
    await sql`insert into trc.zoom_attendees (instance_uuid, person_key, minutes) values ('z1', 'p', 40), ('z2', 'p', 40), ('z3', 'p', 40), ('z6', 'p', 40), ('z7', 'p', 30), ('z8', 'p', 40), ('z9', 'p', 40)`;
    await sql`insert into trc.zoom_events (event, zoom_type, zoom_id, instance_uuid, participant_key, at, received_at) values ('meeting.participant_joined', 'meeting', '0', 'other', 'p', ${ago(0)}, ${ago(0)})`;
    await sql`insert into trc.sales_calls ${sql([
      sc("s1", "ahead", ago(6), "scheduled", rec(1)), sc("s2", "ahead", ago(-5), "showed", { ...rec(1), disposition: "follow_up" }),
      sc("s3", "again", ago(6), "rescheduled", { ...rec(2), disposition: "follow_up" }), sc("s4", "again", ago(1), "showed", { ...rec(2), disposition: "follow_up" }),
      sc("s5", "plain", ago(3), "showed"),
      sc("s6", "missed", ago(7), "no_show", rec(3)), sc("s7", "missed", ago(2), "no_show"),
      sc("s8", "won", ago(4), "showed", { disposition: "closed_won" }),
      sc("s10", "stamped", ago(6), "showed"), sc("s11", "stamped", ago(1), "rescheduled"),
      sc("s12", "blank", ago(3), null, rec(4)),
      sc("l1", "lone", ago(6), "scheduled", { disposition: "follow_up" }), sc("l2", "lone", ago(1), "showed", { ...rec(5), updated_at: ago(5) }),
      sc("m1", "late", ago(6), "showed", { updated_at: ago(5) }), sc("m2", "late", ago(1), "showed", { ...rec(6), updated_at: ago(0) }),
      sc("t1", "twice", ago(6), "showed", { updated_at: ago(5) }), sc("t2", "twice", ago(1), "showed", { ...rec(7), updated_at: ago(0) }),
      sc("n1", "ns", ago(1), "no_show", { updated_at: ago(5) }),
      sc("zm", "zmoved", ago(6), "showed"), sc("nm", "nmoved", ago(1), "showed", { disposition: "closed_won" }),
      sc("h1", "hours", ago(4), "showed"), sc("h2", "hours", new Date(+ago(4) + 2 * HOUR), "scheduled"),
      sc("u1", "nudged", ago(6), "showed"), sc("u2", "nudged", new Date(+ago(6) + 20 * 60_000), "showed"),
      sc("r1", "redo", ago(5), "cancelled", rec(8)), sc("r2", "redo", ago(2), "showed", { ...rec(8), disposition: "closed_won" }),
      sc("a1", "alone", ago(6), "showed", { updated_at: ago(5) }), sc("a2", "alone", ago(1), "showed", { ...rec(9), updated_at: ago(0) }),
      sc("e1", "empty", ago(6), "rescheduled"),
      sc("b1", "both", ago(6), "showed", rec(10)), sc("b2", "both", ago(1), "showed", rec(10)),
      sc("v1", "verdict", ago(6), "showed"),
      sc("p1", "pushed", ago(2), "rescheduled"), sc("p2", "pushed", new Date(+ago(2) + 45 * 60_000), "scheduled"),
      sc("o1", "reopen", ago(2), "scheduled"),
      sc("s9", "near", ago(3), "showed"),
    ])}`;
    await sql`insert into trc.welcome_status_writes (appointment_id, status, evidence) values ('stamped', 'showed', 'sales_call')`;
    await sql`insert into trc.welcome_status_writes (appointment_id, status, evidence, written_at) values ('zmoved', 'showed', 'zoom', ${ago(5)}), ('nmoved', 'noshow', 'zoom', ${ago(5)}), ('empty', 'noshow', 'zoom', ${ago(5)})`;
    const got = await sql<Array<{ appointment_id: string; start_at: Date; attended: boolean | null; current_slot: boolean; cancelled: boolean }>>`
      select appointment_id, start_at, attended, current_slot, cancelled from trc.welcome_calls order by appointment_id, start_at`;
    const days = (d: Date) => Math.round((+d - now) / DAY);
    assert.deepEqual(got.map((r) => [r.appointment_id, days(r.start_at), r.attended, r.current_slot, r.cancelled]), [
      ["again", -6, true, false, false], ["again", -1, null, true, false],
      ["ahead", -6, true, false, false], ["ahead", 5, null, true, false],
      ["alone", -6, true, false, false], ["alone", -1, false, true, false],
      ["blank", -3, true, true, false],
      ["both", -6, true, false, false], ["both", -1, true, true, false],
      ["empty", -1, false, true, false],
      ["host", -1, true, true, false],
      ["hours", -4, true, false, false], ["hours", -4, null, true, false],
      ["late", -6, true, false, false], ["late", -1, null, true, false],
      ["lone", -6, true, false, false], ["lone", -1, null, true, false],
      ["missed", -2, false, true, false],
      ["near", -3, true, true, false],
      ["nmoved", -1, true, true, false],
      ["ns", -1, null, true, false],
      ["nudged", -6, true, false, false], ["nudged", -1, null, true, false],
      ["off", -4, null, true, true],
      ["plain", -3, true, true, false],
      ["pushed", -2, true, true, false],
      ["redo", -2, true, true, false],
      ["reopen", -2, true, false, false], ["reopen", -2, null, true, false],
      ["stamped", -6, true, false, false], ["stamped", -1, null, true, false],
      ["twice", -6, true, false, false], ["twice", -1, true, true, false],
      ["verdict", -6, true, false, false], ["verdict", -1, null, true, false],
      ["won", -4, true, true, false],
      ["zmoved", -6, true, false, false], ["zmoved", -1, null, true, false],
    ]);
    const f = funnelFromRows(await funnelRows(sql, ...win, null));
    assert.equal(f.onb_attended, 21);                                  // again, ahead, alone, both, blank, host, hours, late, lone, near, nmoved, nudged, plain, pushed, redo, reopen, stamped, twice, verdict, won, zmoved: once each
    // someone who showed and then rebooked has a result: the show rate can't divide by fewer people than showed
    assert.deepEqual([f.onb_booked, f.onb_unknown], [f.onb_attended + 3, 1]);   // never showed: missed, empty, and ns, who has no result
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
    assert.deepEqual(buys.map((b) => [b.name, b.cash_usd, b.payment_type]).sort(), [["Lee Moss", 9000, "pif"], ["Rae Sun", 5000, "pif"]]);
    assert.deepEqual(buyersFromCalls(buys).map((b) => b.name).sort(), ["Lee Moss", "Rae Sun"]);
    const f = funnelFromRows(await funnelRows(sql, ...win, null));
    assert.deepEqual([f.ht_buyers, f.ht_after_onb_attended, f.ht_cash], [2, 2, 14000]);
  } finally { await store.close(); }
});

test("deposits, sessions and payments with no email", async () => {
  const store = await openStore(null);
  const { sql } = store;
  try {
    await sql`insert into trc.registrations (submission_id, form_id, email, contact_id, session_at, created_at) values ('r1', 'f', 'kim@one.com', 'k1', ${ago(9)}, ${ago(10)}), ('r2', 'f', 'kim@two.com', 'k9', ${ago(2)}, ${ago(3)})`;
    await sql`insert into trc.sales_calls (id, external_id, appointment_id, contact_id, slot_at, outcome, disposition) values ('s2', 'a2', 'a2', 'k2', ${ago(5)}, 'showed', 'deposit')`;
    await sql`insert into trc.whop_payments (id, status, email, product_id, product_title, method, billing_reason, created_at, paid_at, total_usd) values
      ('w1', 'paid', 'kim@two.com', 'p_leap', 'LEAP', 'card', null, ${ago(8)}, ${ago(8)}, 97), ('w2', 'paid', 'kim@one.com', 'p_ign', 'Ignite Academy', 'card', null, ${ago(4)}, ${ago(4)}, 9000),
      ('w3', 'paid', 'sol@x.com', 'p_dep', '$500 Deposit', 'card', 'one_time', ${ago(4)}, ${ago(4)}, 500),
      ('w4', 'paid', null, 'p_ign', 'Ignite Academy', 'card', null, ${ago(4)}, ${ago(4)}, 5000), ('w5', 'paid', null, 'p_ign', 'Ignite Academy', 'card', null, ${ago(4)}, ${ago(4)}, 6000)`;
    await sql`insert into trc.ghl_payments (id, transaction_id, processor, type, status, amount, occurred_at, contact_id) values
      ('g1', 'w1', 'whop', 'paid_in_full', 'succeeded', 97, ${ago(8)}, 'k1'), ('g2', 'w2', 'whop', 'paid_in_full', 'succeeded', 9000, ${ago(4)}, 'k1'),
      ('g3', 'w3', 'whop', 'deposit', 'succeeded', 500, ${ago(4)}, 'k2'), ('g4', 'w4', 'whop', 'paid_in_full', 'succeeded', 5000, ${ago(4)}, 'k4')`;
    const buys = await sql<Array<{ cash_usd: number; payment_type: string; session_at: Date | null }>>`
      select cash_usd, payment_type, session_at from trc.purchase_attribution where contact_id in ('k1', 'k2') and trc.is_high_ticket(product_group) order by cash_usd desc`;
    assert.deepEqual(buys.map((b) => [Number(b.cash_usd), b.payment_type, b.session_at && +b.session_at]), [
      [9000, "pif", +ago(9)],           // the webinar before the sale, though registered with their other email
      [500, "payment_plan", null],      // a deposit alone is never paid in full, whatever Whop calls it
    ]);
    const pay = await sql<Array<{ id: string; contact_id: string | null }>>`select id, contact_id from trc.paid_payments where id in ('w4', 'w5') order by id`;
    assert.deepEqual(pay.map((p) => [p.id, p.contact_id]), [["w4", "k4"], ["w5", null]]);   // no email says nothing about whose it is
    const alone = await sql<Array<{ cash_usd: number }>>`select cash_usd from trc.purchases where cash_usd in (5000, 6000, 11000)`;
    assert.equal(alone.length, 2);    // and they are two purchases, not one
  } finally { await store.close(); }
});
