import { test } from "node:test";
import assert from "node:assert/strict";
import { closerLabel, closerOf, rosterFrom } from "./roster-core.ts";
import { classify, type Appt, type Person, type SalesCallRow } from "./sales-tracker.ts";

const NICK = "H8UbUee6hajfvonGAHOS", TIFF = "mnOeNUNPmTiuwZSH890N", DANIEL = "GIVtc6kZTyR1yriH6KNe";
// trc.sales_calls by closer and booking host, as synced on 2026-12-07
const LIVE = [
  { closer: "daniel", host_user_id: DANIEL, n: 4 }, { closer: "daniel", host_user_id: NICK, n: 1 },
  { closer: "nick", host_user_id: NICK, n: 30 }, { closer: "nick", host_user_id: TIFF, n: 10 }, { closer: "nick", host_user_id: null, n: 1 },
  { closer: "tiffany", host_user_id: TIFF, n: 42 }, { closer: "tiffany", host_user_id: NICK, n: 1 },
];

test("roster: every closer the Sales Calls name, with the host of most of their bookings (Daniel was missing, 2026-12-07)", () => {
  assert.deepEqual(rosterFrom(LIVE), [
    { key: "daniel", name: "Daniel", ghlUserId: DANIEL },
    { key: "nick", name: "Nick", ghlUserId: NICK },
    { key: "tiffany", name: "Tiffany", ghlUserId: TIFF },
  ]);
});

test("roster: a new closer appears without a code change, and one host never belongs to two closers", () => {
  const r = rosterFrom([...LIVE, { closer: "sam", host_user_id: NICK, n: 2 }]);
  assert.deepEqual(r.find((c) => c.key === "sam"), { key: "sam", name: "Sam", ghlUserId: null });
  assert.equal(r.filter((c) => c.ghlUserId === NICK).length, 1);
  assert.deepEqual(rosterFrom([]), []);
});

test("roster: a Sales Call with no closer counts under its booking's host, and says so", () => {
  const roster = rosterFrom(LIVE);
  assert.deepEqual(closerOf("tiffany", DANIEL, roster), { key: "tiffany", inferred: false });
  assert.deepEqual(closerOf(null, DANIEL, roster), { key: "daniel", inferred: true });
  assert.deepEqual(closerOf(null, null, roster), { key: null, inferred: false });
  assert.deepEqual(closerOf(null, "someone-else", roster), { key: null, inferred: false });
  assert.equal(closerLabel("daniel", roster), "Daniel");
  assert.equal(closerLabel(DANIEL, roster), "Daniel");
  assert.equal(closerLabel("x", roster), null);
});

test("sales tracker: Daniel's closes count once he is on the roster, and an inferred closer is flagged", () => {
  const base: SalesCallRow = {
    id: "a1", external_id: "ap1", appointment_id: "ap1", contact_id: "c1", slot_at: new Date("2026-12-03T22:00:00Z"), closer: "daniel",
    outcome: "showed", disposition: "closed_won", objection: null, call_type: null, package: null, pitched: "yes",
    cash_collected: 19997, contract_value: 19997, payment_terms: "Shop Pay, paid in full", recording_url: null, duration_min: null,
    next_step_date: null, created_at: null, updated_at: null,
  };
  const inferred: SalesCallRow = { ...base, id: "a2", external_id: "ap2", appointment_id: "ap2", contact_id: "c2", outcome: null, disposition: null,
    cash_collected: null, contract_value: null, payment_terms: null, closer: "daniel", closer_inferred: true, slot_at: new Date("2026-12-09T19:00:00Z") };
  const appts = new Map<string, Appt>([
    ["ap1", { id: "ap1", calendar_id: "7ZrKZZSaU9VvDxZ5X1h6", start_at: base.slot_at!, host_user_id: DANIEL, appointment_status: "confirmed" }],
    ["ap2", { id: "ap2", calendar_id: "7ZrKZZSaU9VvDxZ5X1h6", start_at: inferred.slot_at!, host_user_id: DANIEL, appointment_status: "confirmed" }],
  ]);
  const calls = classify([base, inferred], appts, new Map<string, Person>(), {
    now: new Date("2026-12-07T14:00:00Z"), closers: ["daniel"], calendars: ["7ZrKZZSaU9VvDxZ5X1h6"], basis: "evidence", shows: "salescall" });
  assert.equal(calls.length, 2);
  assert.ok(!calls.find((c) => c.id === "a1")!.flags.includes("closer_from_booking"));
  assert.ok(calls.find((c) => c.id === "a2")!.flags.includes("closer_from_booking"));
});
