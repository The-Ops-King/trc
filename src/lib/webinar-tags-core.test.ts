import { test } from "node:test";
import assert from "node:assert/strict";
import { desiredTags } from "./webinar-tags-core.ts";

test("webinar tags: attended for every matched contact, stayed for those who stayed; unmatched get nothing", () => {
  const S = new Date("2026-12-01T17:00:00Z");
  const d = desiredTags([
    { session_at: S, name: "Stacy Skaggs", contact_id: "c-stacy", stayed: true },
    { session_at: S, name: "Gloria Estillore", contact_id: "c-gloria", stayed: false },
    { session_at: S, name: "andrea", contact_id: null, stayed: true, why: "first name only" },
  ]);
  assert.deepEqual([...d.attended].sort(), ["c-gloria", "c-stacy"]);
  assert.deepEqual([...d.stayed], ["c-stacy"]);
});
