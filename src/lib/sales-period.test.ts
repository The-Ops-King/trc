import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePeriod, periodDays, periodParams } from "./sales-period.ts";

const today = "2026-12-17"; // a Thursday

test("sales period: parse", () => {
  assert.deepEqual(parsePeriod({}, today), { kind: "week", monday: "2026-12-14" });
  assert.deepEqual(parsePeriod({ week: "2026-12-10" }, today), { kind: "week", monday: "2026-12-07" });
  assert.deepEqual(parsePeriod({ week: "nonsense" }, today), { kind: "week", monday: "2026-12-14" });
  assert.deepEqual(parsePeriod({ period: "month" }, today), { kind: "month" });
  assert.deepEqual(parsePeriod({ period: "30" }, today), { kind: "last30" });
  assert.deepEqual(parsePeriod({ all: "1" }, today), { kind: "all" });
  // a period wins over a stale week or all in the same link
  assert.deepEqual(parsePeriod({ period: "month", week: "2026-11-02", all: "1" }, today), { kind: "month" });
});

test("sales period: days covered", () => {
  assert.deepEqual(periodDays({ kind: "week", monday: "2026-12-14" }, today), { from: "2026-12-14", until: "2026-12-21" });
  assert.deepEqual(periodDays({ kind: "month" }, today), { from: "2026-12-01", until: "2026-12-18" });
  assert.deepEqual(periodDays({ kind: "last30" }, today), { from: "2026-11-18", until: "2026-12-18" });
  assert.equal(periodDays({ kind: "all" }, today), null);
  // first of the month: month to date is just today
  assert.deepEqual(periodDays({ kind: "month" }, "2027-01-01"), { from: "2027-01-01", until: "2027-01-02" });
  // the last 30 days across a month and year end, and a leap day
  assert.deepEqual(periodDays({ kind: "last30" }, "2027-01-05"), { from: "2026-12-07", until: "2027-01-06" });
  assert.deepEqual(periodDays({ kind: "last30" }, "2028-03-01"), { from: "2028-02-01", until: "2028-03-02" });
});

test("sales period: link parameters round-trip", () => {
  for (const p of [{ kind: "month" }, { kind: "last30" }, { kind: "all" }, { kind: "week", monday: "2026-12-07" }, { kind: "week", monday: "2026-12-14" }] as const) {
    assert.deepEqual(parsePeriod(periodParams(p, today), today), p);
  }
  assert.deepEqual(periodParams({ kind: "week", monday: "2026-12-14" }, today), {});
});
