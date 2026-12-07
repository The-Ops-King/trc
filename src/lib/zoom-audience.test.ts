import { test } from "node:test";
import assert from "node:assert/strict";
import { audienceMiddle } from "./zoom-audience.ts";

const ev = (k: string, at: string, event = "meeting.participant_joined") => ({ event, participant_key: k, at: new Date(at) });

test("a webinar is found from when its audience came in, not when the room opened (Nov 25: open 8:50 PT, webinar 11:00)", () => {
  const m = audienceMiddle([
    ev("alicia", "2026-11-25T17:09:17Z"), ev("frankie", "2026-11-25T17:40:38Z"),
    ev("reginald", "2026-11-25T19:00:45Z"), ev("angela", "2026-11-25T19:00:48Z"), ev("manny", "2026-11-25T19:01:17Z"),
    ev("jody", "2026-11-25T19:02:09Z"), ev("jody", "2026-11-25T19:30:00Z"), ev("jody", "2026-11-25T19:20:00Z", "meeting.participant_left"),
    ev("stacy", "2026-11-25T19:35:51Z"),
  ])!;
  assert.equal(m.toISOString(), "2026-11-25T19:00:48.000Z");
  assert.equal(audienceMiddle([]), null);
});
