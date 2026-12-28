import { test } from "node:test";
import assert from "node:assert/strict";
import { audienceMiddle, isSessionAudience } from "./zoom-audience.ts";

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

test("a Zoom Webinar is a session's only when its audience registered for it (Dec 15: the 3-day workshop was counted as a webinar)", () => {
  const registered = { emails: new Set(["ann@x.com", "bob@x.com"]), names: new Set(["caralee"]) };
  const p = (email: string | null, nameKey: string | null = null) => ({ email, nameKey });
  // the workshop: buyers of another event, at the session's hour
  assert.equal(isSessionAudience([p("w1@x.com", "walterone"), p("w2@x.com", "walttwo"), p("w3@x.com")], registered), false);
  // one registrant among many workshop buyers does not make it the webinar
  assert.equal(isSessionAudience([p("ann@x.com"), ...Array.from({ length: 9 }, (_, i) => p(`w${i}@x.com`))], registered), false);
  // the webinar: registrants by email or name, plus people who came from another session
  assert.equal(isSessionAudience([p("Ann@X.com"), p("other@x.com", "caralee"), p("late@x.com"), p("moved@x.com")], registered), true);
  assert.equal(isSessionAudience([], registered), true);
});
