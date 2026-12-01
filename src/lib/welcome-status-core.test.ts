import { test } from "node:test";
import assert from "node:assert/strict";
import { markFor } from "./welcome-status-core.ts";

test("welcome status: the Sales Call decides first, then Zoom, else nothing is written", () => {
  // the Fathom review / end of day said showed, though Zoom saw no prospect (held on another link): showed
  assert.deepEqual(markFor({ sc_showed: true, sc_no_show: null, zoom_attended: false }), { status: "showed", evidence: "sales_call" });
  assert.deepEqual(markFor({ sc_showed: false, sc_no_show: true, zoom_attended: null }), { status: "noshow", evidence: "sales_call" });
  // no Sales Call result: Zoom
  assert.deepEqual(markFor({ sc_showed: null, sc_no_show: null, zoom_attended: true }), { status: "showed", evidence: "zoom" });
  assert.deepEqual(markFor({ sc_showed: false, sc_no_show: false, zoom_attended: false }), { status: "noshow", evidence: "zoom" });
  // neither: left "confirmed" for a person (a missing recording is not a no-show, D365)
  assert.equal(markFor({ sc_showed: null, sc_no_show: null, zoom_attended: null }), null);
});
