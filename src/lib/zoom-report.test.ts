import { test } from "node:test";
import assert from "node:assert/strict";
import { reportEvents, zoomMeetingId } from "./zoom-report.ts";
import { eventRow } from "./zoom-webhook-core.ts";

const inst = { uuid: "abc==", id: "9839354646", topic: "Standout", start_time: "2026-12-03T19:00:00Z", type: "meeting" as const };

test("a report segment becomes the same joined / left rows the webhook stored", () => {
  const rows = reportEvents(inst, [{ name: "Ann Lee", user_email: "Ann@X.com ", join_time: "2026-12-03T19:01:00Z", leave_time: "2026-12-03T19:50:00Z", duration: 2940 }]);
  const hook = (event: string, at: string) => eventRow({ event, payload: { object: { id: 9839354646, uuid: "abc==", topic: "Standout", start_time: "2026-12-03T19:00:00Z",
    participant: { email: "Ann@X.com ", user_name: "Ann Lee", [event.endsWith("joined") ? "join_time" : "leave_time"]: at } } } });
  assert.deepEqual(rows, [hook("meeting.participant_joined", "2026-12-03T19:01:00Z"), hook("meeting.participant_left", "2026-12-03T19:50:00Z")]);
});

test("no email: keyed by name, as the webhook did; nothing to key by: left out", () => {
  const rows = reportEvents(inst, [{ name: "iPhone", join_time: "2026-12-03T19:01:00Z" }, { join_time: "2026-12-03T19:02:00Z" }]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.participant_key, "name:iphone");
});

test("the meeting number in a call link", () => {
  assert.equal(zoomMeetingId("https://us06web.zoom.us/j/81234567890?pwd=x"), "81234567890");
  assert.equal(zoomMeetingId("https://zoom.us/my/tiffany"), null);
  assert.equal(zoomMeetingId(null), null);
});
