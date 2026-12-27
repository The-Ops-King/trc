/**
 * The weekly setter report inside /v2's Sales view. Every rule is setter-core.ts's, the same code the Setter tab runs: this only asks it
 * for a week, then asks it again for one person at a time, so a number and the people behind it can't disagree.
 */
import {
  activity, attendance, buildEpisodes, peopleDialedByDay, ratio, segmentNumbers, BOOK_GRACE_MIN, CADENCE_DAYS, CONNECTED_CALL_S, DIAL_COLLAPSE_MIN, POSITIVE_OUTCOMES,
  SALE_DAYS, SEGMENTS, SEGMENT_LABEL, SETTER_FROM, SETTER_REASONS, TARGETS, type Ctx, type Episode, type Message, type Registration, type Segment, type SegmentNumbers, type Target,
} from "../setter-core.ts";
import type { SetterData } from "../setter-data.ts";
import { desiredCards, windowVersions, STAGES, STAGE_LABEL } from "../setter-pipeline.ts";
import { laWallTimeToUtc } from "../session.ts";
import { addDays, isDay } from "./dates.mjs";
import { dayOf } from "./model.ts";

/** Below this many leads a rate is shown but not judged. Above this share of leads still in their window, a miss isn't one yet. Both as on the Setter tab. */
const MIN_SAMPLE = 10, OPEN_SHARE = 0.25, OUTCOME_COVERAGE = 0.8;
const midnight = (ymd: string) => { const [y, m, d] = ymd.split("-").map(Number) as [number, number, number]; return laWallTimeToUtc(y, m - 1, d, 0, 0); };
const monday = (ymd: string): string => addDays(ymd, -((new Date(`${ymd}T12:00:00Z`).getUTCDay() + 6) % 7));

type Seg = Segment | "all";
type Num = Exclude<keyof SegmentNumbers, "segment"> | "unreachable" | "touches" | "perContacted" | "perBooked";
type Rule = {
  key: Num; name: string; def: string; money?: true; per?: true; only?: Segment;
  rate?: (n: SegmentNumbers) => [number, number]; target?: Target | ((s: Seg) => Target | null);
};
const post = (t: Target) => (s: Seg) => (s === "pre_webinar" || s === "all" ? null : t);
export const RULES: Rule[] = [
  { key: "leads", name: "Leads", def: "People who entered the segment this week, one per person and session." },
  { key: "unreachable", name: "Can't be reached", def: "DND on in GHL, or no phone. Left out of the rates below." },
  { key: "open", name: "Window still open", def: `Reachable, not booked and still inside their window. Before the webinar that ends when it starts, after it at the end of day ${CADENCE_DAYS}. These numbers can still move.` },
  { key: "showed", name: "Showed up to the webinar", def: "Of the leads worked before the webinar.", only: "pre_webinar", rate: (n) => [n.showed ?? 0, n.leads] },
  { key: "contacted", name: "Contacted", def: "At least one call or text from the team, out of the leads who can be reached.", rate: (n) => [n.contacted, n.eligible], target: TARGETS.contacted },
  { key: "calls", name: "Calls to these leads", def: `Inside each lead's window, by anyone on the team. Redials within ${DIAL_COLLAPSE_MIN} minutes count once.` },
  { key: "texts", name: "Texts to these leads", def: "By a person on the team. Texts sent by a workflow aren't counted." },
  { key: "touches", name: "Touches per lead", def: "Calls and texts divided by leads who can be reached. Not judged before the webinar, where the window is shorter.", per: true, rate: (n) => [n.calls + n.texts, n.eligible], target: post(TARGETS.touchesPerLead) },
  { key: "connected", name: "Live connection", def: `A call of ${CONNECTED_CALL_S} seconds or more after the team's first touch, out of the leads called.`, rate: (n) => [n.connected, n.called], target: TARGETS.liveConnection },
  { key: "textedBack", name: "Text response", def: "Texted back after the team texted them, out of the leads texted. A STOP doesn't count.", rate: (n) => [n.textedBack, n.texted], target: TARGETS.smsResponse },
  { key: "responded", name: "Combined response", def: "Texted back after any team touch, or had a connected call, out of the leads contacted.", rate: (n) => [n.responded, n.contacted], target: TARGETS.combinedResponse },
  { key: "positive", name: "Positive engagement", def: `Last Outcome on the contact is "${POSITIVE_OUTCOMES.join('" or "')}", out of the leads contacted. Judged once ${Math.round(OUTCOME_COVERAGE * 100)}% of them have a Last Outcome.`, rate: (n) => [n.positive, n.contacted], target: TARGETS.positive },
  { key: "booked", name: "Booked", def: "A welcome or sales call booked inside the window, out of all leads. Cancelled bookings don't count.", rate: (n) => [n.booked, n.leads],
    target: (s) => (s === "no_show" ? TARGETS.noShowBooked : s === "attended_no_book" ? TARGETS.attendedBooked : null) },
  { key: "respondersBooked", name: "Responders who booked", def: "Leads who responded and booked, out of the leads who responded.", rate: (n) => [n.respondersBooked, n.responded], target: TARGETS.respondersBooked },
  { key: "sales", name: "Sales", def: `Closed won or deposit on a Sales Call within ${SALE_DAYS} days of entering the segment, for leads the team reached or who booked. Credited to one window only.` },
  { key: "revenue", name: "Contract value", def: "From those Sales Calls.", money: true },
  { key: "cash", name: "Cash", def: "From those Sales Calls.", money: true },
  { key: "perContacted", name: "Contract value per lead contacted", def: "Contract value divided by the leads the team contacted.", money: true, per: true, rate: (n) => [n.revenue, n.contacted] },
  { key: "perBooked", name: "Contract value per booked call", def: "Contract value divided by the leads who booked.", money: true, per: true, rate: (n) => [n.revenue, n.booked] },
];
const read = (n: SegmentNumbers, k: Num): number => (k === "unreachable" ? n.leads - n.eligible : k === "touches" ? n.calls + n.texts : k === "perContacted" || k === "perBooked" ? n.revenue : n[k] ?? 0);
const targetText = (t: Target, per?: boolean) => {
  const f = (v: number) => (per ? String(v) : `${Math.round(v * 100)}%`);
  return t.high === null ? (t.low >= 1 && !per ? "100%" : `${f(t.low)} or more`) : `${f(t.low)} to ${f(t.high)}`;
};

export type Cell = { value: number | null; num?: number; den?: number; verdict?: "On target" | "Below" | "Too few" | "In progress"; note?: string };
function cell(r: Rule, n: SegmentNumbers, seg: Seg): Cell | null {
  if (r.only && seg !== r.only) return null;
  const v = read(n, r.key);
  if (!r.rate) return { value: v };
  if (r.key === "positive" && n.contacted && n.outcomesFiled < OUTCOME_COVERAGE * n.contacted) return { value: null, note: `${n.outcomesFiled} of ${n.contacted} filled in` };
  const [num, den] = r.rate(n), share = ratio(num, den), t = typeof r.target === "function" ? r.target(seg) : r.target;
  const out: Cell = { value: r.per ? share : v, num, den };
  if (t && share !== null) out.verdict = den < MIN_SAMPLE ? "Too few" : share >= t.low - 1e-9 ? "On target" : n.eligible > 0 && n.open / n.eligible > OPEN_SHARE ? "In progress" : "Below";
  return out;
}

export function setterWeek(data: SetterData, asked: string | null, now: Date, scriptsFrom: Date | null, link: string) {
  const today = dayOf(now), first = monday(dayOf(SETTER_FROM)), last = monday(today), want = asked && isDay(asked) ? monday(asked) : last;
  const week = want < first ? first : want > last ? last : want, from = midnight(week), to = midnight(addDays(week, 7));
  const inWeek = (d: Date) => d >= from && d < to;
  // a contact with no name in GHL comes with their email instead, and emails don't leave the server
  const nameOf = (id: string | null) => { const n = id ? data.names.get(id) : null; return n && !n.includes("@") ? n : "No name"; };
  const who = (id: string | null) => ({ name: nameOf(id), url: id ? `${link}${id}` : null });
  const user = (id: string) => (data.teamNames.get(id) ?? "No name").split("@")[0]!;

  const byContact = new Map<string, Message[]>();
  for (const m of data.messages) { const l = byContact.get(m.contactId); if (l) l.push(m); else byContact.set(m.contactId, [m]); }
  const ctx: Ctx = { now, messages: data.messages, team: data.team, fields: data.inputs.fields, credited: data.credited, showedFor: (e) => attendance(e, e.sessionAt, data.inputs) === "attended" };
  const just = (eps: Episode[]): Ctx => ({ ...ctx, messages: [...new Set(eps.map((e) => e.contactId))].flatMap((id) => (id ? byContact.get(id) ?? [] : [])) });
  const flat = (n: SegmentNumbers) => Object.fromEntries(RULES.map((r) => [r.key, read(n, r.key)]).filter(([, v]) => v)) as Partial<Record<Num, number>>;

  const versionOf = new Map<Episode, string>();
  for (const seg of SEGMENTS) {
    const mine = new Map<string, Episode[]>();
    for (const e of data.episodes) if (e.segment === seg && e.contactId && e.enteredAt <= now) mine.set(e.contactId, [...(mine.get(e.contactId) ?? []), e]);
    for (const [id, list] of mine) windowVersions(list, data.inputs.fields.get(id)?.scriptTags, seg, scriptsFrom).forEach((v, i) => versionOf.set(list[i]!, v));
  }
  const dueOf = (e: Episode) => {
    const f = e.contactId ? data.inputs.fields.get(e.contactId) : undefined, day = f?.nextCallDue ?? null;
    return day && day <= today && !e.bookedAt && !e.unreachable && e.enteredAt <= now && now < e.endsAt && SETTER_REASONS.includes(f?.entryReason ?? "") ? day : null;
  };
  // one row per window since the report starts, with its own numbers
  const leads = data.episodes.filter((e) => e.enteredAt <= now || inWeek(e.enteredAt)).map((e, i) => ({
    id: `w${i}`, ...who(e.contactId), seg: e.segment as Seg, day: dayOf(e.enteredAt), session: dayOf(e.sessionAt), week: inWeek(e.enteredAt), started: e.enteredAt <= now, script: versionOf.get(e) ?? "",
    listed: !e.bookedAt && !e.unreachable && e.enteredAt <= now && now < e.endsAt, due: dueOf(e), n: flat(segmentNumbers(e.segment, [e], just([e]))),
  }));
  const eps = data.episodes.filter((e) => inWeek(e.enteredAt)), persons = new Map<string, Episode[]>();
  for (const e of eps) persons.set(e.person, [...(persons.get(e.person) ?? []), e]);
  const people = [...persons.values()].map((list, i) => ({ id: `p${i}`, ...who(list[0]!.contactId), seg: "all" as Seg, day: dayOf(list[0]!.enteredAt), session: dayOf(list[0]!.sessionAt), n: flat(segmentNumbers("all", list, just(list))) }));
  const totals = Object.fromEntries([...SEGMENTS, "all" as const].map((s) => [s, segmentNumbers(s, s === "all" ? eps : eps.filter((e) => e.segment === s), ctx)])) as Record<Seg, SegmentNumbers>;

  // the Setter tab's own tally, asked again for one registrant at a time
  const regsOf = new Map<string, Registration[]>();
  for (const r of data.inputs.registrations) {
    const p = r.email?.toLowerCase() ?? r.contactId;
    if (p && r.sessionAt && inWeek(r.sessionAt)) { const k = `${r.sessionAt.toISOString()}|${p}`; regsOf.set(k, [...(regsOf.get(k) ?? []), r]); }
  }
  const registrants = [...regsOf.values()].flatMap((rs, i) => {
    const t = buildEpisodes({ ...data.inputs, registrations: rs }).sessions[0];
    if (!t) return [];
    const got = t.pending ? (t.attendedSoFar ? "Attended so far" : "Not sorted yet") : t.attended ? "Attended" : t.noShow ? "No-show" : "Not known";
    return [{ id: `r${i}`, ...who(rs.find((r) => r.contactId)?.contactId ?? null), at: t.sessionAt.toISOString(), got, lead: !t.notLeads }];
  });
  const signed = [...new Map(data.inputs.registrations.filter((r) => inWeek(r.createdAt) && (r.contactId || r.email)).map((r) => [r.contactId ?? r.email!.toLowerCase(), r])).values()];

  const days: string[] = Array.from({ length: 7 }, (_, i) => addDays(week, i)), dialed = peopleDialedByDay(data.messages, data.team, from, to, dayOf);
  const counts = (a: ReturnType<typeof activity>[number]) => ({ calls: a.calls, dials: a.dials, connected: a.connected, texts: a.texts });
  const team = activity(data.messages, data.team, from, to).map((a) => ({ id: a.userId, name: user(a.userId), ...counts(a), leads: a.leads, days: days.map((d) => dialed.get(a.userId)?.get(d) ?? 0) }));
  const work = [...byContact].flatMap(([id, ms]) => {
    const by = peopleDialedByDay(ms, data.team, from, to, dayOf);
    return activity(ms, data.team, from, to).map((a) => ({ id: `${a.userId}:${id}`, user: a.userId, ...who(id), ...counts(a), days: [...(by.get(a.userId)?.keys() ?? [])] }));
  });

  return {
    today, week, first, last, days, gaps: data.gaps, grace: BOOK_GRACE_MIN, cadence: CADENCE_DAYS, collapse: DIAL_COLLAPSE_MIN, minSample: MIN_SAMPLE, since: dayOf(SETTER_FROM),
    segments: SEGMENTS.map((s) => ({ key: s as Seg, name: SEGMENT_LABEL[s] })),
    rules: RULES.map((r) => {
      const t = (s: Seg) => (typeof r.target === "function" ? r.target(s) : r.target ?? null), a = t("no_show"), b = t("attended_no_book");
      const same = a && b && targetText(a, r.per) === targetText(b, r.per);
      return {
        key: r.key, name: r.name, def: r.def, money: !!r.money, per: !!r.per, cells: Object.fromEntries([...SEGMENTS, "all" as const].map((s) => [s, cell(r, totals[s], s)])) as Record<Seg, Cell | null>,
        target: !a || !b ? "" : same ? targetText(a, r.per) + (typeof r.target === "function" ? " after the webinar" : "") : `No-shows ${targetText(a, r.per)}, attended ${targetText(b, r.per)}`,
      };
    }),
    signedUp: signed.map((r, i) => ({ id: `s${i}`, ...who(r.contactId), day: dayOf(r.createdAt) })),
    sessions: data.sessions.filter((t) => inWeek(t.sessionAt)).map((t) => {
      const z = data.zoomJoiners.get(t.sessionAt.toISOString());
      return { at: t.sessionAt.toISOString(), registrants: t.registrants, attended: t.attended, noShow: t.noShow, unknown: t.unknown, pending: t.pending, soFar: t.attendedSoFar, notLeads: t.notLeads, zoom: z ? { joined: z.joined, matched: z.matched } : null };
    }),
    registrants, leads, people, team, work,
    stages: STAGES.map((s) => ({ key: s, name: STAGE_LABEL[s] })),
    cards: [...desiredCards(data.episodes, ctx)].map(([id, c], i) => ({ id: `c${i}`, ...who(id), stage: c.stage, seg: c.segment as Seg, session: dayOf(c.sessionAt) })),
  };
}
export type SetterWeek = ReturnType<typeof setterWeek>;
