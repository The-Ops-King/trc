// The rules behind /v2, each on a few made-up records. Nothing here is a real person or a real amount, and nothing here is ever shown on a page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { buildModel, dayOf, settle, type Raw, type RawAppt, type RawCall, type RawGhlPayment, type RawReg, type RawWhop } from "./model.ts";
import { byCampaign, byCloser, closesOf, compare, fair, followUps, hydrate, KEYS, numbers, type Opts, type Page, type Range } from "./metrics.ts";
import { read, splitsOf, personOf, countedIn, partsOf, PARTS, write, type Step } from "./drill.ts";
import { DEF, DEFS, ROLES } from "./definitions.ts";
import { buildEpisodes, creditSales, type Inputs, type Message } from "../setter-core.ts";
import type { SetterData } from "../setter-data.ts";
import { setterWeek } from "./setter.ts";
import { beforeOf, buckets, rangeOf, stepOf } from "./dates.mjs";

const NOW = new Date("2026-12-20T20:00:00Z"), DEC: Range = { from: "2026-12-01", to: "2026-12-31" };
const at = (d: string, h = 18) => new Date(`${d}T${String(h).padStart(2, "0")}:00:00Z`);
let n = 0;
const call = (x: Partial<RawCall> & { day?: string }): RawCall => {
  const { day = "2026-12-10", ...r } = x, id = `c${++n}`, slot = at(day);
  return { id, appointment_id: `a-${id}`, contact_id: "ann", slot_at: slot, closer: "kim", outcome: "showed", disposition: null, call_type: null, cash_collected: null, contract_value: null, recording_url: null, duration_min: null, created_at: at("2026-12-01"), updated_at: new Date(+slot + 36e5), ...r };
};
const appt = (c: RawCall, x: Partial<RawAppt> = {}): RawAppt => ({ id: c.appointment_id, contact_id: c.contact_id, email: null, start_at: c.slot_at!, booked_at: at("2026-12-01"), appointment_status: "confirmed", host_user_id: null, welcome: true, ...x });
const pay = (x: Partial<RawGhlPayment> & { day?: string }): RawGhlPayment => { const { day = "2026-12-10", ...r } = x; return { id: `p${++n}`, transaction_id: `t${n}`, processor: "stripe", type: "payment", status: "succeeded", amount: 2000, occurred_at: at(day, 19), contact_id: "ann", excluded: false, ...r }; };
const whop = (x: Partial<RawWhop> & { day?: string }): RawWhop => { const { day = "2026-12-10", ...r } = x; return { id: `w${++n}`, status: "paid", email: "ann@example.com", product_id: "prog", product_title: "Program", created_at: at(day, 19), paid_at: at(day, 19), total: 2000, refunded: 0, excluded: false, ...r }; };
const reg = (x: Partial<RawReg> & { day?: string }): RawReg => { const { day = "2026-12-02", ...r } = x; return { id: `r${++n}`, contact_id: "ann", full_name: "Ann Lee", email: "ann@example.com", phone: null, created_at: at(day), session_at: null, utm_source: "facebook", utm_campaign: "Camp A", ...r }; };
const person = (id: string, name: string, email = `${id}@example.com`) => ({ contact_id: id, full_name: name, email, phone: null });
const buildModelJson = (raw: Partial<Raw>) => JSON.stringify(build(raw, NOW));
const model = (raw: Partial<Raw>, now = NOW): Page => hydrate(build(raw, now), "https://ghl.example/");
function build(raw: Partial<Raw>, now: Date) {
  const calls = raw.calls ?? [], base: Raw = {
    calls, appts: calls.map((c) => appt(c)), contacts: [person("ann", "Ann Lee"), person("bob", "Bob Ray"), person("cat", "Cat Fox")], gone: [], regs: [], whop: [], ghlPayments: [], tickets: [], zoomCalls: [], attendees: [], sheet: [], spend: [],
    olderSpendDays: 0, team: [], roster: [{ key: "kim", name: "Kim" }, { key: "lou", name: "Lou" }] as Raw["roster"], ...raw,
  };
  return buildModel(base, { now, readAt: now.toISOString(), eventWindowDays: 45, start: "2026-08-01", left: ["lou"] });
}
const v = (m: Page, key: string, o: Opts = {}, r = DEC) => numbers(m, r, o)[key]!.value;

test("a payment from a second email belongs to the contact it's linked to, and nobody is counted twice", () => {
  const m = model({ calls: [call({ disposition: "closed_won" })], whop: [whop({ id: "w-a", email: "other@example.com" }), whop({ id: "w-b", day: "2026-12-12" })], ghlPayments: [pay({ transaction_id: "w-a", processor: "whop" })] });
  assert.equal(new Set(m.payments.map((p) => p.personId)).size, 1);
  assert.equal(v(m, "cash"), 4000);
  assert.ok(!m.flags.some((f) => /nobody in GHL/.test(f.what)));
});

test("a refund comes off once, and only when what it refunds was counted", () => {
  const won = call({ disposition: "closed_won" });
  assert.equal(v(model({ calls: [won], ghlPayments: [pay({ transaction_id: "s1" }), pay({ transaction_id: "rs1", type: "refund", status: "refunded", amount: -2000, day: "2026-12-12" })] }), "cash"), 0);
  assert.equal(v(model({ calls: [won], whop: [whop({ id: "w-r", refunded: 2000 })], ghlPayments: [pay({ transaction_id: "w-r", processor: "whop", type: "refund", status: "refunded", amount: 2000, day: "2026-12-12" })] }), "cash"), 0);
  assert.equal(v(model({ calls: [won], ghlPayments: [pay({}), pay({ type: "refund", status: "failed", amount: -2000 })] }), "cash"), 2000);
  const small = model({ ghlPayments: [pay({ transaction_id: "s2", amount: 500 }), pay({ transaction_id: "s2", type: "refund", status: "refunded", amount: -500 })] });
  assert.equal(v(small, "cash"), 0);
  assert.ok(small.leftOut.some((x) => /^Refund of a payment/.test(x.reason)));
});

test("a payment relayed under another name isn't a second payment", () => {
  const m = model({ calls: [call({ disposition: "closed_won" })], whop: [whop({ total: 7000 })], ghlPayments: [pay({ processor: "zapier", amount: 7000 })] });
  assert.equal(v(m, "cash"), 7000);
  assert.ok(m.leftOut.some((x) => /^Filed under zapier/.test(x.reason)));
});

test("a closed buyer's small Whop payment is cash only when it's a deposit", () => {
  const leap = whop({ total: 97, product_id: "leap", product_title: "LEAP" }), dep = whop({ total: 500, product_id: "dep", product_title: "Deposit" });
  assert.equal(v(model({ calls: [call({ disposition: "closed_won" })], whop: [leap, dep] }), "cash"), 500);
});

test("no email or phone leaves in a name", () => {
  const m = buildModelJson({ calls: [call({})], contacts: [person("ann", "ann@example.com", "ann@example.com")], regs: [reg({ contact_id: "bob", full_name: "+1 555 555 0123", email: "bob@example.com", phone: "5555550123" })], attendees: [{ session_at: at("2026-12-09"), person: "z1", contact_id: null, name: "15555550123", stayed: true }, { session_at: at("2026-12-09"), person: "z2", contact_id: null, name: "pat@example.com", stayed: false }] });
  assert.ok(!/@|555/.test(m), m.match(/.{20}(@|555).{20}/)?.[0]);
});

test("a close filed early on a call still to come, with nothing before it, is listed", () => {
  const m = model({ calls: [call({ day: "2026-12-28", outcome: "scheduled", disposition: "closed_won", updated_at: at("2026-12-19") })] });
  assert.equal(v(m, "closes"), 0);
  assert.equal(notCounted(m).length, 1);
});

// one booking held on Dec 10 and moved to Dec 30, with whatever each Sales Call says
const movedTwo = (old: Partial<RawCall>, next: Partial<RawCall>) => {
  const two = [call({ id: "old", appointment_id: "a", day: "2026-12-10", ...old }), call({ id: "new", appointment_id: "a", day: "2026-12-30", outcome: "scheduled", updated_at: at("2026-12-12"), ...next })];
  return model({ calls: two, appts: [appt(two[1]!)] });
};
const notCounted = (m: Page) => m.flags.filter((f) => /before its time came/.test(f.what) && /Not counted/.test(f.what)).map((f) => f.what);

test("a close filed on the new time, while that call is still scheduled, counts on the call that was held", () => {
  const m = movedTwo({}, { disposition: "closed_won", cash_collected: 4000, contract_value: 9000 });
  assert.deepEqual(m.sales.map((s) => [s.day, s.value]), [["2026-12-10", 9000]]);
  assert.deepEqual([v(m, "showed"), notCounted(m).length], [1, 0]);
  assert.ok(m.flags.some((f) => /payment is on record/.test(f.what)));
});

test("a second result is never dropped quietly: the first stays, the other is listed with its money", () => {
  const differ = movedTwo({ disposition: "follow_up" }, { disposition: "closed_won", cash_collected: 4000, contract_value: 9000 });
  assert.equal(v(differ, "closes"), 0);
  assert.match(notCounted(differ)[0]!, /closed won.*\$4,000.*\$9,000/);
  const clash = movedTwo({ outcome: "no_show" }, { outcome: "showed", disposition: "closed_won", contract_value: 9000 });
  assert.match(notCounted(clash)[0]!, /showed.*closed won.*\$9,000/);
  // the same result twice, but only the new time has the money: it's kept
  assert.equal(movedTwo({ disposition: "closed_won" }, { disposition: "closed_won", contract_value: 9000 }).sales[0]!.value, 9000);
  assert.match(notCounted(movedTwo({ disposition: "closed_won", contract_value: 5000 }, { disposition: "closed_won", contract_value: 9000 }))[0]!, /\$9,000/);
  // money with no result, on a call still to come
  assert.equal(notCounted(model({ calls: [call({ day: "2026-12-30", outcome: "scheduled", cash_collected: 500, updated_at: at("2026-12-12") })] })).length, 1);
  // copied with the recording, seen after the new time passed
  const rec = { recording_url: "https://rec.example/1", duration_min: 40, disposition: "closed_won" };
  const late = model({ calls: [call({ id: "old", appointment_id: "a", ...rec }), call({ id: "new", appointment_id: "a", day: "2026-12-15", outcome: "scheduled", contract_value: 9000, ...rec })] });
  assert.deepEqual(late.sales.map((s) => s.value), [9000]);
});

test("two records for one time are one call that keeps both halves of the result", () => {
  const two = [call({ id: "x", appointment_id: "a", outcome: "scheduled", disposition: "closed_won" }), call({ id: "y", appointment_id: "a", contract_value: 9000 })];
  const m = model({ calls: two, appts: [appt(two[0]!)] });
  assert.deepEqual([v(m, "showed"), v(m, "closes"), v(m, "revenue")], [1, 1, 9000]);
  const odd = model({ calls: [two[0]!, { ...two[1]!, disposition: "follow_up" }], appts: [appt(two[0]!)] });
  assert.match(odd.leftOut.find((x) => /^Second record/.test(x.reason))!.reason, /follow up|closed won/);
});

test("a part-refunded sale is still high ticket, at what was kept", () => {
  assert.equal(v(model({ whop: [whop({ total: 2000, refunded: 1500 })] }), "cash"), 500);
});

test("a Zoom meeting counts for the nearest call within 3 hours of it", () => {
  const who = [{ name: "Ann Lee", email: "ann@example.com", minutes: 40 }], c = call({ outcome: null });
  const says = (h: number) => model({ calls: [c], zoomCalls: [{ appointment_id: c.appointment_id, start_at: at("2026-12-10", 18 + h), who }] }).flags.some((f) => /but Zoom shows/.test(f.what));
  assert.deepEqual([says(2), says(4)], [true, false]);
  const two = [call({ id: "old", appointment_id: "a", outcome: null }), call({ id: "new", appointment_id: "a", outcome: null, slot_at: at("2026-12-10", 20) })];
  const m = model({ calls: two, appts: [appt(two[1]!)], zoomCalls: [{ appointment_id: "a", start_at: at("2026-12-10", 20), who }] });
  assert.deepEqual(m.flags.filter((f) => /but Zoom shows/.test(f.what)).map((f) => f.id), ["new"]);
});

test("someone with a booking ahead isn't owed a follow-up, even before its Sales Call exists", () => {
  const f = call({ disposition: "follow_up" }), next = (x: Partial<RawAppt>) => followUps(model({ calls: [f], appts: [appt(f), appt(f, { id: "next", start_at: at("2026-12-28"), ...x })] })).length;
  assert.deepEqual([next({}), next({ appointment_status: "cancelled" }), next({ start_at: at("2026-12-15") }), next({ welcome: false })], [0, 1, 1, 1]);
});

test("a payment matched by email alone is counted, and listed", () => {
  const m = model({ calls: [call({ disposition: "closed_won" })], whop: [whop({})], ghlPayments: [pay({ contact_id: "bob", day: "2026-12-01" })] });
  assert.ok(m.flags.some((f) => /by email only/.test(f.what)));
});

test("a result filed on a time that hasn't come yet counts on the call that happened", () => {
  const moved = [call({ id: "old", appointment_id: "a", day: "2026-12-10", outcome: "scheduled" }), call({ id: "new", appointment_id: "a", day: "2026-12-30", disposition: "follow_up", updated_at: at("2026-12-10", 20) })];
  const m = model({ calls: moved, appts: [appt(moved[1]!)] });
  assert.deepEqual(m.calls.map((c) => [c.day, c.status, c.disposition]), [["2026-12-10", "showed", "follow_up"], ["2026-12-30", "upcoming", null]]);
  assert.equal(v(m, "showed"), 1);
  // and a future result with no earlier call is no show at all
  const lone = model({ calls: [call({ day: "2026-12-30", updated_at: at("2026-12-10") })] });
  assert.equal(v(lone, "showed"), 0);
  assert.ok(lone.flags.some((f) => /before its time came/.test(f.what)));
});

test("a result missing from the call that happened is taken from the new time", () => {
  const { rows } = settle([call({ id: "old", appointment_id: "a", day: "2026-12-10" }), call({ id: "new", appointment_id: "a", day: "2026-12-12", disposition: "dq", updated_at: at("2026-12-10", 20) })]);
  assert.deepEqual(rows.map((r) => [r.id, r.outcome, r.disposition]), [["old", "showed", "dq"], ["new", null, null]]);
});

test("a recording copied onto the new time is still the old call's once that time passes", () => {
  const rec = { recording_url: "https://rec.example/1", duration_min: 40 }, two = [call({ id: "old", appointment_id: "a", day: "2026-12-10", outcome: "scheduled", ...rec }), call({ id: "new", appointment_id: "a", day: "2026-12-15", outcome: "scheduled", updated_at: at("2026-12-16"), ...rec })];
  const m = model({ calls: two, appts: [appt(two[1]!)] }), said = (id: string) => m.flags.find((f) => f.id === id && /No outcome/.test(f.what))!.what;
  assert.equal(v(m, "showed"), 0);
  assert.match(said("old"), /there's a recording/);
  assert.equal(said("new"), "No outcome logged");
  // a closed result copied onto a time still to come is one close, on the day it happened
  const sold = [call({ id: "old", appointment_id: "a", day: "2026-12-10", disposition: "closed_won" }), call({ id: "new", appointment_id: "a", day: "2026-12-30", outcome: "scheduled", disposition: "closed_won", updated_at: at("2026-12-10", 20) })];
  assert.deepEqual(model({ calls: sold, appts: [appt(sold[1]!)] }).sales.map((s) => s.day), ["2026-12-10"]);
});

test("a past call with no outcome is not logged, whatever the evidence, and Zoom never changes a count", () => {
  const a = call({ outcome: null }), b = call({ contact_id: "bob", outcome: "no_show" }), who = [{ name: "Bob Ray", email: "bob@example.com", minutes: 40 }];
  const m = model({ calls: [a, b], zoomCalls: [a, b].map((c) => ({ appointment_id: c.appointment_id, start_at: c.slot_at!, who })) });
  assert.deepEqual([v(m, "showed"), v(m, "unlogged"), v(m, "noshow")], [0, 1, 1]);
  assert.ok(m.flags.some((f) => /^No outcome logged, but Zoom/.test(f.what)) && m.flags.some((f) => /^Marked no-show, but Zoom/.test(f.what)));
});

test("GHL's calendar mark against the Sales Call is listed and changes nothing, and only speaks for the booking's current time", () => {
  const off = call({ outcome: "cancelled" }), moved = call({ contact_id: "bob", outcome: "rescheduled" }), old = call({ contact_id: "cat", outcome: "cancelled" });
  const m = model({ calls: [off, moved, old], appts: [appt(off, { appointment_status: "showed" }), appt(moved, { appointment_status: "showed" }), appt(old, { appointment_status: "showed", start_at: at("2026-12-15") })] });
  assert.deepEqual([v(m, "showed"), v(m, "cancelled"), v(m, "rescheduled")], [0, 2, 1]);
  assert.deepEqual(m.flags.filter((f) => /calendar says/.test(f.what)).map((f) => f.what), ["Marked cancelled, but GHL's calendar says they showed", "Marked rescheduled, but GHL's calendar says they showed"]);
});

test("close rate is people who closed over people who showed; closes per booked call is over every call that was due", () => {
  const m = model({ calls: [call({ day: "2026-12-03", disposition: "follow_up" }), call({ day: "2026-12-08", disposition: "closed_won" }), call({ contact_id: "bob" }), call({ contact_id: "cat", outcome: "no_show" }), call({ contact_id: "cat", day: "2026-12-28", outcome: null })] });
  const x = numbers(m, DEC);
  assert.deepEqual([x.closeRate!.num, x.closeRate!.den, x.callClose!.num, x.callClose!.den], [1, 2, 1, 4]);
  assert.deepEqual([x.showRate!.num, x.showRate!.den], [2, 3]);
});

test("one sale filed on several calls is one close; a payment in between makes it two", () => {
  const two = [call({ day: "2026-12-03", disposition: "closed_won" }), call({ day: "2026-12-12", disposition: "closed_won" })];
  assert.equal(v(model({ calls: two }), "closes"), 1);
  assert.equal(v(model({ calls: two, ghlPayments: [pay({ day: "2026-12-05" })] }), "closes"), 2);
  // paid at the very time of the second call: that's the first sale being paid, not a second one
  assert.equal(v(model({ calls: two, ghlPayments: [pay({ occurred_at: two[1]!.slot_at })] }), "closes"), 1);
});

test("cash is high ticket only, a small payment counts when its buyer closed, pending is not cash", () => {
  const closed = [call({ disposition: "closed_won" })], small = { total: 500, product_id: "dep", product_title: "Deposit" };
  assert.equal(v(model({ calls: closed, whop: [whop(small)] }), "cash"), 500);
  const open = model({ calls: [call({})], whop: [whop(small)] });
  assert.equal(v(open, "cash"), 0);
  assert.ok(open.flags.some((f) => /payment not counted/.test(f.what)));
  const m = model({ calls: closed, ghlPayments: [pay({ status: "pending", amount: 3000 }), pay({}), pay({ type: "refund", amount: 500 })] });
  assert.deepEqual([v(m, "cash"), v(m, "pending")], [1500, 3000]);
});

test("a deposit is a close only with the toggle on, and still one close once it becomes a sale", () => {
  const dep = pay({ type: "deposit", amount: 1000, day: "2026-12-04" });
  const waiting = model({ calls: [call({ day: "2026-12-04" })], ghlPayments: [dep] });
  assert.deepEqual([v(waiting, "closes"), v(waiting, "closes", { deposits: true }), v(waiting, "deposits")], [0, 1, 1]);
  const sold = model({ calls: [call({ day: "2026-12-04" }), call({ day: "2026-12-10", disposition: "closed_won" })], ghlPayments: [dep] });
  assert.deepEqual(closesOf(sold, true).map((s) => s.day), ["2026-12-04"]);
});

test("a missing contract value is unknown, not $0", () => {
  const none = model({ calls: [call({ disposition: "closed_won" })] });
  assert.equal(v(none, "revenue"), null);
  const some = numbers(model({ calls: [call({ disposition: "closed_won", contract_value: 6000 }), call({ contact_id: "bob", disposition: "closed_won" })] }), DEC).revenue!;
  assert.deepEqual([some.value, some.plus], [6000, true]);
});

test("return on ad spend leaves out 3-day event buyers, within 45 days of their ticket only", () => {
  const spend = [{ day: "2026-12-10", campaign_id: "1", campaign: "Camp A", spend: 1000, views: 100 }], calls = [call({ disposition: "closed_won" }), call({ contact_id: "bob", disposition: "closed_won" })], ghlPayments = [pay({}), pay({ contact_id: "bob" })];
  const go = (paid_at: Date) => { const m = model({ calls, spend, ghlPayments, tickets: [{ contact_id: "bob", paid_at }] }); return [v(m, "roas"), v(m, "cash"), v(m, "eventCash")]; };
  assert.deepEqual(go(at("2026-11-20")), [2, 4000, 2000]);
  assert.deepEqual(go(at("2026-09-01")), [4, 4000, 0]);
  // an event buyer with no call: the 45 days run back from the first payment, and they're listed
  const lone = model({ spend, ghlPayments: [pay({ contact_id: "cat" })], tickets: [{ contact_id: "cat", paid_at: at("2026-11-20") }] });
  assert.equal(v(lone, "eventCash"), 2000);
  assert.ok(lone.flags.some((f) => /3-day event ticket, but has no Sales Call/.test(f.what)));
});

test("with nothing spent there is no cost, not a cost of $0", () => {
  const x = numbers(model({ regs: [reg({ utm_source: null, utm_campaign: null })] }), DEC).costPerLead!;
  assert.equal(x.value, null);
});

test("someone who registers twice is one registrant, under their first campaign in the dates", () => {
  const m = model({ regs: [reg({ day: "2026-12-02" }), reg({ day: "2026-12-09", contact_id: null, utm_campaign: "Camp B" }), reg({ contact_id: null, email: null, full_name: "No Reach" })], spend: [{ day: "2026-12-05", campaign_id: "1", campaign: "Camp A", spend: 100, views: 10 }] });
  assert.equal(v(m, "leads"), 1);
  assert.equal(v(m, "leads", {}, { from: "2026-12-08", to: "2026-12-10" }), 1);
  assert.equal(byCampaign(m, DEC).reduce((t, r) => t + r.m.leads!.value!, 0), 1);
});

test("a webinar with nothing typed or seen has no data, and Zoom beats the typed count", () => {
  const s = (d: string) => at(d, 17), regs = [reg({ session_at: s("2026-12-03") }), reg({ contact_id: "bob", email: "bob@example.com", full_name: "Bob Ray", session_at: s("2026-12-09") })];
  const m = model({ regs, attendees: [{ session_at: s("2026-12-03"), person: "z1", contact_id: "ann", name: null, stayed: true }], sheet: [{ day: "2026-12-03", show_ups: 9, sales: 2, cash: 194 }] });
  const on = (d: string) => numbers(m, { from: d, to: d });
  assert.deepEqual([on("2026-12-03").attended!.value, on("2026-12-03").frontSales!.value], [1, 2]);
  assert.deepEqual([on("2026-12-09").attended!.value, on("2026-12-09").frontSales!.value, on("2026-12-09").attendRate!.value], [null, null, null]);
});

test("every prospect is in one bucket, and closers plus no closer make the total", () => {
  const m = model({ calls: [call({}), call({ day: "2026-12-12", outcome: "cancelled" }), call({ contact_id: "bob", closer: "lou", outcome: "rescheduled" }), call({ contact_id: "cat", closer: null, outcome: null }), call({ contact_id: "cat", closer: "lou", day: "2026-12-26", outcome: null })], ghlPayments: [pay({}), pay({ contact_id: "zed" })] });
  const x = numbers(m, DEC), sum = PARTS.booked!.keys.reduce((t, k) => t + x[k]!.value!, 0), t = byCloser(m, DEC);
  assert.equal(sum, x.booked!.value);
  assert.equal(t.rows.reduce((a, r) => a + r.m.cash!.value!, 0), x.cash!.value);
  assert.equal(t.rows.reduce((a, r) => a + r.m.booked!.value!, 0) - t.overlap, x.booked!.value);
  assert.deepEqual([t.rows.at(-1)!.key, t.rows.at(-1)!.left], ["lou", true]);
});

test("the cancellations toggle adds only people who never came back", () => {
  const m = model({ calls: [call({}), call({ contact_id: "bob", outcome: "cancelled" }), call({ contact_id: "cat", day: "2026-12-03", outcome: "cancelled" }), call({ contact_id: "cat", day: "2027-01-05", outcome: null })] });
  assert.deepEqual([numbers(m, DEC).showRate!.den, numbers(m, DEC, { cancels: true }).showRate!.den], [1, 2]);
});

test("a follow-up is owed until they buy or book", () => {
  const f = call({ disposition: "follow_up" });
  assert.equal(followUps(model({ calls: [f] })).length, 1);
  assert.equal(followUps(model({ calls: [f, call({ day: "2026-12-28", outcome: null })] })).length, 0);
  assert.equal(followUps(model({ calls: [f], ghlPayments: [pay({})] })).length, 0);
});

test("days are Pacific: a late evening call and payment belong to that day", () => {
  assert.equal(dayOf(new Date("2026-12-11T07:30:00Z")), "2026-12-10");
  const m = model({ calls: [call({ slot_at: new Date("2026-12-11T07:30:00Z"), updated_at: new Date("2026-12-11T08:30:00Z"), disposition: "closed_won" })], ghlPayments: [pay({ occurred_at: new Date("2026-12-11T07:45:00Z") })] }), day = { from: "2026-12-10", to: "2026-12-10" };
  assert.deepEqual([v(m, "closes", {}, day), v(m, "cash", {}, day)], [1, 2000]);
});

test("nothing is compared with days before tracking, and dates before it say so", () => {
  const m = model({ calls: [call({ day: "2026-11-20" }), call({ contact_id: "bob" })] });
  assert.equal(fair(m, "showed", { from: "2026-11-01", to: "2026-11-30" }), false);
  assert.equal(fair(m, "showed", { from: "2026-11-20", to: "2026-11-30" }), true);
  const early = numbers(m, { from: "2026-09-01", to: "2026-09-30" }).showed!;
  assert.equal(early.value, null);
  assert.match(early.none!, /Call results start Nov 20/);
});

test("changes read as a percent with what it was, and say when the sample is small", () => {
  const pct = (num: number, den: number) => ({ kind: "pct" as const, value: num / den, num, den, rows: [], list: "people" as const }), show = (m: { value: number | null }) => `${Math.round(m.value! * 100)}%`;
  assert.deepEqual(compare(pct(66, 100), pct(60, 100), "up", show), { text: "Up 10%, was 60%.", good: true });
  assert.deepEqual(compare(pct(66, 100), pct(60, 100), "flat", show).good, null);
  assert.equal(compare(pct(2, 3), pct(60, 100), "up", show).text, "Up 11%, was 60%. Statistically insignificant.");
});

test("every level of a drill-down shows the number its row showed, down to one person's records", () => {
  const m = model({ calls: [call({ disposition: "closed_won", contract_value: 5000 }), call({ contact_id: "bob", closer: "lou" }), call({ contact_id: "cat", day: "2026-12-14", outcome: "no_show" })], regs: [reg({}), reg({ contact_id: "bob", email: "bob@example.com", full_name: "Bob Ray", utm_campaign: "Camp, B" })], ghlPayments: [pay({}), pay({ contact_id: "bob" })], spend: [{ day: "2026-12-05", campaign_id: "1", campaign: "Camp A", spend: 1000, views: 100 }] });
  let seen = 0;
  const walk = (steps: Step[], depth: number) => {
    const p = read(write(steps), m, DEC, {});
    assert.ok(p, write(steps));
    const now = numbers(m, p.now.range, p.now.opts)[p.now.metric]!;
    for (const s of splitsOf(m, p.now, m.today)) for (const r of s.rows) {
      const q = read(write([...steps, r.step]), m, DEC, {});
      assert.ok(q, write([...steps, r.step]));
      assert.equal(numbers(m, q.now.range, q.now.opts)[q.now.metric]!.value, r.m.value);
      seen++;
      if (depth) walk([...steps, r.step], depth - 1);
    }
    for (const r of now.rows.slice(0, 3)) if (r.personId && m.people[r.personId]) { const who = personOf(m, r.personId)!; assert.ok(countedIn(p.now.metric, now, r.personId, who).size, `${p.now.metric}: ${r.personId}`); }
  };
  for (const k of KEYS) { walk([["m", k]], 1); for (const x of partsOf(k, numbers(m, DEC), true)) assert.ok(DEF[x], x); }
  assert.ok(seen > 100);
});

test("a link to something that isn't there opens nothing", () => {
  const m = model({ calls: [call({})] });
  for (const p of ["m:nope", "closer:kim", "m:cash~closer:nobody", "m:cash~t:2026-13-01_2026-14-01", "m:cash~t:2025-01-01_2025-01-02", "m:leads~closer:kim", "m:cash~p:nobody", "m:%E0%A4%A", "m:constructor", "s:late"]) assert.equal(read(p, m, DEC, {}), null, p);
});

test("a bad date link opens the usual 30 days, and odd dates are kept to days that can have data", () => {
  const t = "2026-12-20", s = "2026-08-01", usual = rangeOf("last-30", t, s), days = (k: string) => { const { from, to } = rangeOf(k, t, s); return { from, to }; };
  for (const k of ["2026-13-45_2026-14-01", "2026-02-30_2026-03-01", "last-9999999999", "last-0", "constructor", ""]) assert.deepEqual(rangeOf(k, t, s), usual, k);
  assert.deepEqual(days("0202-12-01_2026-12-20"), { from: s, to: t });
  assert.deepEqual(days("2026-12-19_2026-12-10"), { from: "2026-12-10", to: "2026-12-19" });
  assert.equal(stepOf(rangeOf("this-month", t, s), -1, t, s), "last-month");
  assert.deepEqual(beforeOf(rangeOf("last-30", t, s), s, t), { from: "2026-10-22", to: "2026-11-20" });
  assert.equal(buckets(rangeOf("last-30", t, s), t).list.reduce((a: number, b: Range) => a + (Date.parse(b.to) - Date.parse(b.from)) / 864e5 + 1, 0), 30);
});

test("every number on a page is defined, and METRICS.md says the same as the page", () => {
  for (const r of Object.values(ROLES)) for (const k of [...r.top, ...r.cards.flatMap((c) => [...c.nums, ...c.chart])]) assert.ok(DEF[k], `${k} has no definition`);
  assert.deepEqual(new Set(KEYS), new Set(DEFS.map((d) => d.key)));
  const md = readFileSync(new URL("../../../dashboards/trc-v2/METRICS.md", import.meta.url), "utf8");
  for (const d of DEFS) assert.ok(md.includes(`| ${d.name} | ${d.def}`), `METRICS.md is out of step on ${d.name}`);
});

test("/v2's styles can't reach the current pages", () => {
  const root = new URL("../../../", import.meta.url), main = new URL("src/app/(main)/", root);
  assert.ok(!existsSync(new URL("postcss.config.mjs", root)), "a PostCSS config at the root would put the current pages' CSS through Tailwind");
  const files = readdirSync(main, { recursive: true }).map(String).filter((f) => /\.(tsx|css)$/.test(f));
  assert.ok(files.length >= 9);
  for (const f of files) assert.doesNotMatch(readFileSync(new URL(f, main), "utf8"), /(src|lib|\.\.)\/v2|tailwind|themes\/trc/, f);
});

test("the setter report's lists add up to its numbers, and no email leaves the server", () => {
  const session = at("2026-12-15", 17), who = [["ann", true], ["bob", false], ["cat", false]] as const;
  const inputs: Inputs = {
    now: NOW, registrations: who.map(([id]) => ({ contactId: id, email: `${id}@example.com`, createdAt: at("2026-12-14"), sessionAt: session })), appointments: [{ contactId: "bob", email: null, bookedAt: at("2026-12-17"), startAt: at("2026-12-19") }],
    zoomAttended: new Set(who.filter(([, came]) => came).map(([id]) => `c:${id}|${session.toISOString()}`)), zoomSessions: new Map([[session.toISOString(), at("2026-12-15", 19)]]),
    fields: new Map(who.map(([id]) => [id, { attendance: null, sessionStart: null, lastOutcome: null, nextCallDue: id === "cat" ? "2026-12-19" : null, entryReason: "Webinar no-show" }])),
  };
  const dial = (contactId: string, d: string, h: number): Message => ({ contactId, channel: "call", direction: "outbound", source: null, userId: "u1", status: "completed", durationS: 60, at: at(d, h) });
  const built = buildEpisodes(inputs), messages = [dial("bob", "2026-12-16", 18), dial("cat", "2026-12-16", 18), dial("cat", "2026-12-17", 18)];
  const data = { ...built, inputs, gaps: [], messages, team: new Set(["u1"]), sales: [], credited: creditSales(built.episodes, [], () => false), zoomJoiners: new Map(), teamNames: new Map([["u1", "pat@example.com"]]), names: new Map([["ann", "Ann Lee"], ["bob", "bob@example.com"]]) } as unknown as SetterData;
  const r = setterWeek(data, "2026-12-16", NOW, null, "https://ghl.example/");
  assert.equal(r.week, "2026-12-14");
  assert.ok(!JSON.stringify(r).includes("@"));
  for (const u of r.rules) for (const s of [...r.segments.map((g) => g.key), "all" as const]) {
    const c = u.cells[s]; if (!c || c.value === null) continue;
    const list = s === "all" ? r.people : r.leads.filter((l) => l.week && l.seg === s);
    assert.equal(list.reduce((t, l) => t + (l.n[u.key] ?? 0), 0), u.per ? c.num : c.value, `${u.key} ${s}`);
  }
  const cell = (k: string, s: "no_show" | "attended_no_book") => r.rules.find((u) => u.key === k)!.cells[s]!.value;
  assert.deepEqual([cell("leads", "no_show"), cell("contacted", "no_show"), cell("calls", "no_show"), cell("booked", "no_show"), cell("leads", "attended_no_book")], [2, 2, 3, 1, 1]);
  assert.deepEqual([r.registrants.length, r.registrants.filter((x) => x.got === "Attended").length, r.team[0]!.days], [3, 1, [0, 0, 2, 1, 0, 0, 0]]);
  assert.deepEqual(r.leads.filter((l) => l.due).map((l) => l.due), ["2026-12-19"]);
});
