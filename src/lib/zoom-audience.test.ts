import { test } from "node:test";
import assert from "node:assert/strict";
import { openStore } from "./store.ts";
import { instancesToRebuild, audienceMiddle, isSessionAudience } from "./zoom-audience.ts";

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

test("a webinar that matched nobody is looked at again once registrations at its time are read, and only then", async () => {
  const store = await openStore(null);
  const { sql } = store;
  try {
    const at = new Date("2026-12-23T17:05:00Z"), session = new Date("2026-12-23T17:00:00Z"), checked = new Date("2026-12-23T18:00:00Z");
    const ev = (uuid: string, zoom_type: string) => ({ event: `${zoom_type}.participant_joined`, zoom_type, zoom_id: "1", instance_uuid: uuid, participant_key: "p", at });
    await sql`insert into trc.zoom_events ${sql([ev("web", "webinar"), ev("call", "meeting")])}`;
    await sql`insert into trc.zoom_unmatched (instance_uuid, rebuilt_through, checked_at) values ('web', 99, ${checked}), ('call', 99, ${checked})`;
    const reg = (id: string, session_at: Date, synced_at: Date) => ({ submission_id: id, form_id: "f", email: `${id}@x.com`, created_at: at, session_at, synced_at });
    const due = async () => (await instancesToRebuild(sql, 10, 3)).map((r) => r.instance_uuid);
    await sql`insert into trc.registrations ${sql([reg("before", session, new Date(+checked - 1000)), reg("other-day", new Date("2026-12-28T17:00:00Z"), new Date(+checked + 1000))])}`;
    assert.deepEqual(await due(), []);
    await sql`insert into trc.registrations ${sql([reg("later", session, new Date(+checked + 1000))])}`;
    assert.deepEqual(await due(), ["web"]);
  } finally { await store.close(); }
});
