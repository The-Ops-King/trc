import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SALES_TRACKER } from "./config.ts";
import { bookingRows, bookingsWithoutRecord, cashMismatches, cashOf, classify, contractOf, markClientCalls, markEventCalls, markSecondCloses, paidThroughStripe, moneyRows, isProspect, isShopPay, paidThroughShopPay, numbers, packageFromProducts, packageKey, salesCallRow, trackerPayments, zoomWithoutRecord, type Appt, type Person, type ZoomSeen } from "./sales-tracker.ts";

// The live TRC Sales Call records on 2026-11-20 (names, notes and links taken out), Nick's and one of Tiffany's.
const raw = JSON.parse(readFileSync(new URL("./fixtures/sales-calls-2026-11-20.json", import.meta.url), "utf8"));
const rows = raw.map(salesCallRow);
const NOW = new Date("2026-11-20T13:00:00Z");
const WEEK = [new Date("2026-11-16T08:00:00Z"), new Date("2026-11-23T08:00:00Z")] as const;   // Mon–Sun, Pacific
const CAL = ["7ZrKZZSaU9VvDxZ5X1h6", "klCwMLcf8vWsWTMOJyL6"];
const appts = new Map<string, Appt>();
const none = new Map<string, Person>();
const run = (o: Partial<Parameters<typeof classify>[3]> = {}, a = appts) =>
  classify(rows, a, none, { now: NOW, closers: ["nick"], calendars: CAL, basis: "evidence", shows: "salescall", ...o });

test("sales tracker: the week of Nov 16, counted from the live records", () => {
  const n = numbers(run(), WEEK[0], WEEK[1]);
  // showed: Razia (closed, outcome never filed), Austin (recorded, outcome never filed), Julie (recorded, then moved)
  assert.equal(n.showed, 3);
  assert.equal(n.noShow, 1);          // Alfred
  assert.equal(n.cancelled, 0);
  assert.equal(n.notFiled, 2);        // Pamela on the 18th, Liz on the 19th: nothing filed, not counted as no-shows
  assert.equal(n.onCalendar, 6);
  assert.equal(n.moved, 4);           // Razia x2, Pamela on the 17th, Daneza on the 20th: rescheduled slots, not calls
  assert.equal(n.upcoming, 4);        // Gwen, Anthony, Julie, Priya on the 20th
  assert.equal(n.people, 6);
  assert.equal(n.closes, 1);
  assert.equal(n.cashSalesCall, 12500);
  assert.equal(n.showRate, 3 / 4);    // over calls whose result is known
  assert.equal(n.closeRate, 1 / 6);   // over every call on the calendar
  assert.equal(n.objections.price, 2);
});

test("sales tracker: Tiffany's records are left out of every number", () => {
  const calls = run();
  assert.ok(calls.every((c) => c.closer === "nick"));
  assert.equal(calls.length, rows.length - 1);
});

test("sales tracker: filed only reads the outcomes as GHL has them", () => {
  const n = numbers(run({ basis: "filed" }), WEEK[0], WEEK[1]);
  assert.equal(n.showed, 0);
  assert.equal(n.notFiled, 4);        // Razia, Pamela, Liz, Austin
  assert.equal(n.moved, 5);           // Julie's recorded slot is a reschedule when read as filed
  assert.equal(n.onCalendar, 5);
});

test("sales tracker: a rescheduled slot with a recording is a call that happened, and the next slot is a follow-up", () => {
  const julie = run().filter((c) => c.appointment_id === "zKxulGK7HFJ8AF6lQuUn");
  assert.deepEqual(julie.map((c) => [c.status, c.followUp]), [["showed", false], ["upcoming", true]]);
  assert.ok(julie[0]!.flags.includes("moved_after_call"));
});

test("sales tracker: Zoom is read per slot from the meetings themselves (the live Zoom data of 2026-11-20)", () => {
  // what the dashboard's Zoom feed saw on Nick's bookings, a prospect in each (Razia on Nov 13 too, before any Sales Call existed)
  const z = (id: string, at: string, prospect = true): ZoomSeen => ({ appointment_id: id, start_at: new Date(at), prospect });
  const zoomSeen = [z("pkeC7HVL2O7tMd7s434b", "2026-11-13T17:59:16Z"), z("f8KR5gg7EiyJYFkHjCB5", "2026-11-16T19:00:13Z"), z("pkeC7HVL2O7tMd7s434b", "2026-11-16T20:00:07Z"),
    z("pkeC7HVL2O7tMd7s434b", "2026-11-17T18:00:25Z"), z("FaKyg2ziENmzdPTuLeRY", "2026-11-17T20:00:21Z"), z("MrwrS4MBf1vjGfkOAdDX", "2026-11-19T20:58:46Z")];
  const byId = (calls: ReturnType<typeof run>, ext: string) => calls.find((c) => c.external_id === ext)!;
  const ev = run({ zoomSeen });
  // Alfred: filed a no-show, Zoom saw him: flagged
  assert.ok(byId(ev, "f8KR5gg7EiyJYFkHjCB5").flags.includes("zoom_disagrees"));
  // Razia's noon slot, marked rescheduled: she was on Zoom, so the call happened there
  assert.equal(byId(ev, "pkeC7HVL2O7tMd7s434b@2026-11-16T20:00:00.000Z").status, "showed");
  assert.ok(byId(ev, "pkeC7HVL2O7tMd7s434b@2026-11-16T20:00:00.000Z").flags.includes("moved_after_call"));
  // her 10am slot two hours earlier is not that meeting's: still a reschedule
  assert.equal(byId(ev, "pkeC7HVL2O7tMd7s434b").status, "moved");
  // Pamela joined on the 17th; her booking moved to the 18th, where no meeting happened: the 18th is not a show
  assert.equal(byId(ev, "FaKyg2ziENmzdPTuLeRY").status, "showed");
  assert.equal(byId(ev, "FaKyg2ziENmzdPTuLeRY@2026-11-18T20:00:00.000Z").zoom, null);
  assert.equal(byId(ev, "FaKyg2ziENmzdPTuLeRY@2026-11-18T20:00:00.000Z").status, "not_filed");
  const zm = run({ zoomSeen, shows: "zoom" });
  assert.equal(byId(zm, "f8KR5gg7EiyJYFkHjCB5").status, "showed");
  assert.equal(byId(zm, "FaKyg2ziENmzdPTuLeRY@2026-11-18T20:00:00.000Z").status, "not_filed");
  // only the team or a bot in the meeting: nobody came
  const nobody = run({ zoomSeen: [z("H17kdNZcYJFV7HJiQjgp", "2026-11-19T19:01:00Z", false)], shows: "zoom" });
  assert.equal(byId(nobody, "H17kdNZcYJFV7HJiQjgp").status, "no_show");
  // Razia's Nov 13 call has no Sales Call: listed
  const ap = new Map<string, Appt>([["pkeC7HVL2O7tMd7s434b", { id: "pkeC7HVL2O7tMd7s434b", calendar_id: CAL[0]!, start_at: new Date("2026-11-17T18:00:00Z"), host_user_id: "nick-id", appointment_status: "confirmed" }]]);
  assert.deepEqual(zoomWithoutRecord(zoomSeen, rows, ap, { calendars: CAL, hostIds: ["nick-id"] }).map((x) => x.start_at.toISOString()), ["2026-11-13T17:59:16.000Z"]);
});

test("sales tracker: a note-taker bot and the team are not prospects on a Zoom call", () => {
  const team = (e: string | null) => e === "nick@tiffanyrosecoaching.com";
  assert.equal(isProspect({ name: "Nick's Fathom Notetaker", email: null }, team), false);
  assert.equal(isProspect({ name: "Nick Rowe", email: "nick@tiffanyrosecoaching.com" }, team), false);
  assert.equal(isProspect({ name: "Austin Seager", email: null }, team), true);
});

test("sales tracker: a booking with Nick as host and no Sales Call is listed", () => {
  const a: Appt[] = [
    { id: "f8KR5gg7EiyJYFkHjCB5", calendar_id: CAL[0]!, start_at: new Date("2026-11-16T19:00:00Z"), host_user_id: "nick-id", appointment_status: "confirmed" },
    { id: "missing", calendar_id: CAL[0]!, start_at: new Date("2026-11-18T19:00:00Z"), host_user_id: "nick-id", appointment_status: "confirmed" },
    { id: "cancelled", calendar_id: CAL[0]!, start_at: new Date("2026-11-18T19:00:00Z"), host_user_id: "nick-id", appointment_status: "cancelled" },
    { id: "tiffany", calendar_id: CAL[0]!, start_at: new Date("2026-11-18T19:00:00Z"), host_user_id: "tiff-id", appointment_status: "confirmed" },
  ];
  assert.deepEqual(bookingsWithoutRecord(a, rows, { now: NOW, calendars: CAL, hostIds: ["nick-id"], since: new Date("2026-11-01") }).map((x) => x.id), ["missing"]);
});

test("sales tracker: Whop cash counts only paid payments on or after the person's first call, and a difference is listed", () => {
  const people = new Map<string, Person>([["VFp3bKCAvcKH8Aj4Y3XM", { contact_id: "VFp3bKCAvcKH8Aj4Y3XM", name: "R", email: "r@x.com" }]]);
  const calls = classify(rows, appts, people, { now: NOW, closers: ["nick"], calendars: CAL, basis: "evidence", shows: "salescall" });
  const day = (d: Date) => new Date(d.getTime() - 24 * 3600_000);
  const pays = trackerPayments(calls, [
    { id: "leap", email: "R@x.com", paid_at: new Date("2026-11-01T00:00:00Z"), net_usd: 97, product_title: "Leap", method: "card" },
    { id: "p1", email: "r@x.com", paid_at: new Date("2026-11-17T09:34:50Z"), net_usd: 10000, product_title: "Ignite", method: "claritypay" },
    { id: "p2", email: "r@x.com", paid_at: new Date("2026-11-18T18:39:12Z"), net_usd: 2500, product_title: "Ignite", method: "sezzle" },
  ], day);
  assert.deepEqual(pays.map((p) => p.id), ["p1", "p2"]);
  assert.deepEqual(cashMismatches(calls, pays), []);
  assert.equal(cashMismatches(calls, pays.slice(0, 1)).length, 1);
});

test("sales tracker: a package written as its label is the same package as its key", () => {
  assert.equal(packageKey("Ignite + 4M bundle"), "ignite_4m_bundle");
  assert.equal(packageKey("ignite"), "ignite");
  assert.equal(packageKey("Something else"), "Something else");
  assert.equal(packageKey(null), null);
});

test("sales tracker: the package from Whop products, bundles before their parts; a custom amount says nothing", () => {
  const r = SALES_TRACKER.packageFromProduct;
  assert.equal(packageFromProducts(["**Ignite MLO Academy **"], r), "ignite");
  assert.equal(packageFromProducts(["**Ignite MLO Academy + 4M Mastermind **"], r), "ignite_mlo_4m");
  assert.equal(packageFromProducts(["Clarity Pay: 4M Mastermind + 6 Month Ignite Coaching"], r), "4m_6mo_ignite");
  assert.equal(packageFromProducts(["9997 **"], r), null);
});

test("sales tracker: bookings with no Sales Call count only with the toggle; a cancel is a cancel (Jonathan Maher, Nov 13)", () => {
  const ap: Appt[] = [
    { id: "qNj9d3Q3DPcPlQZQaCGG", contact_id: "usEBFM9knMWxQuh6xjGV", calendar_id: CAL[0]!, start_at: new Date("2026-11-13T17:00:00Z"), host_user_id: "nick-id", appointment_status: "cancelled" },
    { id: "f8KR5gg7EiyJYFkHjCB5", calendar_id: CAL[0]!, start_at: new Date("2026-11-16T19:00:00Z"), host_user_id: "nick-id", appointment_status: "confirmed" },   // has a Sales Call
    { id: "tiff", calendar_id: CAL[0]!, start_at: new Date("2026-11-13T18:00:00Z"), host_user_id: "tiff-id", appointment_status: "confirmed" },
  ];
  const extra = bookingRows(ap, rows, { calendars: CAL, hostIds: ["nick-id"], closer: "nick" });
  assert.deepEqual(extra.map((r) => [r.appointment_id, r.outcome]), [["qNj9d3Q3DPcPlQZQaCGG", "cancelled"]]);
  const week = [new Date("2026-11-10T08:00:00Z"), new Date("2026-11-17T08:00:00Z")] as const;
  const off = numbers(run(), week[0], week[1]), on = numbers(classify([...rows, ...extra], appts, none, { now: NOW, closers: ["nick"], calendars: CAL, basis: "evidence", shows: "salescall" }), week[0], week[1]);
  assert.equal(on.cancelled, off.cancelled + 1);
  assert.equal(on.onCalendar, off.onCalendar + 1);
  const jon = classify([...rows, ...extra], appts, none, { now: NOW, closers: ["nick"], calendars: CAL, basis: "evidence", shows: "salescall" }).find((c) => c.appointment_id === "qNj9d3Q3DPcPlQZQaCGG")!;
  assert.equal(jon.status, "cancelled");
  assert.ok(jon.flags.includes("no_sales_call"));
});

test("sales tracker: Nick and Tiffany are both on the tracker; the toggle narrows it to one", () => {
  const base = rows.find((r: { closer: string | null; slot_at: Date | null }) => r.closer === "nick" && r.slot_at)!;
  const tiff = { ...base, id: "t1", appointment_id: "t1", contact_id: "tc1", closer: "tiffany", slot_at: new Date("2026-11-18T19:00:00Z"), outcome: "showed", disposition: "closed_won",
    cash_collected: 9997, contract_value: 9997, payment_terms: "Shop Pay, paid in full" };
  const both = classify([...rows, tiff], appts, none, { now: NOW, closers: ["nick", "tiffany"], calendars: CAL, basis: "evidence", shows: "salescall" });
  const nick = classify([...rows, tiff], appts, none, { now: NOW, closers: ["nick"], calendars: CAL, basis: "evidence", shows: "salescall" });
  const tiffOnly = classify([...rows, tiff], appts, none, { now: NOW, closers: ["tiffany"], calendars: CAL, basis: "evidence", shows: "salescall" });
  assert.equal(both.length, nick.length + tiffOnly.length);
  assert.ok(tiffOnly.every((c) => c.closer === "tiffany") && nick.every((c) => c.closer === "nick"));
  // her Shop Pay cash is Sales Call cash, counted on its own, and never a Whop mismatch
  const t1 = tiffOnly.filter((c) => c.id === "t1");
  assert.equal(t1.length, 1);
  const n = numbers(t1, new Date(0), new Date(8.64e15));
  assert.equal(n.closes, 1);
  assert.equal(n.cashSalesCall, 9997);
  assert.equal(n.cashShopPay, 9997);
  assert.deepEqual(cashMismatches(t1, []), []);
  // a Whop close with the same cash and no Whop payment is still listed
  assert.equal(cashMismatches([{ ...t1[0]!, payment_terms: "PIF" }], []).length, 1);
  // D417 (Calvin Dees, 2026-12-16): Payment Terms that mention Shop Pay, from a person whose Payment records say Whop, is Whop cash
  const calvin = [{ ...t1[0]!, payment_terms: "ShopPay installments failed. ClarityPay approved $6,840.", processors: ["whop"] }];
  assert.equal(numbers(calvin, new Date(0), new Date(8.64e15)).cashShopPay, 0);
  assert.equal(cashMismatches(calvin, []).length, 1);
});

test("sales tracker: the person's GHL Payment records say how they paid; Payment Terms only when there are none (Calvin Dees, 2026-12-16)", () => {
  const calvin = "List price $10k, reduced to $6,800. ShopPay installments failed repeatedly. ClarityPay approved $6,840.";
  assert.equal(paidThroughShopPay({ payment_terms: calvin, processors: ["whop"] }), false);
  assert.equal(paidThroughShopPay({ payment_terms: "PIF", processors: ["whop", "shopify"] }), true);
  assert.equal(paidThroughShopPay({ payment_terms: "Shop Pay", processors: [] }), true);
  assert.equal(paidThroughShopPay({ payment_terms: "Shop Pay" }), true);
  assert.equal(paidThroughShopPay({ payment_terms: "Whop" }), false);
});

test("sales tracker: Shop Pay is read from Payment Terms, as the database's rule reads it", () => {
  for (const t of ["Shop Pay", "shop pay", "Shop Pay, paid in full", "ShopPay installments"]) assert.equal(isShopPay(t), true, t);
  for (const t of [null, "", "PIF", "Whop", "Sezzle"]) assert.equal(isShopPay(t), false, String(t));
  // db/migrations/009_shop_pay_sales.sql must use the same pattern
  const sql = readFileSync(new URL("../../db/migrations/009_shop_pay_sales.sql", import.meta.url), "utf8");
  assert.match(sql, /payment_terms ~\* 'shop\\s\*pay'/);
});

test("sales tracker: one person closed on two calls within 30 days is flagged on both (Stacy Skaggs, Dec 1)", () => {
  const base = rows.find((r: { closer: string | null; slot_at: Date | null }) => r.closer === "nick" && r.slot_at)!;
  const close = (id: string, at: string) => ({ ...base, id, appointment_id: id, contact_id: "stacy", closer: "daniel", outcome: "showed",
    disposition: "closed_won", cash_collected: 7777, contract_value: 7777, slot_at: new Date(at) });
  const later = close("c3", "2027-02-01T19:00:00Z");
  const calls = classify([close("c1", "2026-12-01T19:00:00Z"), close("c2", "2026-12-01T22:00:00Z"), later], appts, none,
    { now: new Date("2027-03-01T00:00:00Z"), closers: ["daniel"], calendars: CAL, basis: "evidence", shows: "salescall" });
  assert.deepEqual(calls.map((c) => c.flags.includes("two_closes")), [true, true, false]);   // a purchase two months later is its own
});

test("sales tracker: one sale closed on two calls counts once; a payment between makes it two sales (Calvin Dees, Tyler 12/17)", () => {
  const base = rows.find((r: { closer: string | null; slot_at: Date | null }) => r.closer === "nick" && r.slot_at)!;
  const close = (id: string, at: string, cash: number | null) => ({ ...base, id, appointment_id: id, contact_id: "calvin", closer: "daniel", outcome: "showed",
    disposition: "closed_won", cash_collected: cash, contract_value: 6800, slot_at: new Date(at), payment_terms: null });
  const opts = { now: new Date("2027-03-01T00:00:00Z"), closers: ["daniel"], calendars: CAL, basis: "evidence" as const, shows: "salescall" as const };
  const make = () => classify([close("mon", "2026-12-14T22:00:00Z", null), close("tue", "2026-12-16T01:00:00Z", 6800), close("wed", "2026-12-16T08:00:00Z", 6800), close("feb", "2027-02-01T19:00:00Z", 1000)], appts, none, opts);
  const span = [new Date("2026-12-01T00:00:00Z"), new Date("2027-03-01T00:00:00Z")] as const;
  const calls = make();
  markSecondCloses(calls, new Map());
  assert.deepEqual(calls.map((c) => c.flags.includes("second_close")), [false, true, true, false]);
  const n = numbers(calls, span[0], span[1]);
  assert.equal(n.closes, 2);                          // Mon's sale once, February's on its own
  assert.equal(n.cashSalesCall, 6800 + 1000);         // the sale's cash once, though filed on Tue and Wed (Mon had none)
  assert.equal(n.contract, 6800 + 6800);
  const money = moneyRows(calls, span[0], span[1]);
  assert.equal(money.reduce((a, c) => a + cashOf(c), 0), n.cashSalesCall);
  assert.equal(money.reduce((a, c) => a + contractOf(c), 0), n.contract);
  // he paid between Monday and Tuesday: Tuesday is a second sale; Wednesday repeats Tuesday's
  const paid = make();
  markSecondCloses(paid, new Map([["calvin", [new Date("2026-12-15T12:00:00Z")]]]));
  assert.deepEqual(paid.map((c) => c.flags.includes("second_close")), [false, false, true, false]);
  assert.equal(numbers(paid, span[0], span[1]).closes, 3);
});

test("sales tracker: moneyRows lists the calls behind Cash collected and Contracted, adding up to them", () => {
  const calls = run();
  const n = numbers(calls, WEEK[0], WEEK[1]);
  const money = moneyRows(calls, WEEK[0], WEEK[1]);
  assert.ok(money.length > 0);
  assert.equal(money.reduce((a, c) => a + (c.cash_collected ?? 0), 0), n.cashSalesCall);
  assert.equal(money.reduce((a, c) => a + (c.contract_value ?? 0), 0), n.contract);
  assert.ok(money.every((c, i) => i === 0 || +c.slot_at! >= +money[i - 1]!.slot_at!));
});

test("sales tracker: a Whop payment the engine linked to a contact counts for that contact, whatever email paid it (Chris Ailes 12/11)", () => {
  const people = new Map<string, Person>([["VFp3bKCAvcKH8Aj4Y3XM", { contact_id: "VFp3bKCAvcKH8Aj4Y3XM", name: "R", email: "r@x.com" }]]);
  const calls = classify(rows, appts, people, { now: NOW, closers: ["nick"], calendars: CAL, basis: "evidence", shows: "salescall" });
  const day = (d: Date) => new Date(d.getTime() - 24 * 3600_000);
  const paid = { paid_at: new Date("2026-11-17T09:34:50Z"), net_usd: 10000, product_title: "Ignite", method: "claritypay" };
  // paid with another email: linked through the GHL Payment record, it is theirs; unlinked, it is nobody's
  assert.deepEqual(trackerPayments(calls, [{ id: "p1", email: "other@y.com", contact_id: "VFp3bKCAvcKH8Aj4Y3XM", ...paid }], day).map((p) => p.contact_id), ["VFp3bKCAvcKH8Aj4Y3XM"]);
  assert.deepEqual(trackerPayments(calls, [{ id: "p1", email: "other@y.com", ...paid }], day), []);
  // linked to a contact with no call: the email still finds the person
  assert.deepEqual(trackerPayments(calls, [{ id: "p1", email: "r@x.com", contact_id: "someone-else", ...paid }], day).map((p) => p.contact_id), ["VFp3bKCAvcKH8Aj4Y3XM"]);
});

test("sales tracker: follow-ups and one sale, one close are decided across closers, then the toggle filters (James 12/18, Stacy Skaggs)", () => {
  const base = rows.find((r: { closer: string | null; slot_at: Date | null }) => r.closer === "nick" && r.slot_at)!;
  const call = (id: string, closer: string, at: string, disp: string | null, cash: number | null) => ({ ...base, id, appointment_id: id, contact_id: "stacy",
    closer, outcome: "showed", disposition: disp, cash_collected: cash, contract_value: cash, slot_at: new Date(at), payment_terms: null });
  const opts = { now: new Date("2026-12-18T00:00:00Z"), calendars: CAL, basis: "evidence" as const, shows: "salescall" as const };
  // Daniel closed her Dec 1; Tiffany's Dec 11 call was filed closed won again with no payment between
  const all = classify([call("dan", "daniel", "2026-12-01T22:00:00Z", "closed_won", 7777), call("tif", "tiffany", "2026-12-11T19:00:00Z", "closed_won", null)], appts, none, { ...opts, closers: ["daniel", "tiffany"] });
  markSecondCloses(all, new Map());
  const tiffany = all.filter((c) => c.closer === "tiffany");
  assert.equal(tiffany.length, 1);
  assert.equal(tiffany[0]!.followUp, true);                         // she already showed to Daniel: not a new person in Tiffany's view
  assert.ok(tiffany[0]!.flags.includes("second_close"));
  const span = [new Date("2026-12-01T00:00:00Z"), new Date("2027-01-01T00:00:00Z")] as const;
  assert.equal(numbers(tiffany, span[0], span[1]).closes, 0);       // Daniel's sale is not Tiffany's close too
  assert.equal(numbers(all.filter((c) => c.closer === "daniel"), span[0], span[1]).closes, 1);
});

test("sales tracker: show rate with cancels left out, and each prospect once (James 12/18)", () => {
  const base = rows.find((r: { closer: string | null; slot_at: Date | null }) => r.closer === "nick" && r.slot_at)!;
  let i = 0;
  const call = (who: string, outcome: string) => ({ ...base, id: `x${++i}`, appointment_id: `x${i}`, contact_id: who, closer: "daniel", outcome, disposition: null,
    cash_collected: null, contract_value: null, slot_at: new Date(Date.UTC(2026, 11, 1 + i, 18)), recording_url: null, duration_min: null, objection: null });
  // Michelle: showed, cancelled, cancelled, no-show; Ann: showed; Bob: no-show; Cy: cancelled only
  const calls = classify([call("michelle", "showed"), call("michelle", "cancelled"), call("michelle", "cancelled"), call("michelle", "no_show"),
    call("ann", "showed"), call("bob", "no_show"), call("cy", "cancelled")], appts, none,
    { now: new Date("2026-12-31T00:00:00Z"), closers: ["daniel"], calendars: CAL, basis: "evidence", shows: "salescall" });
  const n = numbers(calls, new Date("2026-12-01T00:00:00Z"), new Date("2027-01-01T00:00:00Z"));
  assert.equal(n.onCalendar, 7);
  assert.equal(n.showRate, 2 / 7);                 // cancels in
  assert.equal(n.showRateNoCancels, 2 / 4);        // shows ÷ (shows + no-shows)
  assert.equal(n.peopleKnown, 3);                  // Cy only cancelled
  assert.equal(n.peopleShowed, 2);
  assert.equal(n.prospectShowRate, 2 / 3);
  assert.equal(n.people, 4);
});

test("sales tracker: Stripe is its own processor, never compared with Whop (James 12/18: Michelle Lester, Vicky Porter, Abby Jerin, OJ Linney)", () => {
  assert.equal(paidThroughStripe({ payment_terms: "PIF", processors: ["stripe"] }), true);
  assert.equal(paidThroughStripe({ payment_terms: "Stripe (Visa)", processors: [] }), true);
  assert.equal(paidThroughStripe({ payment_terms: "Stripe (Visa)" }), true);
  assert.equal(paidThroughStripe({ payment_terms: "Stripe declined, paid on Whop", processors: ["whop"] }), false);   // the records decide
  assert.equal(paidThroughStripe({ payment_terms: "Shop Pay" }), false);
  const base = rows.find((r: { closer: string | null; slot_at: Date | null }) => r.closer === "nick" && r.slot_at)!;
  const abby = { ...base, id: "ab", appointment_id: "ab", contact_id: "abby", closer: "tiffany", outcome: "showed", disposition: "closed_won",
    cash_collected: 12000, contract_value: 12000, payment_terms: "Stripe (Visa)", processors: ["stripe"], slot_at: new Date("2026-12-17T21:00:00Z") };
  const calls = classify([abby], appts, none, { now: new Date("2026-12-18T00:00:00Z"), closers: ["tiffany"], calendars: CAL, basis: "evidence", shows: "salescall" });
  const n = numbers(calls, new Date("2026-12-01T00:00:00Z"), new Date("2027-01-01T00:00:00Z"));
  assert.equal(n.cashSalesCall, 12000);
  assert.equal(n.cashStripe, 12000);
  assert.equal(n.cashShopPay, 0);
  assert.deepEqual(cashMismatches(calls, []), []);
});

test("sales tracker: a 3-day event call is one whose person bought a ticket before booking it, within the window (Tyler 12/18)", () => {
  const base = rows.find((r: { closer: string | null; slot_at: Date | null }) => r.closer === "nick" && r.slot_at)!;
  const call = (id: string, who: string) => ({ ...base, id, appointment_id: id, contact_id: who, closer: "daniel", outcome: "showed", slot_at: new Date("2026-12-17T20:00:00Z") });
  const calls = classify([call("oj", "oj"), call("leap", "leap"), call("late", "late"), call("old", "old")], appts, none,
    { now: new Date("2026-12-18T00:00:00Z"), closers: ["daniel"], calendars: CAL, basis: "evidence", shows: "salescall" });
  const booked = new Date("2026-12-15T19:45:00Z");
  const tickets = new Map([
    ["oj", [new Date("2026-12-10T17:32:00Z")]],      // bought the $34 ticket, then booked
    ["late", [new Date("2026-12-16T10:00:00Z")]],    // bought after booking: still a LEAP call
    ["old", [new Date("2025-12-10T10:00:00Z")]],     // last year's ticket on a reused funnel
  ]);
  markEventCalls(calls, () => booked, tickets, 45);
  assert.deepEqual(Object.fromEntries(calls.map((c) => [c.id, c.event])), { oj: true, leap: false, late: false, old: false });
});

test("sales tracker: a result filed on a call that hasn't happened yet is not a show, a no-show or cash", () => {
  const base = rows.find((r: { closer: string | null; slot_at: Date | null }) => r.closer === "nick" && r.slot_at)!;
  const blank = { ...base, contact_id: "moved", appointment_id: "ap", closer: "daniel", outcome: null, disposition: null, objection: null, duration_min: null, recording_url: null, cash_collected: null };
  // the booking moved from Dec 21 to Dec 29, and the new record was filed showed with the old call's recording
  const list = [
    { ...blank, id: "old", slot_at: new Date("2026-12-22T00:00:00Z"), outcome: "scheduled", recording_url: "https://rec/1", duration_min: 73 },
    { ...blank, id: "new", slot_at: new Date("2026-12-30T01:00:00Z"), outcome: "showed", disposition: "follow_up", recording_url: "https://rec/1", duration_min: 73, cash_collected: 500 },
    { ...blank, id: "ns", contact_id: "other", slot_at: new Date("2026-12-30T02:00:00Z"), outcome: "no_show" },
  ];
  const run = (now: string, zoomSeen: Array<{ appointment_id: string; start_at: Date; prospect: boolean }> = []) => classify(list, appts, none,
    { now: new Date(now), closers: ["daniel"], calendars: CAL, basis: "evidence", shows: "salescall", zoomSeen });
  const before = run("2026-12-27T17:00:00Z");
  assert.deepEqual(before.map((c) => [c.id, c.status]), [["old", "showed"], ["new", "upcoming"], ["ns", "upcoming"]]);
  assert.ok(before.slice(1).every((c) => c.flags.includes("result_too_early")));
  const n = numbers(before, new Date("2026-12-01T00:00:00Z"), new Date("2027-01-01T00:00:00Z"));
  assert.deepEqual([n.onCalendar, n.showed, n.noShow, n.cashSalesCall], [1, 1, 0, 0]);
  // once Dec 29 has passed, the old recording still doesn't prove it; Zoom seeing the prospect does
  assert.deepEqual(run("2026-12-31T00:00:00Z").map((c) => [c.id, c.status]), [["old", "showed"], ["new", "not_filed"], ["ns", "no_show"]]);
  assert.ok(run("2026-12-31T00:00:00Z")[1]!.flags.includes("recording_elsewhere"));
  assert.equal(run("2026-12-31T00:00:00Z", [{ appointment_id: "ap", start_at: new Date("2026-12-30T01:02:00Z"), prospect: true }])[1]!.status, "showed");
  // the recording only on the new record: saved before the slot, or touched since, it proves nothing; with no earlier call it does
  const only = (more: Partial<(typeof list)[number]>, first: Partial<(typeof list)[number]> | null = { recording_url: null, disposition: "follow_up" }) =>
    classify([...(first ? [{ ...list[0]!, ...first }] : []), { ...list[1]!, ...more }], appts, none, { now: new Date("2026-12-31T00:00:00Z"), closers: ["daniel"], calendars: CAL, basis: "evidence", shows: "salescall" }).at(-1)!;
  const early = only({ updated_at: new Date("2026-12-22T20:00:00Z") }), late = only({ updated_at: new Date("2026-12-30T20:00:00Z") });
  assert.deepEqual([early.status, early.flags.includes("result_too_early")], ["not_filed", true]);
  assert.deepEqual([late.status, late.flags.includes("recording_elsewhere")], ["not_filed", true]);
  assert.equal(only({}, null).status, "showed");
  assert.equal(only({}, { outcome: "cancelled" }).status, "showed");
});

test("sales tracker: a call after the person's sale is not a sales call, and close rate on shows counts each person once (Daniel 12/28, Ryan Samarel)", () => {
  const base = rows.find((r: { closer: string | null; slot_at: Date | null }) => r.closer === "nick" && r.slot_at)!;
  let i = 0;
  const call = (who: string, day: number, o: object = {}) => ({ ...base, id: `c${++i}`, appointment_id: `c${i}`, contact_id: who, closer: "daniel", outcome: "showed", disposition: null, call_type: null,
    pitched: null, cash_collected: null, contract_value: null, slot_at: new Date(Date.UTC(2026, 11, day, 18)), updated_at: null, recording_url: null, duration_min: null, objection: null, next_step_date: null, processors: undefined, payment_terms: null, ...o });
  const won = { disposition: "closed_won", cash_collected: 9997, contract_value: 9997 };
  const span = [new Date("2026-12-01T00:00:00Z"), new Date("2027-01-01T00:00:00Z")] as const;
  const read = (list: ReturnType<typeof call>[], paid = new Map<string, Date[]>()) => {
    const calls = classify(list, appts, none, { now: new Date("2026-12-28T20:00:00Z"), closers: ["daniel", "tiffany"], calendars: CAL, basis: "evidence", shows: "salescall" });
    markSecondCloses(calls, paid); markClientCalls(calls);
    return calls;
  };
  // Ryan: a call, the sale, then onboarding on the moved booking (GHL says rescheduled, the recording says it happened); Ann: showed, not sold
  const calls = read([call("ryan", 22), call("ryan", 23, { ...won, call_type: "follow_up" }), call("ryan", 28, { outcome: "rescheduled", call_type: "follow_up", duration_min: 15 }), call("ann", 10)]);
  const onboarding = calls.find((c) => c.slot_at!.getUTCDate() === 28)!;
  assert.equal(+onboarding.clientSince!, Date.UTC(2026, 11, 23, 18));
  for (const f of ["showed_no_disposition", "offer_unknown", "moved_after_call"] as const) assert.ok(!onboarding.flags.includes(f), f);
  const n = numbers(calls, span[0], span[1]);
  assert.deepEqual([n.onCalendar, n.showed, n.closes, n.clientCalls], [3, 3, 1, 1]);
  assert.equal(n.closeRate, 1 / 3);                               // per call (James's definition)
  assert.deepEqual([n.peopleClosed, n.peopleShowed, n.closeRateShows], [1, 2, 1 / 2]);
  // a period holding only the onboarding has no sales calls: no rate, never 0%
  const day = numbers(calls, new Date("2026-12-28T00:00:00Z"), span[1]);
  assert.deepEqual([day.onCalendar, day.closeRate, day.closeRateShows, day.clientCalls], [0, null, null, 1]);

  // sold by Daniel, checked in on by Tiffany: a client call in her view too; a no-show or a cancel after the sale is one as well
  const across = read([call("stacy", 1, won), call("stacy", 11, { closer: "tiffany", disposition: "follow_up" }), call("stacy", 12, { outcome: "no_show" }), call("stacy", 13, { outcome: "cancelled" })]);
  assert.equal(numbers(across.filter((c) => c.closer === "tiffany"), span[0], span[1]).onCalendar, 0);
  const s = numbers(across, span[0], span[1]);
  assert.deepEqual([s.onCalendar, s.noShow, s.cancelled, s.clientCalls], [1, 0, 0, 3]);

  // a new sale to a client (a payment between) is a sales call; the same sale filed twice is not, and its extra cash still counts
  const upsell = [call("lee", 1, won), call("lee", 15, { ...won, cash_collected: 12000 })];
  const paidBetween = numbers(read(upsell, new Map([["lee", [new Date("2026-12-05T00:00:00Z")]]])), span[0], span[1]);
  assert.deepEqual([paidBetween.closes, paidBetween.onCalendar, paidBetween.cashSalesCall], [2, 2, 21997]);
  const twice = read(upsell);
  const t = numbers(twice, span[0], span[1]);
  assert.deepEqual([t.closes, t.onCalendar, t.cashSalesCall], [1, 1, 12000]);
  assert.equal(moneyRows(twice, span[0], span[1]).reduce((a, c) => a + cashOf(c), 0), t.cashSalesCall);

  // a deposit is not the sale: the call that closes it is a sales call. A slot moved away stays a moved slot
  const dep = read([call("dee", 1, { disposition: "deposit", cash_collected: 500 }), call("dee", 3), call("dee", 5, won), call("dee", 6, { outcome: "rescheduled" })]);
  const d = numbers(dep, span[0], span[1]);
  assert.equal(d.moved, 1);
  assert.ok(!dep.some((c) => c.clientSince && c.slot_at!.getUTCDate() <= 3));
});
