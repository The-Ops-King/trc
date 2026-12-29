import { test } from "node:test";
import assert from "node:assert/strict";
import { markFor, markFrom, stillAt, DRY_RUN_FROM } from "./welcome-status-core.ts";

test("welcome status: GHL gets the show rate's own verdict, with the evidence behind it", () => {
  assert.deepEqual(markFor({ attended: true, attended_by: "sales_call" }), { status: "showed", evidence: "sales_call" });
  assert.deepEqual(markFor({ attended: false, attended_by: "sales_call" }), { status: "noshow", evidence: "sales_call" });
  assert.deepEqual(markFor({ attended: true, attended_by: "zoom" }), { status: "showed", evidence: "zoom" });
  assert.deepEqual(markFor({ attended: false, attended_by: "zoom" }), { status: "noshow", evidence: "zoom" });
  // 2026-12-03: nobody opened the Zoom room at all is a no-show too (migration 017)
  assert.deepEqual(markFor({ attended: false, attended_by: "no_meeting" }), { status: "noshow", evidence: "no_meeting" });
});

test("welcome status: nothing is written when nothing says either way, or GHL already holds a mark", () => {
  assert.equal(markFor({ attended: null, attended_by: null }), null);
  assert.equal(markFor({ attended: true, attended_by: "ghl" }), null);
  assert.equal(markFor({ attended: false, attended_by: "something new" }), null);
});

test("welcome status: live marking starts at WELCOME_STATUS_FROM and never reaches back without it", () => {
  // Tyler, 2026-12-07: "From today forward"
  assert.deepEqual(markFrom("2026-12-08T07:00:00Z", true), { from: new Date("2026-12-08T07:00:00Z") });
  assert.deepEqual(markFrom("  2026-12-08T07:00:00Z ", false), { from: new Date("2026-12-08T07:00:00Z") });
  assert.ok("error" in markFrom(undefined, true));
  assert.ok("error" in markFrom("", true));
  assert.ok("error" in markFrom("next tuesday", true));
  assert.ok("error" in markFrom("next tuesday", false));
  assert.deepEqual(markFrom(undefined, false), { from: DRY_RUN_FROM });
});

test("welcome status: a booking moved since it was read is not the call the mark is about", () => {
  const read = new Date("2026-12-28T18:00:00Z");
  const on = (startTime: string, more = {}) => stillAt([{ id: "other", startTime: "2026-12-28T10:00:00-08:00" }, { id: "a", startTime, ...more }], "a", read);
  assert.equal(on("2026-12-28T10:00:00-08:00"), true);
  assert.equal(on("2026-12-28T10:30:00-08:00"), false);                    // moved, still inside the window that was read
  assert.equal(on("2026-12-28T10:00:00-08:00", { deleted: true }), false);
  assert.equal(stillAt([], "a", read), false);                             // moved to another day
});
