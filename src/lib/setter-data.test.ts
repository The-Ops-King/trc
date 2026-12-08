// The setter report's queries (setter-data.ts) against the real schema (every migration, in the in-memory store).
import { test } from "node:test";
import assert from "node:assert/strict";
import type postgres from "postgres";
import { openStore } from "./store.ts";
import { dueSetterContacts, loadSetter } from "./setter-data.ts";
import { segmentNumbers } from "./setter-core.ts";

const S = new Date("2026-12-08T17:00:00Z");   // Tue Dec 8, 9 AM Pacific
const H = 3_600_000;
const at = (ms: number) => new Date(S.getTime() + ms);
class Rollback extends Error {}

test("loadSetter: the queries run on the schema and feed the segments", async () => {
  const store = await openStore(null);
  const sql = store.sql;
  try {
    await sql.begin(async (tx) => {
      await tx`insert into trc.team (email, name, user_id) values ('daniel@t.com', 'Daniel', 'U_DANIEL')`;
      await tx`insert into trc.registrations (submission_id, form_id, contact_id, email, created_at, session_at) values
        ('s1', 'f', 'A', 'a@x.com', ${at(-48 * H)}, ${S}),
        ('s2', 'f', 'C', 'c@x.com', ${at(-48 * H)}, ${S}),
        ('s9', 'f', 'GONE', 'g@x.com', ${at(-48 * H)}, ${S}),
        ('s0', 'f', 'OLD', 'o@x.com', ${new Date("2026-11-20T00:00:00Z")}, ${new Date("2026-11-24T17:00:00Z")}),
        ('s3', 'f', 'NOV', 'n@x.com', ${new Date("2026-11-28T00:00:00Z")}, ${S})`;
      await tx`insert into trc.zoom_instances (uuid, zoom_id, zoom_type, kind, start_at, session_at, participants_fetched) values
        ('z1', '1', 'meeting', 'webinar', ${S}, ${S}, true)`;
      await tx`insert into trc.zoom_attendees (instance_uuid, person_key, email, name, first_join_at, last_leave_at, minutes) values
        ('z1', 'a@x.com', 'a@x.com', 'A', ${S}, ${at(100 * 60_000)}, 100)`;
      await tx`insert into trc.webinar_attendee_contacts (instance_uuid, person_key, session_at, contact_id, email_key, how) values
        ('z1', 'a@x.com', ${S}, 'A', 'a@x.com', 'email')`;
      await tx`insert into trc.appointments (id, calendar_id, kind, contact_id, email, start_at, booked_at) values
        ('ap1', 'cal', 'onboarding', 'C', 'c@x.com', ${at(72 * H)}, ${at(30 * H)})`;
      await tx`insert into trc.appointments (id, calendar_id, kind, contact_id, email, start_at, booked_at, appointment_status) values
        ('ap2', 'cal', 'onboarding', 'NOV', 'n@x.com', ${at(72 * H)}, ${at(30 * H)}, 'cancelled')`;
      await tx`insert into trc.ghl_messages (id, contact_id, channel, direction, source, user_id, status, duration_s, at) values
        ('m1', 'C', 'call', 'outbound', 'app', 'U_DANIEL', 'completed', 45, ${at(6 * H)}),
        ('m2', 'A', 'sms', 'outbound', 'workflow', null, 'delivered', null, ${at(6 * H)}),
        ('m3', 'A', 'sms', 'outbound', 'app', 'U_DANIEL', 'delivered', null, ${at(7 * H)})`;
      await tx`insert into trc.ghl_messages (id, contact_id, channel, direction, source, user_id, status, duration_s, at, opt_out) values
        ('m4', 'A', 'sms', 'inbound', 'app', null, 'delivered', null, ${at(8 * H)}, true)`;
      await tx`insert into trc.setter_contact_fields (contact_id, attendance, session_start, last_outcome) values ('C', null, null, 'Booked')`;
      await tx`insert into trc.setter_contact_fields (contact_id, gone) values ('GONE', true)`;
      await tx`insert into trc.setter_contact_fields (contact_id, unreachable) values ('NOV', true)`;

      const data = await loadSetter(tx as unknown as postgres.Sql, at(48 * H));
      const seg = (s: string) => data.episodes.filter((e) => e.segment === s).map((e) => e.contactId).sort();
      assert.deepEqual(seg("pre_webinar"), ["A", "C", "NOV"]);               // OLD's session is before SETTER_FROM; GONE was deleted in GHL
      assert.deepEqual(seg("attended_no_book"), ["A"]);
      assert.deepEqual(seg("no_show"), ["C", "NOV"]);                         // NOV's booking was cancelled
      assert.equal(data.episodes.find((e) => e.contactId === "NOV")!.unreachable, true);
      assert.equal(data.teamNames.get("U_DANIEL"), "Daniel");
      const ns = segmentNumbers("no_show", data.episodes.filter((e) => e.segment === "no_show"), { now: at(48 * H), messages: data.messages, team: data.team, fields: data.inputs.fields, credited: data.credited });
      assert.equal(ns.contacted, 1);
      assert.equal(ns.connected, 1);
      assert.equal(ns.positive, 1);
      assert.equal(ns.booked, 1);
      const an = segmentNumbers("attended_no_book", data.episodes.filter((e) => e.segment === "attended_no_book"), { now: at(48 * H), messages: data.messages, team: data.team, fields: data.inputs.fields, credited: data.credited });
      assert.equal(an.texts, 1);                                              // the workflow text is not Daniel's
      assert.equal(an.textedBack, 0);                                         // A's only reply was STOP
      throw new Rollback();
    });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  } finally {
    await store.close();
  }
});

test("dueSetterContacts: never-read registrants come before re-reads, and fresh reads wait", async () => {
  const store = await openStore(null);
  const sql = store.sql;
  try {
    await sql.begin(async (tx) => {
      const now = Date.now();
      const ago = (h: number) => new Date(now - h * H);
      await tx`insert into trc.registrations (submission_id, form_id, contact_id, email, created_at, session_at) values
        ('r1', 'f', 'A_STALE', 'a@x.com', ${ago(48)}, ${ago(24)}),
        ('r2', 'f', 'B_STALE', 'b@x.com', ${ago(48)}, ${ago(24)}),
        ('r3', 'f', 'Z_NEW', 'z@x.com', ${ago(48)}, ${ago(24)}),
        ('r4', 'f', 'Z_NEW', 'z@x.com', ${ago(30)}, ${ago(20)}),
        ('r5', 'f', 'C_FRESH', 'c@x.com', ${ago(48)}, ${ago(24)}),
        ('r6', 'f', 'D_GONE', 'd@x.com', ${ago(48)}, ${ago(24)})`;
      await tx`insert into trc.setter_contact_fields (contact_id, gone, fetched_at) values
        ('A_STALE', false, ${ago(5)}), ('B_STALE', false, ${ago(4)}), ('C_FRESH', false, ${ago(1)}), ('D_GONE', true, ${ago(5)})`;
      const recent = ago(24 * 30);
      assert.deepEqual((await dueSetterContacts(tx as unknown as postgres.Sql, recent, 10)).map((r) => r.contact_id), ["Z_NEW", "A_STALE", "B_STALE"]);
      // the cap keeps the never-read one even when re-reads sort first by id
      assert.deepEqual((await dueSetterContacts(tx as unknown as postgres.Sql, recent, 1)).map((r) => r.contact_id), ["Z_NEW"]);
      throw new Rollback();
    });
  } catch (e) { if (!(e instanceof Rollback)) throw e; }
  finally { await store.close(); }
});
