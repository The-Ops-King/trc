import { test } from "node:test";
import assert from "node:assert/strict";
import { markFor } from "./welcome-status-core.ts";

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
