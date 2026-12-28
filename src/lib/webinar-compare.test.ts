import { test } from "node:test";
import assert from "node:assert/strict";
import { openStore } from "./store.ts";
import { earlierLabel, earlierWebinarsNeeded, lastWebinarDates } from "./webinar-compare.ts";

const held = { attendees: 30 }, moved = { attendees: null };

test("earlier webinars stand in only when the period before held none", () => {
  assert.equal(earlierWebinarsNeeded([held], []), 1);
  assert.equal(earlierWebinarsNeeded([held], [moved]), 1);          // sign-ups for a date that was moved are not a webinar
  assert.equal(earlierWebinarsNeeded([held, moved, held], []), 2);
  assert.equal(earlierWebinarsNeeded([held], [held, moved]), 0);    // the usual comparison stands
  assert.equal(earlierWebinarsNeeded([], []), 0);
  assert.equal(earlierWebinarsNeeded([moved], []), 0);              // nothing held to compare
});

test("the label names the webinars, on their Pacific date", () => {
  assert.equal(earlierLabel([new Date("2026-12-21T17:00:00Z")]), "vs Dec 21 webinar");
  assert.equal(earlierLabel([new Date("2026-12-15T04:00:00Z"), new Date("2026-12-18T19:00:00Z")]), "vs last 2 webinars (Dec 14, Dec 18)");
});

test("the last webinars that took place, from Zoom or the tracker, skipping a date that was moved", async () => {
  const store = await openStore(null);
  const { sql } = store;
  const at = (d: string) => new Date(`${d}T17:00:00Z`);
  try {
    const days = ["2026-12-10", "2026-12-14", "2026-12-17", "2026-12-21", "2026-12-23"];
    await sql`insert into trc.registrations ${sql(days.map((d) => ({ submission_id: d, form_id: "f", created_at: at("2026-12-01"), email: `${d}@x.com`, session_at: at(d) })))}`;
    await sql`insert into trc.sheet_webinar_day ${sql([{ date: "2026-12-10", show_ups: 40 }, { date: "2026-12-14", show_ups: 55 }, { date: "2026-12-17", show_ups: null }, { date: "2026-12-23", show_ups: 30 }])}`;
    await sql`insert into trc.zoom_instances (uuid, zoom_id, zoom_type, kind, start_at, session_at, participants_fetched) values ('w21', '1', 'meeting', 'webinar', ${at("2026-12-21")}, ${at("2026-12-21")}, true)`;
    await sql`insert into trc.zoom_attendees (instance_uuid, person_key, minutes) values ('w21', 'p', 60)`;
    const got = async (before: string, n: number) => (await lastWebinarDates(sql, at(before), n)).map((d) => d.toISOString().slice(0, 10));
    assert.deepEqual(await got("2026-12-23", 1), ["2026-12-21"]);
    assert.deepEqual(await got("2026-12-23", 3), ["2026-12-10", "2026-12-14", "2026-12-21"]);
    assert.deepEqual(await got("2026-12-18", 1), ["2026-12-14"]);
    assert.deepEqual(await got("2026-12-10", 1), []);
  } finally { await store.close(); }
});
