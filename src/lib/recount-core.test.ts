import { test } from "node:test";
import assert from "node:assert/strict";
import { attendanceCheck, callsCheck, cashCheck, drift, driftLines, mayRemove, peopleOf, registrantsCheck, spendCheck, stripeCheck, type Reg, type ZoomEvent } from "./recount-core.ts";
import { buildPeople, countPartials, registrantsBySession } from "./partials.ts";

const D = (s: string) => new Date(s);
const from = D("2026-12-01T08:00:00Z"), to = D("2026-12-28T20:00:00Z");
const reg = (id: string, name: string | null, email: string | null, more: Partial<Reg> = {}): Reg => ({ id, name, email, phone: null, contact_id: null, created_at: D("2026-12-10T20:00:00Z"), session_at: D("2026-12-14T19:00:00Z"), ...more });

test("the second count of people agrees with the page's own, however records are tied together", () => {
  // made-up people from a small pool of names, emails, phones and contacts, so every way of being one person comes up
  let seed = 7;
  const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const some = <T,>(xs: T[]) => (rnd(4) ? xs[rnd(xs.length)]! : null);
  const names = Array.from({ length: 12 }, (_, i) => `Person ${"abcdefghijkl"[i]}`), emails = Array.from({ length: 25 }, (_, i) => `p${i}@x.com`), phones = Array.from({ length: 20 }, (_, i) => `55512340${10 + i}`), contacts = Array.from({ length: 30 }, (_, i) => `k${i}`);
  for (let round = 0; round < 40; round++) {
    const regs = Array.from({ length: 60 }, (_, i) => reg(`r${i}`, some(names), some(emails), { phone: some(phones), contact_id: some(contacts), session_at: D(`2026-12-${14 + rnd(3)}T19:00:00Z`) }));
    const books = Array.from({ length: 20 }, (_, i) => ({ id: `a${i}`, name: some(names), email: some(emails), phone: some(phones), contact_id: some(contacts), start_at: from }));
    const people = buildPeople(regs.map((r) => ({ ...r, submission_id: r.id, full_name: r.name, utm_source: null, utm_campaign: null, utm_content: null, utm_term: null })), books.map((b) => ({ ...b, full_name: b.name })));
    const page = { period: countPartials(people, from, to, new Set(), String).registrants, sessions: [...registrantsBySession(people, from, to).bySession].map(([k, n]) => ({ session_at: D(k), registrants: n })) };
    assert.deepEqual(registrantsCheck({ regs, bookings: books, from, to, fixed: [], page }).items, [], `round ${round}`);
  }
});

test("a wrong registrant count is named, and so is a registration with no date", () => {
  const regs = [reg("1", "Ann Lee", "ann@x.com"), reg("2", "ann lee", "ANN@x.com"), reg("3", "Bo Ray", "bo@x.com"), reg("4", "Cy Fox", "cy@x.com", { session_at: null })];
  assert.equal(new Set(peopleOf(regs, []).values()).size, 3);
  const c = registrantsCheck({ regs, bookings: [], from, to, fixed: [], page: { period: 4, sessions: [{ session_at: D("2026-12-14T19:00:00Z"), registrants: 3 }] } });
  assert.equal(c.status, "off");
  assert.deepEqual(c.items, ["Registered in these dates: the page says 4, the recount says 3", "Dec 14, 11 AM webinar: the page says 3 registered, the recount says 2"]);
  assert.match(c.notes[0]!, /^1 of them sent the form without/);
});

test("attendance: team, bots and second names are not counted twice, and a workshop counted as the webinar stands out", () => {
  const at = (d: number) => D(`2026-12-${String(d).padStart(2, "0")}T19:00:00Z`);
  const ev = (uuid: string, d: number, name: string): ZoomEvent => ({ uuid, zoom_type: "meeting", topic: "Room", key: `name:${name.toLowerCase()}`, email: null, name, event: "meeting.participant_joined", at: at(d) });
  const events = [ev("a", 8, "Ann Lee"), ev("a", 8, "AnnLee"), ev("a", 8, "Bo Ray"), ev("a", 8, "Tiffany Rose"), ev("a", 8, "Fathom Notetaker"), ...Array.from({ length: 10 }, (_, i) => ev("w", 9, `Guest ${"abcdefghij"[i]} Smith`))];
  const session = (d: number, registrants: number, attendees: number | null, source: string | null = "zoom") => ({ session_at: at(d), registrants, attendees, attendance_source: source });
  const run = (sessions: ReturnType<typeof session>[]) => attendanceCheck({ sessions, events, now: to, team: new Set(), teamNames: new Set(["tiffanyrose"]), webinarRooms: new Set(["a", "w"]),
    sessionOf: new Map([["a", +at(8)]]), contactOf: new Map([["a|name:ann lee", "k1"], ["a|name:annlee", "k1"]]) });
  const good = run([session(8, 6, 2), session(10, 12, null, null)]);
  assert.equal(good.status, "match");
  assert.deepEqual(good.notes.map((n) => n.split(":")[0]!.slice(0, 20)), ["Dec 10, 11 AM webina", "\"Room\" on Dec 9, 11 "]);
  assert.deepEqual(run([session(8, 6, 3)]).items, ["Dec 8, 11 AM webinar: the page says 3 attended, Zoom's joins say 2"]);
  const rates = [session(10, 100, 34, "tracker"), session(11, 100, 30, "tracker"), session(12, 100, 36, "tracker"), session(15, 47, 45, "tracker")];
  assert.match(run(rates).items.join(), /^Dec 15.*96% attended, when 34% is typical/);
});

test("spend: a day that differs from Meta is named, today is left alone", () => {
  const o = { from: "2026-12-01", to: "2026-12-03", today: "2026-12-03", fixed: [] };
  const meta = new Map([["2026-12-01", 100.02], ["2026-12-02", 50]]);
  assert.equal(spendCheck({ ...o, meta, stored: new Map([["2026-12-01", 100], ["2026-12-02", 50], ["2026-12-03", 9]]), pageTotal: 159 }).status, "match");
  assert.deepEqual(spendCheck({ ...o, meta, stored: new Map([["2026-12-01", 100]]), pageTotal: 100 }).items, ["2026-12-02: the page has $0.00, Meta says $50.00"]);
});

test("cash: every way a sale has gone missing before is named", () => {
  const day = D("2026-12-10T20:00:00Z");
  const w = (id: string, net: number, more = {}) => ({ id, status: "paid", email: `${id}@x.com`, product_title: "Ignite", paid_at: day, created_at: day, net, excluded: false, ...more });
  const g = (id: string, transaction_id: string | null, processor: string, amount: number, contact_id: string, more = {}) => ({ id, transaction_id, processor, type: "paid_in_full", status: "succeeded", amount, occurred_at: day, contact_id, excluded: false, ...more });
  const base = { from, to, now: to, fixed: [], closes: [], paidContacts: new Set(["k1", "k2"]), whop: [w("w1", 9000)], ghl: [g("g1", "w1", "whop", 9000, "k1"), g("g2", "o1", "shopify", 7777, "k2")],
    page: { total: 16777, payments: [{ id: "w1", net_usd: 9000, paid_at: day }, { id: "ghl_payment:g2", net_usd: 7777, paid_at: day }] } };
  assert.equal(cashCheck(base).status, "match");
  const items = (o: object) => cashCheck({ ...base, ...o }).items;
  assert.deepEqual(items({ whop: [...base.whop, w("w9", 5000)] }), ["w9@x.com paid $5,000.00 on Whop on 2026-12-10 and isn't on the page"]);
  assert.match(items({ ghl: [...base.ghl, g("g3", "z1", "zapier", 9997, "k3")] }).join(), /^\$9,997\.00 on 2026-12-10 \(zapier.*isn't on the page$/);   // a processor the page doesn't read
  assert.deepEqual(items({ ghl: [g("g1", "w1", "whop", 9500, "k1"), base.ghl[1]!] }), ["w1@x.com: Whop took $9,000.00, GHL's Payment record says $9,500.00"]);
  assert.match(items({ ghl: [base.ghl[1]!] }).join(), /has no Payment record in GHL$/);
  assert.match(items({ closes: [{ contact_id: "k4", name: "Dee Moss", slot_at: day, disposition: "closed_won" }] }).join(), /^Dee Moss was closed on 2026-12-10 and no payment/);
  assert.match(items({ page: { ...base.page, total: 17000 } }).join(), /add up to \$16,777\.00, the card says \$17,000\.00/);
});

test("stripe: a charge nobody linked to a buyer is named (two of $2,000 on Dec 31 were missing and every check matched)", () => {
  const at = D("2026-12-10T20:00:00Z"), s = +at / 1000;
  const ch = (id: string, usd: number, more = {}) => ({ id, amount: usd * 100, status: "succeeded", livemode: true, created: s, invoice: null, description: "Ignite 4M", billing_details: { name: null, email: null }, payment_method_details: { card: { brand: "visa", last4: "0136" } }, ...more });
  const run = (charges: ReturnType<typeof ch>[], now = to) => stripeCheck({ charges, ghl: [{ transaction_id: "ch_1", status: "succeeded" }, { transaction_id: "ch_f", status: "failed" }], from, to, now });
  const good = run([ch("ch_1", 9997)]);
  assert.deepEqual([good.status, good.detail], ["match", "1 one-time charges of $1,000 or more, $9,997.00."]);
  const off = run([ch("ch_1", 9997), ch("ch_2", 2000)]);
  assert.equal(off.status, "off");
  assert.deepEqual(off.items, ["$2,000.00 on Stripe on Dec 10, 12 PM (no name on it, Ignite 4M, visa 0136, ch_2) has no Payment record in GHL, so it isn't on the page. If it has an Unlinked payment post in Slack, link it to its buyer there. If it doesn't, the engine never recorded it"]);
  assert.equal(run([ch("ch_f", 2000)]).status, "off");   // a failed record is not the sale
  // small, failed, test, refunded, outside the dates: nothing to say
  assert.equal(run([ch("a", 999.75), ch("b", 9997, { status: "failed" }), ch("c", 9997, { livemode: false }), ch("d", 9997, { amount_refunded: 999700 }), ch("e", 9997, { created: +from / 1000 - 60 }), ch("f", 9997, { captured: false })]).status, "match");
  const yen = run([ch("g", 1500, { currency: "jpy" })]);
  assert.deepEqual([yen.status, yen.notes.length], ["match", 1]);
  const renewal = run([ch("ch_9", 1500, { invoice: "in_1" })]);
  assert.deepEqual([renewal.status, renewal.notes.length], ["match", 1]);
  assert.equal(run([ch("ch_2", 2000)], new Date(+at + 3600_000)).status, "match");   // an hour old: the record may not be written yet
});

test("calls: a result that contradicts the Sales Call, and a booking the page lost", () => {
  const at = D("2026-12-10T20:00:00Z");
  const call = { appointment_id: "a1", name: "Ann Lee", start_at: at, attended: false, attended_by: "zoom", cancelled: false };
  const o = { calls: [call], filed: [{ appointment_id: "a1", slot_at: at, outcome: "showed" }], booked: [{ id: "a1", name: null, start_at: at }], from, to, now: to, fixed: [] };
  assert.deepEqual(callsCheck(o).items, ["Ann Lee, Dec 10, 12 PM: the page says no-show (from zoom), the Sales Call says showed"]);
  assert.equal(callsCheck({ ...o, calls: [{ ...call, attended: true }] }).status, "match");
  assert.equal(callsCheck({ ...o, calls: [], filed: [] }).items.length, 1);
});

test("what a full read corrected: late rows, removed rows, old rows that changed, and nothing the hourly read would have caught", () => {
  const s = (mark: string, at: number, name: string) => ({ mark, at, name });
  const d = drift(new Map([["a", s("$10", 1, "A")], ["b", s("$10", 1, "B")], ["n", s("$1", 90, "N")]]), new Map([["a", s("$20", 1, "A")], ["c", s("$5", 40, "C")], ["new", s("$5", 99, "New")], ["n", s("$2", 90, "N")]]), 95, 80);
  assert.deepEqual(d, { added: ["C"], gone: ["B"], changed: ["A: $10 is now $20"] });
  assert.equal(driftLines("rows", d).length, 3);
  assert.deepEqual([mayRemove(10, 20), mayRemove(11, 50), mayRemove(30, 400)], [true, false, true]);
});

test("a form entry deleted in GHL, a high but possible attendance, and money relayed under another name are not reported as wrong", () => {
  const r = registrantsCheck({ regs: [reg("1", "Ann Lee", "ann@x.com")], bookings: [], from, to, fixed: [], gone: ["Ann Lee"], page: { period: 1, sessions: [] } });
  assert.equal(r.status, "match");
  assert.match(r.notes[0]!, /deleted in GHL: Ann Lee/);
  const s = (d: number, attendees: number) => ({ session_at: D(`2026-12-${d}T19:00:00Z`), registrants: 100, attendees, attendance_source: "tracker" });
  const a = attendanceCheck({ sessions: [s(10, 45), s(11, 20), s(12, 20)], events: [], now: to, team: new Set(), teamNames: new Set(), webinarRooms: new Set(), sessionOf: new Map(), contactOf: new Map() });
  assert.deepEqual([a.status, a.notes.length], ["match", 1]);
  const day = D("2026-12-10T20:00:00Z");
  const c = cashCheck({ from, to, now: to, fixed: [], closes: [], paidContacts: new Set(), page: { total: 9000, payments: [{ id: "w1", net_usd: 9000, paid_at: day }] },
    whop: [{ id: "w1", status: "paid", email: "a@x.com", product_title: "Ignite", paid_at: day, created_at: day, net: 9000, excluded: false }],
    ghl: [{ id: "g1", transaction_id: "w1", processor: "whop", type: null, status: "succeeded", amount: 9000, occurred_at: day, contact_id: "k", excluded: false }, { id: "g2", transaction_id: "z", processor: "commas", type: null, status: "succeeded", amount: 9000, occurred_at: day, contact_id: "k", excluded: false }] });
  assert.equal(c.status, "match");
});

test("a payment counted on another day than its GHL Payment record is named, and a financed sale still clearing is not an error", () => {
  const took = D("2026-12-11T00:04:00Z"), cleared = D("2026-12-11T09:34:00Z");
  const run = (page: Date, w: { status: string; substatus?: string; paid_at: Date | null; method: string }, record = "succeeded") => cashCheck({
    from, to, now: to, fixed: [], closes: [], paidContacts: new Set(), page: { total: 9997, payments: [{ id: "w1", net_usd: 9997, paid_at: page }] },
    whop: [{ id: "w1", email: "r@x.com", product_title: "Ignite", created_at: took, net: 9997, excluded: false, ...w }],
    ghl: [{ id: "g1", transaction_id: "w1", processor: "whop", type: "paid_in_full", status: record, amount: 9997, occurred_at: took, contact_id: "k", excluded: false }] }).items;
  assert.deepEqual(run(took, { status: "paid", paid_at: cleared, method: "claritypay" }), []);
  assert.deepEqual(run(cleared, { status: "paid", paid_at: cleared, method: "claritypay" }), ["r@x.com: the page counts $9,997.00 on 2026-12-11, GHL's Payment record says 2026-12-10"]);
  assert.deepEqual(run(took, { status: "open", substatus: "pending", paid_at: null, method: "claritypay" }), []);
  assert.equal(run(took, { status: "open", substatus: "pending", paid_at: null, method: "claritypay" }, "failed").length, 1);
  // not financed: Whop's own day stands, whatever day the record has
  assert.deepEqual(run(cleared, { status: "paid", paid_at: cleared, method: "us_bank_account" }), []);
  // still clearing, with the same money relayed under another name and a second, later record
  const g = (id: string, more: object) => ({ id, transaction_id: "w1", processor: "whop", type: "paid_in_full", status: "succeeded", amount: 9997, occurred_at: took, contact_id: "k", excluded: false, ...more });
  assert.deepEqual(cashCheck({ from, to, now: to, fixed: [], closes: [], paidContacts: new Set(), page: { total: 9997, payments: [{ id: "w1", net_usd: 9997, paid_at: took }] },
    whop: [{ id: "w1", status: "open", substatus: "pending", method: "claritypay", email: "r@x.com", product_title: "Ignite", paid_at: null, created_at: took, net: 9997, excluded: false }],
    ghl: [g("g1", {}), g("g2", { transaction_id: "z", processor: "commas" }), g("g3", { occurred_at: D("2026-12-13T20:00:00Z") })] }).items, []);
  // a record dated after it was paid, and paid before these dates: not missing from the page
  assert.deepEqual(cashCheck({ from, to, now: to, fixed: [], closes: [], paidContacts: new Set(), page: { total: 0, payments: [] },
    whop: [{ id: "w1", status: "paid", method: "splitit", email: "r@x.com", product_title: "Ignite", paid_at: D("2026-11-20T20:00:00Z"), created_at: D("2026-11-20T19:00:00Z"), net: 9997, excluded: false }],
    ghl: [g("g1", {})] }).items, []);
});
