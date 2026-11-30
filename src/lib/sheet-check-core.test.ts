import { test } from "node:test";
import assert from "node:assert/strict";
import { blankLines, compareDays, digest, flagLine, type DashDay } from "./sheet-check-core.ts";
import type { SheetDay } from "./sheet.ts";

const blankSheet = (date: string): SheetDay => ({ date, spend: null, registered: null, sessionRegs: null, attend: null, booked: null,
  callShows: null, purchases: null, upsells: null, cash: null, contract: null });
const blankDash = (date: string): DashDay => ({ date, spend: null, registered: 0, sessionRegs: null, attend: null, booked: 0,
  callShows: 0, upsells: 0, cash: 0, contract: 0 });

test("equal numbers and spend within tolerance are not flagged", () => {
  const s = { ...blankSheet("2026-11-02"), spend: 1133.23, registered: 41, booked: 1 };
  const d = { ...blankDash("2026-11-02"), spend: 1133.57, registered: 41, booked: 1 };
  assert.deepEqual(compareDays([s], [d], "2026-11-01", "2026-11-30"), []);
});

test("a count that differs is flagged with both numbers", () => {
  const s = { ...blankSheet("2026-11-23"), registered: 43 };
  const d = { ...blankDash("2026-11-23"), registered: 36 };
  assert.deepEqual(compareDays([s], [d], "2026-11-01", "2026-11-30"),
    [{ date: "2026-11-23", metric: "registered", kind: "differs", dash: 36, sheet: 43 }]);
});

test("a sale on the sheet the dashboard counted none of is a difference, not a blank", () => {
  const s = { ...blankSheet("2026-11-04"), upsells: 2, cash: 15554, contract: 15554 };
  const flags = compareDays([s], [blankDash("2026-11-04")], "2026-11-01", "2026-11-30");
  assert.deepEqual(flags.map((f) => [f.metric, f.kind, f.dash, f.sheet]),
    [["upsells", "differs", 0, 2], ["cash", "differs", 0, 15554], ["contract", "differs", 0, 15554]]);
});

test("no Zoom report or no Meta day: not compared (the dashboard shows the sheet's number)", () => {
  const s = { ...blankSheet("2026-11-25"), attend: 35, spend: 900 };
  assert.deepEqual(compareDays([s], [blankDash("2026-11-25")], "2026-11-01", "2026-11-30"), []);
});

test("a blank sheet cell counts only from the day after next; zero on the dash is never a blank", () => {
  const dash = ["2026-11-27", "2026-11-28", "2026-11-29"].map((date) => ({ ...blankDash(date), spend: 1500 }));
  const flags = compareDays([], dash, "2026-11-01", "2026-11-30");
  assert.deepEqual(flags.map((f) => [f.date, f.kind]), [["2026-11-27", "sheet_blank"], ["2026-11-28", "sheet_blank"]]);
});

test("today and days before `from` are left out", () => {
  const d = [{ ...blankDash("2026-10-31"), registered: 5 }, { ...blankDash("2026-11-30"), registered: 5 }];
  assert.deepEqual(compareDays([blankSheet("2026-10-31"), blankSheet("2026-11-30")].map((s) => ({ ...s, registered: 1 })), d, "2026-11-01", "2026-11-30"), []);
});

test("lines and the Slack post", () => {
  const diff = { date: "2026-11-24", metric: "cash" as const, kind: "differs" as const, dash: 9997, sheet: 0 };
  const blanks = ["2026-11-20", "2026-11-21", "2026-11-22"].map((date) => ({ date, metric: "spend" as const, kind: "sheet_blank" as const, dash: 950.5, sheet: null }));
  assert.equal(flagLine(diff), "Tue, Nov 24 · Cash Collected: dash $9,997, sheet $0");
  assert.deepEqual(blankLines(blanks), ["Ad Spend: 3 days (Fri, Nov 20 to Sun, Nov 22)"]);
  const post = digest([diff], [], [diff, ...blanks], "https://x/sheet-check");
  assert.match(post, /1 difference open, 1 new/);
  assert.match(post, /• Tue, Nov 24 · Cash Collected: dash \$9,997, sheet \$0/);
  assert.match(post, /Ad Spend: 3 days/);
  assert.equal(digest([], [diff], [], "https://x").split("\n")[0], "*TRC dashboard vs the KPI sheet:* they match (1 fixed since the last check).");
});
