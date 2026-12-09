import { test } from "node:test";
import assert from "node:assert/strict";
import { buildEpisodes, creditSales, isPositiveOutcome, isLostOutcome, segmentNumbers, touches, type Appointment, type Ctx, type Inputs, type Message, type Registration, type Sale } from "./setter-core.ts";
import { STAGE_ID, cardName, cardWrites, currentScripts, desiredCards, scriptTag, scriptTagsToAdd, scriptVersionsOf, windowVersions } from "./setter-pipeline.ts";

const S = new Date("2026-12-08T17:00:00Z");   // Tue Dec 8, 9 AM Pacific
const H = 3_600_000, DAY = 86_400_000;
const at = (ms: number) => new Date(S.getTime() + ms);
const reg = (contactId: string, o: Partial<Registration> = {}): Registration => ({ contactId, email: `${contactId}@x.com`, createdAt: at(-2 * DAY), sessionAt: S, ...o });
const msg = (contactId: string, o: Partial<Message>): Message => ({ contactId, channel: "call", direction: "outbound", source: "app", userId: "daniel", status: "completed", durationS: 5, at: at(4 * H), ...o });
const team = new Set(["daniel"]);

function world(o: { now?: Date; regs?: Registration[]; appts?: Appointment[]; msgs?: Message[]; sales?: Sale[]; outcome?: Record<string, string>; noShow?: string[] }) {
  const now = o.now ?? at(2 * DAY);
  const fields = new Map((o.regs ?? []).map((r) => [r.contactId!, { attendance: (o.noShow ?? []).includes(r.contactId!) ? "No-Show" : "Attended", sessionStart: S, lastOutcome: o.outcome?.[r.contactId!] ?? null }]));
  const inp: Inputs = { now, registrations: o.regs ?? [], zoomAttended: new Set(), zoomSessions: new Map([[S.toISOString(), at(110 * 60_000)]]), fields, appointments: o.appts ?? [], sales: o.sales ?? [] };
  const built = buildEpisodes(inp);
  const messages = o.msgs ?? [];
  const credited = creditSales(built.episodes, o.sales ?? [], (e, t) => { const f = touches(e, messages, team).firstTouch; return (!!e.bookedAt && e.bookedAt <= t) || (!!f && f <= t); });
  const ctx: Ctx = { now, messages, team, fields, credited };
  return { built, ctx, cards: desiredCards(built.episodes, ctx) };
}

test("Last Outcome: GHL's option has a comma; both spellings count", () => {
  assert.ok(isPositiveOutcome("Connected, Callback Set"));
  assert.ok(isPositiveOutcome("Connected Callback Set"));
  assert.ok(isPositiveOutcome("Booked"));
  assert.ok(!isPositiveOutcome("Connected, Not Interested"));
  assert.ok(isLostOutcome("Connected, Not Interested"));
  assert.ok(!isLostOutcome("No Answer"));
  // and the report's Positive count reads the real option
  const w = world({ regs: [reg("A")], msgs: [msg("A", { at: at(5 * H) })], outcome: { A: "Connected, Callback Set" } });
  assert.equal(segmentNumbers("attended_no_book", w.built.episodes, w.ctx).positive, 1);
});

test("pipeline: no card until the team touches the lead in a window", () => {
  const w = world({ regs: [reg("A")], msgs: [msg("A", { at: at(-5 * DAY), userId: "daniel" })] });   // before the window
  assert.equal(w.cards.size, 0);
});

test("pipeline: contacted, then responded on a text back", () => {
  let w = world({ regs: [reg("A")], msgs: [msg("A", { at: at(5 * H) })] });
  assert.equal(w.cards.get("A")?.stage, "contacted");
  w = world({ regs: [reg("A")], msgs: [msg("A", { at: at(5 * H), channel: "sms", status: "delivered" }), msg("A", { at: at(6 * H), channel: "sms", direction: "inbound", userId: null })] });
  assert.equal(w.cards.get("A")?.stage, "responded");
  // a STOP is not a response: it loses the lead
  w = world({ regs: [reg("A")], msgs: [msg("A", { at: at(5 * H), channel: "sms" }), msg("A", { at: at(6 * H), channel: "sms", direction: "inbound", userId: null, optOut: true })] });
  assert.deepEqual([w.cards.get("A")?.stage, w.cards.get("A")?.status], ["lost", "lost"]);
});

test("pipeline: booked, showed, won; a lost Sales Call is lost", () => {
  const base = { regs: [reg("A")], msgs: [msg("A", { at: at(5 * H) })] };
  const appt = (o: Partial<Appointment>): Appointment => ({ contactId: "A", email: "a@x.com", bookedAt: at(6 * H), startAt: at(3 * DAY), ...o });
  assert.equal(world({ ...base, appts: [appt({})] }).cards.get("A")?.stage, "booked");
  assert.equal(world({ ...base, appts: [appt({ showed: true })] }).cards.get("A")?.stage, "showed");
  assert.equal(world({ ...base, appts: [appt({ showed: true, disposition: "lost" })] }).cards.get("A")?.stage, "lost");
  const won = world({ ...base, now: at(5 * DAY), appts: [appt({ showed: true, disposition: "closed_won" })], sales: [{ contactId: "A", email: "a@x.com", at: at(3 * DAY), revenue: 8888, cash: 2000 }] }).cards.get("A");
  assert.deepEqual([won?.stage, won?.status, won?.value], ["won", "won", 8888]);
  // a booked call that didn't happen: still Booked while the window runs, Lost once it's over
  assert.equal(world({ ...base, now: at(4 * DAY), appts: [appt({ showed: false })] }).cards.get("A")?.stage, "booked");
  assert.equal(world({ ...base, now: at(12 * DAY), appts: [appt({ showed: false })] }).cards.get("A")?.stage, "lost");
});

test("pipeline: day 10 with no booking is lost after the webinar, but a pre-webinar window ending is not", () => {
  assert.equal(world({ regs: [reg("A")], msgs: [msg("A", { at: at(5 * H) })], now: at(12 * DAY) }).cards.get("A")?.stage, "lost");
  // texted before the session, attended, not touched again: the card stays Contacted while the attended window runs
  const w = world({ regs: [reg("A")], msgs: [msg("A", { at: at(-1 * DAY), channel: "sms" })], now: at(2 * DAY) });
  assert.deepEqual([w.cards.get("A")?.stage, w.cards.get("A")?.segment], ["contacted", "attended_no_book"]);
  // Last Outcome Not Interested with no booking
  assert.equal(world({ regs: [reg("A")], msgs: [msg("A", { at: at(5 * H) })], outcome: { A: "Connected, Not Interested" } }).cards.get("A")?.stage, "lost");
});

test("cardWrites: only cards that differ; never a card nobody wants", () => {
  const w = world({ regs: [reg("A"), reg("B")], msgs: [msg("A", { at: at(5 * H) }), msg("B", { at: at(5 * H) })] });
  const names = new Map([["A", "Ann"], ["B", "Bo"]]);
  const a = w.cards.get("A")!;
  const writes = cardWrites(w.cards, [
    { id: "o1", contactId: "A", stageId: STAGE_ID.contacted, status: "open", value: 0, name: cardName("Ann", a) },
    { id: "o9", contactId: "Z", stageId: STAGE_ID.won, status: "won", value: 1, name: "Zed" },
  ], names);
  assert.deepEqual(writes.map((x) => x.contactId), ["B"]);
  assert.equal(writes[0]!.current, null);
  assert.match(writes[0]!.name, /^Bo · Attended, didn't book \(Dec 8\)$/);
});

test("script versions: from the custom values; a tag when a window opens, only if the person lacks the current version", () => {
  const cur = currentScripts([{ name: "Setter Script - No-show", value: "V2 (Dec 15)" }, { name: "Setter Script - Attended", value: "  " }, { name: "Other", value: "x" }]);
  assert.deepEqual(cur, { no_show: "V2 (Dec 15)" });
  assert.equal(scriptTag("no_show", "V2 (Dec 15)"), "script-no-show-v2-dec-15");
  assert.deepEqual(scriptVersionsOf(["Lead", "script-no-show-v10", "script-no-show-v2"], "no_show"), ["v2", "v10"]);
  assert.deepEqual(scriptVersionsOf(["script-no-show-v1"], "attended_no_book"), []);
  const now = at(3 * DAY);
  const tags: Record<string, string[]> = { A: ["script-no-show-v2-dec-15"], B: ["script-no-show-v1"], C: [], D: [] };
  const adds = scriptTagsToAdd([
    { contactId: "A", segment: "no_show", enteredAt: at(2 * DAY) },          // already has the current version
    { contactId: "B", segment: "no_show", enteredAt: at(2 * DAY) },          // an earlier window had v1: this one gets v2
    { contactId: "C", segment: "attended_no_book", enteredAt: at(2 * DAY) }, // no version set for the segment
    { contactId: "D", segment: "no_show", enteredAt: at(-1 * DAY) },         // opened 4 days ago: never tagged late
  ], (id) => tags[id], cur, now);
  assert.deepEqual(adds, [{ contactId: "B", tag: "script-no-show-v2-dec-15" }]);
});

test("script versions: each window by the version current when it opened; before tracking, none", () => {
  const from = at(0);
  const w = (d: number) => ({ enteredAt: at(d * DAY) });
  assert.deepEqual(windowVersions([w(1), w(20)], ["script-no-show-v1"], "no_show", from), ["v1", "v1"]);
  assert.deepEqual(windowVersions([w(20), w(1)], ["script-no-show-v2", "script-no-show-v1"], "no_show", from), ["v2", "v1"]);
  assert.deepEqual(windowVersions([w(-5), w(1)], ["script-no-show-v1"], "no_show", from), ["", "v1"]);
  assert.deepEqual(windowVersions([w(1)], ["script-no-show-v1"], "no_show", null), [""]);
});

test("pipeline: a card never moves back down across windows", () => {
  // texted back before the webinar (Responded), no-showed, one unanswered call in the no-show window: still Responded
  const pre = world({ regs: [reg("A")], noShow: ["A"], now: at(2 * DAY),
    msgs: [msg("A", { at: at(-1 * DAY), channel: "sms", status: "delivered" }), msg("A", { at: at(-1 * DAY + H), channel: "sms", direction: "inbound", userId: null }), msg("A", { at: at(5 * H) })] });
  assert.deepEqual([pre.cards.get("A")?.stage, pre.cards.get("A")?.segment], ["responded", "no_show"]);
  // went Lost (day 10, no booking), registered again: stays Lost until the team works the new window, then reopens
  const S2 = at(20 * DAY);
  const regs = [reg("A"), reg("A", { createdAt: at(18 * DAY), sessionAt: S2 })];
  const lost = world({ regs, msgs: [msg("A", { at: at(5 * H) })], now: at(19 * DAY) });
  assert.equal(lost.cards.get("A")?.stage, "lost");
  const back = world({ regs, msgs: [msg("A", { at: at(5 * H) }), msg("A", { at: at(18 * DAY + 2 * H) })], now: at(19 * DAY) });
  assert.deepEqual([back.cards.get("A")?.stage, back.cards.get("A")?.status, back.cards.get("A")?.segment], ["contacted", "open", "pre_webinar"]);
});
