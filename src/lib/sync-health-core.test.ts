import { test } from "node:test";
import assert from "node:assert/strict";
import { dataOk, diffIssues, findIssues, type RunDetail } from "./sync-health-core.ts";

const H = 3_600_000;
const now = new Date("2026-11-30T18:30:00Z");
const fmt = (d: Date) => d.toISOString();
const good: RunDetail = { ghl_registrations: { ok: true }, meta_ads: { ok: true }, partial_tags: { ok: true }, zoom: { ok: true, skipped: "not configured" } };
const tagFail: RunDetail = { ...good, partial_tags: { ok: false, error: "1 tag write failed" } };

test("dataOk: a failed tag write does not make the data stale; a failed read does", () => {
  assert.equal(dataOk(good), true);
  assert.equal(dataOk(tagFail), true);
  assert.equal(dataOk({ ...good, meta_ads: { ok: false, error: "token expired" } }), false);
  assert.equal(dataOk(null), false);
});

test("findIssues: Nov 23–30 (tag write failing every hour, data fine) raises the step alert only", () => {
  const runs = [tagFail, tagFail, tagFail].map((detail) => ({ detail }));
  const issues = findIssues(runs, new Date(now.getTime() - 0.5 * H), new Date(now.getTime() - 0.5 * H), now, fmt);
  assert.deepEqual(issues.map((i) => i.key), ["step:partial_tags"]);
  assert.match(issues[0]!.text, /1 tag write failed/);
});

test("findIssues: one or two failures in a row are not alerted", () => {
  const runs = [tagFail, tagFail, good].map((detail) => ({ detail }));
  assert.deepEqual(findIssues(runs, new Date(now.getTime() - 0.5 * H), new Date(now.getTime() - 0.5 * H), now, fmt), []);
});

test("findIssues: stale data and a stopped scheduler", () => {
  const runs = [good, good, good].map((detail) => ({ detail }));
  const keys = findIssues(runs, new Date(now.getTime() - 5 * H), new Date(now.getTime() - 26 * H), now, fmt).map((i) => i.key);
  assert.deepEqual(keys, ["stale", "scheduler"]);
  assert.deepEqual(findIssues([], null, null, now, fmt).map((i) => i.key), ["stale", "scheduler"]);
});

test("diffIssues: alerts once on open and once on clear", () => {
  const issue = { key: "step:partial_tags", text: "x" };
  const first = diffIssues({}, [issue], now);
  assert.deepEqual(first.opened, [issue]);
  assert.deepEqual(first.cleared, []);
  const second = diffIssues(first.next, [issue], new Date(now.getTime() + H));
  assert.deepEqual(second.opened, []);
  assert.equal(second.next["step:partial_tags"], now.toISOString());
  const third = diffIssues(second.next, [], now);
  assert.deepEqual(third.cleared, ["step:partial_tags"]);
  assert.deepEqual(third.next, {});
});
