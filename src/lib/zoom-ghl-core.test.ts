import { test } from "node:test";
import assert from "node:assert/strict";
import { eventKey, fromRecord, toProperties, ZOOM_OBJECT, type ZoomEventRow } from "./zoom-ghl-core.ts";
import { eventRow } from "./zoom-webhook-core.ts";

const hook = eventRow({ event: "webinar.participant_joined", payload: { object: { id: 81234567890, uuid: "u/1==", topic: "Standout", start_time: "2026-12-03T19:00:00Z",
  participant: { email: "Ann@X.com", user_name: "Ann Lee", join_time: "2026-12-03T19:01:02.345Z" } } } })!;
const row: ZoomEventRow = { ...hook, received_at: new Date("2026-12-03T19:01:03.100Z") };

test("an event survives the trip through a GHL record unchanged, milliseconds included", () => {
  const props = toProperties(row);
  assert.deepEqual(fromRecord({ properties: props, createdAt: "2026-12-07T00:00:00Z" }), row);
  assert.equal(props.event_key, eventKey(row));
  assert.match(props.display_label!, /^Ann Lee joined Standout/);
});

test("every property written is a field of the object", () => {
  const keys = new Set<string>([ZOOM_OBJECT.primary.key, ...ZOOM_OBJECT.fields.map((f) => f.key)]);
  for (const k of Object.keys(toProperties({ ...row, topic: "t", instance_start: new Date() }))) assert.ok(keys.has(k), k);
});

test("no email or topic: those are left out, and come back as null", () => {
  const r: ZoomEventRow = { ...row, email: null, topic: null, instance_start: null, participant_key: "name:ann lee" };
  const props = toProperties(r);
  assert.equal("participant_email" in props, false);
  assert.deepEqual(fromRecord({ properties: props }), r);
});

test("a record that isn't a whole event is not read as one; received_at falls back to the record's creation", () => {
  assert.equal(fromRecord({ properties: { display_label: "made by hand" } }), null);
  const { received_at: _r, ...props } = toProperties(row);
  assert.equal(fromRecord({ properties: props, createdAt: "2026-12-07T01:02:03.000Z" })!.received_at.toISOString(), "2026-12-07T01:02:03.000Z");
});
