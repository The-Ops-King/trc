import { test } from "node:test";
import assert from "node:assert/strict";
import {
  attendance, buildEpisodes, desiredTags, fieldDate, segmentNumbers, sessionEnd, touches,
  type Appointment, type Inputs, type Message, type Registration,
} from "./setter-core.ts";

// Tue Dec 8 2026, 9 AM Pacific
const S = new Date("2026-12-08T17:00:00Z");
const H = 3_600_000, DAY = 86_400_000;
const at = (ms: number) => new Date(S.getTime() + ms);
const reg = (contactId: string, o: Partial<Registration> = {}): Registration => ({ contactId, email: `${contactId}@x.com`, createdAt: at(-2 * DAY), sessionAt: S, ...o });
const inputs = (o: Partial<Inputs>): Inputs => ({
  now: at(5 * H), registrations: [], zoomAttended: new Set(), zoomSessions: new Map([[S.toISOString(), at(110 * 60_000)]]),
  fields: new Map(), appointments: [], ...o,
});
const msg = (contactId: string, o: Partial<Message>): Message => ({ contactId, channel: "call", direction: "outbound", source: "app", userId: "daniel", status: "completed", durationS: 5, at: at(4 * H), ...o });

test("fieldDate: epoch ms, epoch seconds, ISO and junk", () => {
  assert.equal(fieldDate(1796749200000)?.toISOString(), "2026-12-08T17:00:00.000Z");
  assert.equal(fieldDate("1796749200")?.toISOString(), "2026-12-08T17:00:00.000Z");
  assert.equal(fieldDate("2026-12-08T17:00:00Z")?.toISOString(), "2026-12-08T17:00:00.000Z");
  assert.equal(fieldDate("soon"), null);
  assert.equal(fieldDate(""), null);
});

test("sessionEnd: Zoom's last leave, unless it is hours late (room left open) or missing", () => {
  assert.equal(sessionEnd(S, new Map([[S.toISOString(), at(100 * 60_000)]])).getTime(), at(100 * 60_000).getTime());
  assert.equal(sessionEnd(S, new Map([[S.toISOString(), at(6 * H)]])).getTime(), at(2 * H).getTime());
  assert.equal(sessionEnd(S, new Map()).getTime(), at(2 * H).getTime());
});

test("attendance: v6 for this session wins, v6 for another session is ignored, Zoom match, no-show only with evidence", () => {
  const base = inputs({});
  const r = reg("a");
  // v6 says attended for this session
  assert.equal(attendance(r, S, { ...base, fields: new Map([["a", { attendance: "Attended", sessionStart: at(5 * 60_000), lastOutcome: null }]]) }), "attended");
  // v6's value is from last week's session: ignored; Zoom reported this session and they weren't in it
  assert.equal(attendance(r, S, { ...base, fields: new Map([["a", { attendance: "Attended", sessionStart: at(-7 * DAY), lastOutcome: null }]]) }), "no_show");
  // Zoom matched them by email
  assert.equal(attendance(r, S, { ...base, zoomAttended: new Set([`e:a@x.com|${S.toISOString()}`]) }), "attended");
  // no Zoom report, no v6: unknown
  assert.equal(attendance(r, S, { ...base, zoomSessions: new Map() }), "unknown");
  // v6 no-show with no Zoom report
  assert.equal(attendance(r, S, { ...base, zoomSessions: new Map(), fields: new Map([["a", { attendance: "No-Show", sessionStart: S, lastOutcome: null }]]) }), "no_show");
});

test("buildEpisodes: pre-webinar for everyone, then no-show or attended-no-book an hour after the end", () => {
  const appts: Appointment[] = [
    // b booked during the webinar: not a setter lead afterwards
    { contactId: "b", email: null, bookedAt: at(80 * 60_000), startAt: at(2 * DAY) },
  ];
  const e = buildEpisodes(inputs({
    registrations: [reg("a"), reg("b"), reg("c"), reg("late", { createdAt: at(10 * 60_000) })],
    zoomAttended: new Set([`c:a|${S.toISOString()}`, `c:b|${S.toISOString()}`]),
    appointments: appts,
  }));
  const by = (seg: string) => e.episodes.filter((x) => x.segment === seg).map((x) => x.contactId).sort();
  assert.deepEqual(by("pre_webinar"), ["a", "b", "c"]);            // "late" registered after the start: never pre-webinar
  assert.deepEqual(by("attended_no_book"), ["a"]);
  assert.deepEqual(by("no_show"), ["c", "late"]);
  const a = e.episodes.find((x) => x.contactId === "a" && x.segment === "attended_no_book")!;
  assert.equal(a.enteredAt.getTime(), at(110 * 60_000 + H).getTime());   // last leave + 1 hour
  assert.equal(a.endsAt.getTime() - a.enteredAt.getTime(), 10 * DAY);
});

test("buildEpisodes: nobody enters a post-webinar segment before the hour is up, or when attendance is unknown", () => {
  const early = buildEpisodes(inputs({ now: at(2 * H), registrations: [reg("a")] }));
  assert.deepEqual(early.episodes.map((x) => x.segment), ["pre_webinar"]);
  const unknown = buildEpisodes(inputs({ registrations: [reg("a")], zoomSessions: new Map() }));
  assert.equal(unknown.unknownAttendance, 1);
  assert.deepEqual(unknown.episodes.map((x) => x.segment), ["pre_webinar"]);
});

test("buildEpisodes: before SETTER_FROM and without a session are left out; one episode per person and session", () => {
  const e = buildEpisodes(inputs({ registrations: [reg("old", { createdAt: new Date("2026-11-20T00:00:00Z") }), reg("x", { sessionAt: null }), reg("d"), reg("d", { createdAt: at(-DAY) })] }));
  assert.equal(e.noSession, 1);
  assert.deepEqual(e.episodes.map((x) => `${x.contactId}:${x.segment}`).sort(), ["d:no_show", "d:pre_webinar"]);
});

test("buildEpisodes: booking after entering the segment is the segment's booking", () => {
  const e = buildEpisodes(inputs({ now: at(3 * DAY), registrations: [reg("c")], appointments: [{ contactId: "c", email: null, bookedAt: at(2 * DAY), startAt: at(4 * DAY) }] }));
  const ns = e.episodes.find((x) => x.segment === "no_show")!;
  assert.equal(ns.bookedAt?.getTime(), at(2 * DAY).getTime());
  assert.deepEqual([...desiredTags(e.episodes, at(3 * DAY))], []);   // booked: off Daniel's list
});

test("touches: only the team's calls and texts count; workflow texts don't; a reply or a 30s call is a response", () => {
  const [ep] = buildEpisodes(inputs({ registrations: [reg("c")] })).episodes.filter((x) => x.segment === "no_show");
  const team = new Set(["daniel"]);
  const t = touches(ep!, [
    msg("c", {}),                                                                  // short call: a touch, not a connect
    msg("c", { channel: "sms", source: "workflow", userId: null, status: "delivered" }),       // workflow text: not a touch
    msg("c", { channel: "sms", source: "workflow", userId: "daniel", status: "delivered" }),   // workflow text sent "as" a user: not a touch
    msg("c", { channel: "sms", status: "delivered" }),                             // Daniel's text
    msg("c", { channel: "sms", direction: "inbound", userId: null }),              // they texted back
    msg("c", { at: at(-DAY) }),                                                    // before the segment: not this segment's
    msg("other", {}),
  ], team);
  assert.deepEqual(t, { calls: 1, texts: 1, called: true, texted: true, connected: false, textedBack: true });
  assert.equal(touches(ep!, [msg("c", { durationS: 45 })], team).connected, true);
  // they texted back a reminder workflow, and nobody on the team reached out: no response yet
  const only = touches(ep!, [msg("c", { channel: "sms", source: "workflow", userId: null }), msg("c", { channel: "sms", direction: "inbound", userId: null })], team);
  assert.equal(only.textedBack, false);
});

test("segmentNumbers: contacted, responded, positive, booked and sales", () => {
  const eps = buildEpisodes(inputs({ now: at(3 * DAY), registrations: [reg("c"), reg("d"), reg("e")], appointments: [{ contactId: "c", email: null, bookedAt: at(2 * DAY), startAt: at(4 * DAY) }] }))
    .episodes.filter((x) => x.segment === "no_show");
  const n = segmentNumbers("no_show", eps, {
    now: at(3 * DAY), team: new Set(["daniel"]),
    messages: [msg("c", { durationS: 60 }), msg("d", { channel: "sms", status: "delivered" })],
    fields: new Map([["c", { attendance: null, sessionStart: null, lastOutcome: "Booked" }]]),
    sales: [{ contactId: "c", email: null, at: at(5 * DAY), revenue: 8888, cash: 8888 }, { contactId: "c", email: null, at: at(60 * DAY), revenue: 1, cash: 1 }],
  });
  assert.equal(n.leads, 3);
  assert.equal(n.open, 2);
  assert.equal(n.contacted, 2);
  assert.equal(n.connected, 1);
  assert.equal(n.responded, 1);
  assert.equal(n.positive, 1);
  assert.equal(n.booked, 1);
  assert.equal(n.respondersBooked, 1);
  assert.equal(n.sales, 1);
  assert.equal(n.revenue, 8888);
});

test("desiredTags: open, unbooked leads carry their segment's tag; closed windows don't", () => {
  const e = buildEpisodes(inputs({ now: at(5 * H), registrations: [reg("a"), reg("c")], zoomAttended: new Set([`c:a|${S.toISOString()}`]) })).episodes;
  const now = desiredTags(e, at(5 * H));
  assert.deepEqual([...now.get("a")!], ["setter-attended-no-booking"]);
  assert.deepEqual([...now.get("c")!], ["setter-no-show"]);
  assert.equal(desiredTags(e, at(12 * DAY)).size, 0);
  // before the session: everyone is a pre-webinar lead
  assert.deepEqual([...desiredTags(e, at(-H)).get("a")!], ["setter-pre-webinar"]);
});
