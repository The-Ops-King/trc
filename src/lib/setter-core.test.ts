import { test } from "node:test";
import assert from "node:assert/strict";
import {
  activity, peopleDialedByDay, attendance, buildEpisodes, creditSales, desiredTags, endOfLaDay, fieldDate, segmentNumbers, sessionEnd, touches,
  type Appointment, type Episode, type Inputs, type Message, type Registration, type Sale,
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
  assert.equal(a.touchFrom.getTime(), at(110 * 60_000).getTime());         // the hour before entering is the setter's too
  assert.equal(a.endsAt.toISOString(), "2026-12-19T08:00:00.000Z");        // the end of day 10 (Fri Dec 18), Pacific
});

test("buildEpisodes: nobody enters a post-webinar segment before the hour is up, or when attendance is unknown", () => {
  const early = buildEpisodes(inputs({ now: at(2 * H), registrations: [reg("a")] }));
  assert.deepEqual(early.episodes.map((x) => x.segment), ["pre_webinar"]);
  const unknown = buildEpisodes(inputs({ registrations: [reg("a")], zoomSessions: new Map() }));
  assert.deepEqual(unknown.sessions.map((t) => [t.registrants, t.unknown, t.pending]), [[1, 1, 0]]);
  assert.deepEqual(early.sessions.map((t) => [t.registrants, t.pending]), [[1, 1]]);
  assert.deepEqual(unknown.episodes.map((x) => x.segment), ["pre_webinar"]);
});

test("buildEpisodes: scoped by the session (a November registrant for a December session is in), no session is left out, one per person and session", () => {
  const e = buildEpisodes(inputs({ registrations: [
    reg("nov", { createdAt: new Date("2026-11-20T00:00:00Z") }),                                                          // Dec 8 session: in
    reg("old", { createdAt: new Date("2026-11-20T00:00:00Z"), sessionAt: new Date("2026-11-24T17:00:00Z") }),         // Nov session: out
    reg("x", { sessionAt: null }), reg("d"), reg("d", { createdAt: at(-DAY) }),
  ] }));
  assert.equal(e.noSession, 1);
  assert.deepEqual(e.episodes.map((x) => `${x.contactId}:${x.segment}`).sort(), ["d:no_show", "d:pre_webinar", "nov:no_show", "nov:pre_webinar"]);
  assert.equal(e.episodes.find((x) => x.contactId === "d" && x.segment === "pre_webinar")!.enteredAt.getTime(), at(-2 * DAY).getTime());   // the earliest registration
  assert.equal(e.sessions[0]!.registrants, 2);
});

test("buildEpisodes: a re-registration ends the earlier window, so a person carries one tag at a time", () => {
  const S2 = at(3 * DAY);
  const e = buildEpisodes(inputs({ now: at(2 * DAY), registrations: [reg("r"), reg("r", { createdAt: at(DAY), sessionAt: S2 })] }));
  const ns = e.episodes.find((x) => x.segment === "no_show")!;
  const pre2 = e.episodes.find((x) => x.segment === "pre_webinar" && +x.sessionAt === +S2)!;
  assert.equal(ns.endsAt.getTime(), pre2.enteredAt.getTime());
  assert.deepEqual([...desiredTags(e.episodes, at(2 * DAY)).get("r")!], ["setter-pre-webinar"]);
  assert.deepEqual([...desiredTags(e.episodes, at(10 * H)).get("r")!], ["setter-no-show"]);
});

test("buildEpisodes: a cancelled booking is no booking", () => {
  const e = buildEpisodes(inputs({ now: at(3 * DAY), registrations: [reg("c")], appointments: [
    { contactId: "c", email: null, bookedAt: at(80 * 60_000), startAt: at(2 * DAY), status: "cancelled" },
    { contactId: "c", email: null, bookedAt: at(2 * DAY), startAt: at(4 * DAY), status: "cancelled" },
  ] }));
  const ns = e.episodes.find((x) => x.segment === "no_show")!;
  assert.equal(ns.bookedAt, null);
});

test("endOfLaDay: the next Pacific midnight after day N, across the DST change", () => {
  assert.equal(endOfLaDay(new Date("2026-12-08T19:50:00Z"), 10).toISOString(), "2026-12-19T08:00:00.000Z");
  assert.equal(endOfLaDay(new Date("2027-03-10T19:00:00Z"), 0).toISOString(), "2027-03-11T08:00:00.000Z");
  assert.equal(endOfLaDay(new Date("2027-03-12T19:00:00Z"), 2).toISOString(), "2027-03-15T07:00:00.000Z");   // PDT from Mar 14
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
  assert.deepEqual(t, { calls: 1, texts: 1, called: true, texted: true, connected: false, textedBack: true, replied: true, firstTouch: at(4 * H) });
  assert.equal(touches(ep!, [msg("c", { durationS: 45 })], team).connected, true);
  // they texted back a reminder workflow, and nobody on the team reached out: no response yet
  const only = touches(ep!, [msg("c", { channel: "sms", source: "workflow", userId: null }), msg("c", { channel: "sms", direction: "inbound", userId: null })], team);
  assert.equal(only.textedBack, false);
  // a text back before the team's first touch, or a STOP, is not a response
  const early = touches(ep!, [msg("c", { channel: "sms", direction: "inbound", userId: null, at: at(3 * H) }), msg("c", { channel: "sms" })], team);
  assert.equal(early.textedBack, false);
  assert.equal(touches(ep!, [msg("c", { channel: "sms" }), msg("c", { channel: "sms", direction: "inbound", userId: null, at: at(5 * H), optOut: true })], team).textedBack, false);
  // a double-dial is one call; the hour between the webinar's end and entering the segment counts
  const dd = touches(ep!, [msg("c", { at: at(2 * H) }), msg("c", { at: at(2 * H + 5 * 60_000), durationS: 50 }), msg("c", { at: at(3 * H) })], team);
  assert.equal(dd.calls, 2);
  assert.equal(dd.connected, true);
});

test("creditSales: one window per sale, only when the setters worked it; a second close within 30 days is the same sale", () => {
  const eps = buildEpisodes(inputs({ now: at(3 * DAY), registrations: [reg("c"), reg("u")] })).episodes;
  const worked = (e: Episode) => e.contactId === "c";
  const sales: Sale[] = [
    { contactId: "c", email: null, at: at(5 * DAY), revenue: 8888, cash: 8888 },
    { contactId: "c", email: null, at: at(6 * DAY), revenue: 8888, cash: 8888 },     // entered twice
    { contactId: "u", email: null, at: at(5 * DAY), revenue: 7777, cash: 7777 },     // nobody on the team touched u
  ];
  const cr = creditSales(eps, sales, worked);
  assert.equal([...cr.values()].flat().length, 1);
  const [e] = [...cr.keys()];
  assert.equal(e!.segment, "no_show");                                                // the latest worked window, not pre-webinar too
});

test("segmentNumbers: contacted, responded, positive, booked and sales", () => {
  const eps = buildEpisodes(inputs({ now: at(3 * DAY), registrations: [reg("c"), reg("d"), reg("e")], appointments: [{ contactId: "c", email: null, bookedAt: at(2 * DAY), startAt: at(4 * DAY) }] }))
    .episodes.filter((x) => x.segment === "no_show");
  const n = segmentNumbers("no_show", eps, {
    now: at(3 * DAY), team: new Set(["daniel"]),
    messages: [msg("c", { durationS: 60 }), msg("d", { channel: "sms", status: "delivered" })],
    fields: new Map([["c", { attendance: null, sessionStart: null, lastOutcome: "Booked" }]]),
    credited: creditSales(eps, [{ contactId: "c", email: null, at: at(5 * DAY), revenue: 8888, cash: 8888 }, { contactId: "c", email: null, at: at(60 * DAY), revenue: 1, cash: 1 }], () => true),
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
  assert.equal(n.outcomesFiled, 1);
});

test("segmentNumbers: All counts a person once; unreachable leads are not eligible and not tagged", () => {
  const eps = buildEpisodes(inputs({ now: at(3 * DAY), registrations: [reg("c"), reg("dnd")], fields: new Map([["dnd", { attendance: null, sessionStart: null, lastOutcome: null, unreachable: true }]]) })).episodes;
  const ctx = { now: at(3 * DAY), team: new Set(["daniel"]), messages: [msg("c", { at: at(-H) }), msg("c", { at: at(4 * H) })], fields: new Map(), credited: new Map() };
  const all = segmentNumbers("all", eps, ctx);
  assert.equal(all.leads, 2);                 // c and dnd, each in two segments
  assert.equal(all.eligible, 1);
  assert.equal(all.contacted, 1);
  assert.equal(all.calls, 2);                 // one in each window
  assert.equal(all.outcomesFiled, 0);
  assert.equal(desiredTags(eps, at(5 * H)).has("dnd"), false);
});

test("activity: each person's calls (redials folded), dials, connects, texts and leads in the week; workflow texts left out", () => {
  const ms = [msg("a", {}), msg("a", { at: at(4 * H + 60_000), durationS: 40 }), msg("b", { userId: "nick" }), msg("b", { channel: "sms", source: "workflow" }), msg("b", { at: at(-30 * DAY) })];
  const a = activity(ms, new Set(["daniel", "nick"]), at(0), at(DAY));
  assert.deepEqual(a.map((x) => [x.userId, x.calls, x.dials, x.connected, x.texts, x.leads]), [["daniel", 1, 2, 1, 0, 1], ["nick", 1, 1, 0, 0, 1]]);
});

test("peopleDialedByDay: each person once a day however many dials; texts, workflows, inbound and other days left out; a person called on two days counts on each", () => {
  const ms = [msg("a", {}), msg("a", { at: at(3 * H) }), msg("b", { at: at(4 * H) }), msg("c", { channel: "sms" }), msg("d", { source: "workflow" }), msg("e", { direction: "inbound" }),
    msg("a", { at: at(DAY + H) }), msg("f", { userId: "nick" }), msg("g", { at: at(-30 * DAY) })];
  const dayOf = (d: Date) => (d.getTime() - at(0).getTime() >= DAY ? "d2" : "d1");
  const m = peopleDialedByDay(ms, new Set(["daniel", "nick"]), at(0), at(2 * DAY), dayOf);
  assert.deepEqual([...m.get("daniel")!], [["d1", 2], ["d2", 1]]);
  assert.deepEqual([...m.get("nick")!], [["d1", 1]]);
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

test("buildEpisodes: with two sessions ahead, the next session's pre-webinar window wins; the older no-show window is dropped", () => {
  const B = at(2 * DAY);
  const e = buildEpisodes(inputs({ now: at(DAY), registrations: [reg("p", { createdAt: at(-3 * DAY) }), reg("p", { createdAt: at(-2 * DAY), sessionAt: B })] }));
  const got = e.episodes.map((x) => `${x.segment}@${+x.sessionAt === +S ? "A" : "B"}`).sort();
  assert.deepEqual(got, ["pre_webinar@A", "pre_webinar@B"]);
  const preB = e.episodes.find((x) => +x.sessionAt === +B)!;
  assert.equal(preB.enteredAt.getTime(), S.getTime());                   // starts when session A starts
  assert.deepEqual([...desiredTags(e.episodes, at(5 * H)).get("p")!], ["setter-pre-webinar"]);
});

test("buildEpisodes: a November registrant's pre-webinar window starts at SETTER_FROM", () => {
  const D1 = new Date("2026-12-01T19:00:00Z");
  const e = buildEpisodes(inputs({ now: D1, registrations: [reg("n", { createdAt: new Date("2026-11-25T00:00:00Z"), sessionAt: D1 })] }));
  assert.equal(e.episodes[0]!.enteredAt.toISOString(), "2026-12-01T08:00:00.000Z");
});

test("creditSales: work after the sale doesn't earn it; a deposit and its close are one sale at the larger amounts", () => {
  const eps = buildEpisodes(inputs({ now: at(3 * DAY), registrations: [reg("c")] })).episodes;
  const touchAt = at(6 * DAY);
  const workedBefore = (_e: Episode, saleAt: Date) => touchAt <= saleAt;
  assert.equal(creditSales(eps, [{ contactId: "c", email: null, at: at(5 * DAY), revenue: 1, cash: 1 }], workedBefore).size, 0);
  const cr = creditSales(eps, [
    { contactId: "c", email: null, at: at(7 * DAY), revenue: 1000, cash: 1000 },
    { contactId: "c", email: null, at: at(8 * DAY), revenue: 10000, cash: 9000 },
  ], workedBefore);
  assert.deepEqual([...cr.values()].flat().map((s) => [s.revenue, s.cash]), [[10000, 9000]]);
});

test("segmentNumbers: an unreachable lead's touches stay out of the rates; SMS response needs a team text", () => {
  const eps = buildEpisodes(inputs({ now: at(3 * DAY), registrations: [reg("c"), reg("dnd")], fields: new Map([["dnd", { attendance: null, sessionStart: null, lastOutcome: null, unreachable: true }]]) }))
    .episodes.filter((x) => x.segment === "no_show");
  const n = segmentNumbers("no_show", eps, {
    now: at(3 * DAY), team: new Set(["daniel"]), fields: new Map(), credited: new Map(),
    messages: [msg("dnd", {}), msg("c", {}), msg("c", { channel: "sms", direction: "inbound", userId: null, at: at(5 * H) })],
  });
  assert.deepEqual([n.leads, n.eligible, n.contacted, n.calls], [2, 1, 1, 1]);
  assert.deepEqual([n.texted, n.textedBack, n.responded], [0, 0, 1]);    // called, then they texted back: a response, not an SMS response
});

test("buildEpisodes: customers and people with a call already booked are nobody's lead; two contacts with one email are one person", () => {
  const e = buildEpisodes(inputs({
    now: at(5 * H),
    registrations: [reg("buyer"), reg("booked"), reg("dupA", { email: "same@x.com" }), reg("dupB", { email: "same@x.com", createdAt: at(-DAY) })],
    fields: new Map([["buyer", { attendance: null, sessionStart: null, lastOutcome: null, customer: true }]]),
    appointments: [{ contactId: "booked", email: null, bookedAt: at(-3 * DAY), startAt: at(DAY) }],
    zoomSessions: new Map([[S.toISOString(), at(110 * 60_000)]]),
  }));
  assert.deepEqual(e.episodes.map((x) => `${x.contactId}:${x.segment}`).sort(), ["dupA:no_show", "dupA:pre_webinar"]);
  assert.equal(e.sessions[0]!.registrants, 3);
  assert.equal(e.sessions[0]!.notLeads, 2);
  // a sale before the window counts as a customer too
  const sold = buildEpisodes(inputs({ now: at(-H), registrations: [reg("s")], sales: [{ contactId: "s", email: null, at: at(-3 * DAY), revenue: 1, cash: 1 }] }));
  assert.equal(sold.episodes.length, 0);
});

test("buildEpisodes: a session not sorted yet still says who is known to have attended", () => {
  const e = buildEpisodes(inputs({ now: at(H), registrations: [reg("a"), reg("b")], zoomAttended: new Set([`c:a|${S.toISOString()}`]) }));
  assert.deepEqual([e.sessions[0]!.pending, e.sessions[0]!.attendedSoFar, e.sessions[0]!.attended], [2, 1, 0]);
});
