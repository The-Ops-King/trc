/**
 * Every rate and total on /v2. Pure functions: rows in, numbers out. dashboards/trc-v2/METRICS.md describes each one.
 * A number is always worked out from the rows it returns, so the number and its list can't disagree.
 */
import { DEF, DEFS } from "./definitions.ts";
import type { Attendee, Call, Flag, Kind, Lead, Model, Payment, PersonInfo, Sale, Spend, Status, Webinar } from "./model.ts";

export const SMALL = 5;

// ── The model as the page holds it: every row knows its person ──
export type Who = { name: string; url: string | null; source: string; campaign: string };
type With<T> = T & Who;
export type Page = Omit<Model, "calls" | "payments" | "pending" | "sales" | "leads" | "attendees" | "flags"> & {
  calls: With<Call>[]; payments: With<Payment>[]; pending: With<Payment>[]; sales: With<Sale>[]; leads: Lead[]; attendees: With<Attendee>[]; flags: With<Flag>[];
  callsBy: Map<string, With<Call>[]>; paysBy: Map<string, With<Payment>[]>;
};
const UNKNOWN: PersonInfo = { name: "Not matched to anyone", contactId: null, source: "Not tracked", campaign: "No campaign" };
const groupBy = <T extends { personId: string }>(rows: T[]) => { const m = new Map<string, T[]>(); for (const r of rows) { const l = m.get(r.personId); if (l) l.push(r); else m.set(r.personId, [r]); } return m; };

/** Rows come from the server with a person's id only. `contactLink` is where a contact opens in GHL. */
export function hydrate(model: Model, contactLink: string): Page {
  const who = (id: string | null, name?: string | null): Who => {
    const p = (id && model.people[id]) || UNKNOWN;
    return { name: name || p.name, url: p.contactId ? `${contactLink}${p.contactId}` : null, source: p.source, campaign: p.campaign };
  };
  const add = <T extends { personId: string | null }>(rows: T[]) => rows.map((r) => ({ ...r, ...who(r.personId) }));
  const calls = add(model.calls), payments = add(model.payments);
  return {
    ...model, calls, payments, pending: add(model.pending), sales: add(model.sales), flags: add(model.flags),
    attendees: model.attendees.map((a) => ({ ...a, ...who(a.personId, a.name) })), callsBy: groupBy(calls), paysBy: groupBy(payments),
  };
}

// ── Filters ──
export type Range = { from: string; to: string };
export type Opts = { closer?: string | string[]; type?: string | string[]; source?: string | string[]; campaign?: string | string[]; cancels?: boolean; deposits?: boolean };
export const FILTERS = ["closer", "type", "source", "campaign"] as const;
export type Filter = (typeof FILTERS)[number];
const inRange = (d: string | null, r: Range) => !!d && (!r.from || d >= r.from) && (!r.to || d <= r.to);
const listOf = (v: string | string[] | undefined): string[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
/** One value, a list of values, or nothing for everything. "none" is a record with no closer. */
const has = (v: string | null | undefined, want: string | string[] | undefined) => { const w = listOf(want); return !w.length || w.includes(v || "none"); };
/** The filters every page shares. A row with no call type (a registration, a note) isn't held to that filter. */
export const isFor = (x: { closer?: string | null; type?: string; source?: string; campaign?: string }, o: Opts = {}) =>
  has(x.closer, o.closer) && (x.type === undefined || has(x.type, o.type)) && has(x.source, o.source) && has(x.campaign, o.campaign);

// ── A number and what's behind it ──
export type List = "people" | "calls" | "waiting" | "sales" | "payments" | "leads" | "ads" | "webinars" | "room";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = any;
export type M = {
  kind: "count" | "pct" | "money" | "days" | "ratio"; value: number | null; list: List; rows: Row[]; num?: number; den?: number; small?: boolean;
  /** Something about this number the reader should know, under it. */
  partial?: string | null;
  /** Why there's no number at all. */
  none?: string; plus?: boolean; over?: boolean; today?: boolean;
};
const sum = <T>(rows: T[], f: (r: T) => number) => rows.reduce((t, x) => t + f(x), 0);
const uniq = (rows: Array<{ personId: string | null }>) => new Set(rows.map((r) => r.personId)).size;
const count = (rows: Row[], list: List, extra?: Partial<M>): M => ({ kind: "count", value: sum(rows, (r) => r.n ?? 1), list, rows, ...extra });
const money = (rows: Row[], list: List, f: (r: Row) => number, extra?: Partial<M>): M => ({ kind: "money", value: sum(rows, f), list, rows, ...extra });
const rate = (num: number, den: number, list: List, rows: Row[], extra?: Partial<M>): M => ({ kind: "pct", value: den ? num / den : null, num, den, small: den > 0 && den < SMALL, list, rows, ...extra });
const over = (kind: "money" | "ratio", num: number, den: number, list: List, rows: Row[], small: boolean): M => ({ kind, value: den ? num / den : null, num, den, list, rows, small: den > 0 && small });

/** One status per person per range, first match wins. */
const ORDER: Status[] = ["showed", "noshow", "unlogged", "upcoming", "cancelled", "rescheduled"];

/** Prospects with a call due in the range, one row each. */
export function prospects(calls: With<Call>[], range: Range) {
  return [...groupBy(calls.filter((c) => inRange(c.day, range))).values()].map((cs) => {
    const status = ORDER.find((s) => cs.some((c) => c.status === s))!, last = cs.filter((c) => c.status === status).pop()!;
    // "never rebooked" looks past the range: someone who cancelled and has any later call or booking did rebook
    return { ...last, calls: cs.length, status, neverRebooked: status === "cancelled" && !cs[cs.length - 1]!.later };
  });
}

type Close = With<Sale> & { depositOnly?: boolean; fromDeposit?: boolean };
/** Sales, with deposits counted too when that toggle is on. A deposit that became a sale is one close, on the deposit's day. */
export function closesOf(model: Page, countDeposits: boolean): Close[] {
  if (!countDeposits) return model.sales;
  const out = new Map<string, Close>(model.sales.map((s) => [s.id, s])), seen = new Set<string>();
  for (const p of model.payments) {
    if (!p.deposit || seen.has(p.personId)) continue;
    seen.add(p.personId);
    const mine = model.sales.filter((s) => s.personId === p.personId), next = mine.find((s) => s.day >= p.day);
    if (next) out.set(next.id, { ...next, day: p.day < next.day ? p.day : next.day, at: Math.min(p.at, next.at), fromDeposit: true });
    else if (!mine.length) out.set(`deposit:${p.id}`, { id: `deposit:${p.id}`, personId: p.personId, name: p.name, url: p.url, source: p.source, campaign: p.campaign, day: p.day, at: p.at, closer: p.closer, type: p.type, value: null, callId: "", daysToClose: 0, depositOnly: true });
  }
  return [...out.values()].sort((a, b) => a.at - b.at);
}

type Group = Record<string, M>;

function salesNumbers(model: Page, range: Range, o: Opts): Group {
  const mine = <T extends { closer: string | null }>(x: T) => isFor(x, o);
  const calls = model.calls.filter((c) => mine(c) && inRange(c.day, range)), booked = prospects(calls, range);
  const is = (s: Status) => booked.filter((p) => p.status === s);
  const showed = is("showed"), noshow = is("noshow"), cancelled = is("cancelled"), unlogged = is("unlogged"), never = cancelled.filter((p) => p.neverRebooked);
  const closes = closesOf(model, !!o.deposits).filter((s) => mine(s) && inRange(s.day, range));
  // contract value and days to close always go by the day it closed; the deposit toggle only moves closes and the close rates
  const sold = model.sales.filter((s) => mine(s) && inRange(s.day, range)), priced = sold.filter((s) => s.value);
  const due = calls.filter((c) => c.at <= model.now && c.status !== "rescheduled" && c.status !== "upcoming");
  const past = [...showed, ...noshow, ...(o.cancels ? never : [])];
  const days = sold.map((s) => s.daysToClose).sort((a, b) => a - b), mid = days.length >> 1;
  const open = unlogged.length ? `${unlogged.length} of ${booked.length} not logged` : null;
  return {
    booked: count(booked, "people"), showed: count(showed, "people"), noshow: count(noshow, "people"), cancelled: count(cancelled, "people"),
    rescheduled: count(is("rescheduled"), "people"), unlogged: count(unlogged, "people"), upcoming: count(is("upcoming"), "people"), neverRebooked: count(never, "people"),
    showRate: rate(showed.length, past.length, "people", past, { partial: open }),
    closes: count(closes, "sales"),
    closeRate: rate(uniq(closes), showed.length, "sales", closes, { partial: open, over: showed.length > 0 && closes.some((c) => !showed.some((p) => p.personId === c.personId)) }),
    onCalendar: count(due, "calls"), callClose: rate(closes.length, due.length, "calls", due),
    followUpCalls: count(calls.filter((c) => c.followUp), "calls"),
    daysToClose: { kind: "days", value: days.length ? (days.length % 2 ? days[mid]! : (days[mid - 1]! + days[mid]!) / 2) : null, den: days.length, small: days.length > 0 && days.length < SMALL, list: "sales", rows: sold },
    revenue: { ...money(sold, "sales", (s) => s.value ?? 0, { plus: priced.length > 0 && priced.length < sold.length, partial: priced.length < sold.length ? `${sold.length - priced.length} of ${sold.length} have no contract value filed` : null }), ...(sold.length > 0 && !priced.length && { value: null }) },
  };
}

function cashNumbers(model: Page, range: Range, o: Opts): Group {
  const paid = model.payments.filter((p) => isFor(p, o) && inRange(p.day, range)), amount = (p: Payment) => p.amount;
  const dep = paid.filter((p) => p.deposit), event = paid.filter((p) => p.type === "event"), ads = paid.filter((p) => p.type !== "event");
  return {
    cash: money(paid, "payments", amount), deposits: count(dep, "payments"), depositCash: money(dep, "payments", amount),
    pending: money(model.pending.filter((p) => isFor(p, o) && inRange(p.day, range)), "payments", amount),
    adCash: money(ads, "payments", amount), eventCash: money(event, "payments", amount),
  };
}

/** Registrants by the day they registered, and how far those same people got since. Someone counts once, by their first registration in the dates. */
function leadNumbers(model: Page, range: Range, o: Opts): Group {
  const rows: Row[] = [];
  for (const l of model.leads) {
    const inside = l.regs.filter((r) => inRange(r.day, range)), first = inside[0];
    if (!first || !isFor({ source: first.source, campaign: first.campaign }, { source: o.source, campaign: o.campaign })) continue;
    const paid = (model.paysBy.get(l.personId) ?? []).filter((p) => p.day >= first.day), p = model.people[l.personId] ?? UNKNOWN;
    rows.push({
      id: l.id, personId: l.personId, name: p.name, at: first.at, day: first.day, source: first.source, campaign: first.campaign, ad: inside.some((r) => r.ad), booked: l.booked,
      showed: (model.callsBy.get(l.personId) ?? []).some((c) => c.status === "showed" && c.day >= first.day), closed: paid.some((x) => x.amount > 0), cash: sum(paid, (x) => x.amount),
    });
  }
  const b = rows.filter((l) => l.booked), k = rows.filter((l) => l.closed);
  return {
    leads: count(rows, "leads"), leadsBooked: count(b, "leads"), leadsShowed: count(rows.filter((l) => l.showed), "leads"), leadsClosed: count(k, "leads"),
    leadToBooked: rate(b.length, rows.length, "leads", rows), leadToClosed: rate(k.length, rows.length, "leads", rows),
    leadCash: money(rows.filter((l) => l.cash), "leads", (l) => l.cash), adLeads: count(rows.filter((l) => l.ad), "leads"),
  };
}

function spendNumbers(model: Page, range: Range, o: Opts): Group {
  const ads: Array<Spend & { source: string }> = model.spend.filter((s) => inRange(s.day, range)).map((s) => ({ ...s, source: "Meta ads" })).filter((s) => isFor(s, { source: o.source, campaign: o.campaign }));
  return { adSpend: money(ads, "ads", (s) => s.spend), views: { ...count(ads, "ads"), value: sum(ads, (s) => s.views ?? 0) } };
}

function webinarNumbers(model: Page, range: Range, o: Opts): Group {
  const webs: Webinar[] = model.webinars.filter((w) => inRange(w.day, range) && (w.at === null || w.at <= model.now)), days = new Map(webs.map((w) => [w.day, w]));
  const regs: Row[] = [];
  for (const l of model.leads) for (const day of new Set(l.regs.map((r) => r.session))) {
    if (!day || !days.has(day)) continue;
    const r = l.regs.find((x) => x.session === day)!, p = model.people[l.personId] ?? UNKNOWN;
    if (isFor(r, { source: o.source, campaign: o.campaign })) regs.push({ id: `${l.id}:${day}`, personId: l.personId, name: p.name, day, at: r.at, source: r.source, campaign: r.campaign });
  }
  // the sheet has a count for a webinar, never who came, so it's one row that stands for that many people
  const typed = webs.filter((w) => w.by === "sheet").map((w) => ({ id: w.id, personId: null, name: `${w.attended} people, typed on the team's sheet`, url: null, day: w.day, n: w.attended ?? 0, stayed: null, source: "Not tracked", campaign: "No campaign" }));
  const seen = model.attendees.filter((a) => days.get(a.day)?.by === "zoom"), room: Row[] = [...typed, ...seen], zoomed = webs.filter((w) => w.by === "zoom");
  const known = new Set(webs.filter((w) => w.by).map((w) => w.day)), asked = regs.filter((r) => known.has(r.day)), sold = webs.filter((w) => w.sales !== null);
  const miss = (n: number, what: string) => (n < webs.length ? `${webs.length - n} of ${webs.length} webinars ${what}` : null), came = sum(room, (r) => r.n ?? 1);
  const blank = (m: M, on: Webinar[]): M => (on.length ? m : { ...m, value: null });
  return {
    webRegs: count(regs, "room"),
    attended: blank(count(room, "room", { partial: miss(known.size, "have no attendance") }), webs.filter((w) => w.by)),
    attendRate: rate(came, asked.length, "room", room, { partial: miss(known.size, "have no attendance") }),
    stayed: blank(count(seen.filter((a) => a.stayed), "room", { partial: miss(zoomed.length, "weren't seen by Zoom") }), zoomed),
    frontSales: blank({ ...count(sold, "webinars"), value: sum(sold, (w) => w.sales ?? 0), partial: miss(sold.length, "have nothing typed") }, sold),
    frontCash: blank(money(sold, "webinars", (w) => w.cash ?? 0, { partial: miss(sold.length, "have nothing typed") }), sold),
  };
}

/** Numbers made of two kinds of record. Both sides are counted from the later of the two starts, so neither is short. */
function mixedNumbers(model: Page, range: Range, o: Opts): Group {
  const from = (kinds: Kind[]): Range => ({ from: kinds.reduce((d, k) => (model.full[k] && model.full[k]! > d ? model.full[k]! : d), range.from), to: range.to });
  const paid = from(["spend", "payments"]), led = from(["spend", "leads"]), sold = from(["spend", "calls"]);
  const cash = cashNumbers(model, paid, o).adCash!, l = leadNumbers(model, led, o), views = spendNumbers(model, led, o), closes = salesNumbers(model, sold, { ...o, deposits: false, ...(o.deposits && { deposits: true }) }).closes!;
  const spent = spendNumbers(model, paid, o).adSpend!.value!, cost = views.adSpend!.value!, paidFor = spendNumbers(model, sold, o).adSpend!.value!, n = closes.value!;
  // nothing was spent, so there's no cost to give: a cost of $0 would read as free
  const paid0 = (m: M): M => (m.num ? m : { ...m, value: null, small: false, none: "No ad spend here" });
  return {
    roas: over("ratio", cash.value!, spent, "payments", cash.rows, cash.rows.length < SMALL),
    costPerLead: paid0(over("money", cost, l.leads!.value!, "leads", l.leads!.rows, l.leads!.value! < SMALL)),
    costPerClose: paid0(over("money", paidFor, n, "sales", closes.rows, n < SMALL)),
    optIn: rate(l.adLeads!.value!, views.views!.value!, "leads", l.adLeads!.rows),
  };
}

/** People to follow up with right now: their latest attended call ended in "follow up", and they haven't bought or got a call booked. */
export function followUps(model: Page, o: Opts = {}) {
  const sold = new Set(model.sales.map((s) => s.personId)), ahead = new Set(model.ahead), out: Row[] = [];
  for (const [id, cs] of model.callsBy) {
    if (sold.has(id) || ahead.has(id) || model.paysBy.has(id)) continue;
    const met = cs.filter((c) => c.status === "showed").pop();
    if (!met || met.disposition !== "follow_up" || cs.some((c) => c.status === "upcoming") || !isFor(met, o)) continue;
    out.push({ ...met, waiting: Math.round((Date.parse(`${model.today}T12:00:00Z`) - Date.parse(`${met.day}T12:00:00Z`)) / 864e5) });
  }
  return out.sort((a, b) => b.at - a.at);
}

const WORDS: Record<Kind, string> = { calls: "Call results", payments: "Shop Pay and Stripe payments", leads: "Registrations", spend: "Ad spend", webinars: "Webinars" };
const dayWords = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
/** The day a number is complete from: the latest start among the records it's made of. */
export const completeFrom = (model: Page, key: string): string | null => DEF[key]!.since.map((k) => model.full[k]).filter((d): d is string => !!d).sort().pop() ?? null;
/** A period is only worth comparing with when everything the number is made of was tracked for all of it. */
export const fair = (model: Page, key: string, before: Range | null) => { const f = completeFrom(model, key); return !!before && (!f || before.from >= f); };

const GROUPS: Array<[string[], (m: Page, r: Range, o: Opts) => Group]> = [
  [["booked", "showed", "noshow", "cancelled", "rescheduled", "unlogged", "upcoming", "neverRebooked", "showRate", "closes", "closeRate", "onCalendar", "callClose", "followUpCalls", "daysToClose", "revenue"], salesNumbers],
  [["cash", "deposits", "depositCash", "pending", "adCash", "eventCash"], cashNumbers],
  [["leads", "leadsBooked", "leadsShowed", "leadsClosed", "leadToBooked", "leadToClosed", "leadCash", "adLeads"], leadNumbers],
  [["adSpend", "views"], spendNumbers],
  [["webRegs", "attended", "attendRate", "stayed", "frontSales", "frontCash"], webinarNumbers],
  [["roas", "costPerLead", "costPerClose", "optIn"], mixedNumbers],
];
const MIXED = new Set(GROUPS[5]![0]);
/** What a number can't be split by: a registrant has no closer until they book, and the webinar room doesn't say how people got there. */
const NO_CALL = new Set([...GROUPS[2]![0], ...GROUPS[3]![0], ...GROUPS[4]![0], ...GROUPS[5]![0]]), NO_SOURCE = new Set(["attended", "attendRate", "stayed", "frontSales", "frontCash"]);
export const cantSplit = (key: string, by: Filter) => (by === "closer" || by === "type" ? NO_CALL.has(key) : NO_SOURCE.has(key));
const BY: Record<Filter, string> = { closer: "by closer", type: "by call type", source: "by source", campaign: "by campaign" };

function finish(model: Page, key: string, range: Range, o: Opts, m: M): M {
  const no = FILTERS.find((f) => listOf(o[f]).length && cantSplit(key, f));
  if (no) return { ...m, value: null, rows: [], num: 0, den: 0, small: false, partial: null, plus: false, over: false, none: `Can't be split ${BY[no]}` };
  const late = DEF[key]!.since.find((k) => model.from[k] && range.to < model.from[k]!);
  if (late) return { ...m, value: null, rows: [], num: 0, den: 0, small: false, partial: null, plus: false, over: false, none: `${late === "payments" ? "Payments" : WORDS[late]} start ${dayWords(model.from[late]!)}` };
  const short = [...DEF[key]!.since].filter((k) => model.full[k] && range.from < model.full[k]!).sort((a, b) => (model.full[a]! < model.full[b]! ? 1 : -1))[0];
  if (!short || short === "spend" || (short === "leads" && !MIXED.has(key))) return m;
  const say = MIXED.has(key) ? `Counted from ${dayWords(model.full[short]!)}, when ${WORDS[short].toLowerCase().replace("shop pay and stripe", "Shop Pay and Stripe")} start` : `${WORDS[short]} start ${dayWords(model.full[short]!)}`;
  return { ...m, partial: [m.partial, say].filter(Boolean).join(". ") };
}

/** Every number for one range and one set of filters. Each group is worked out the first time one of its numbers is asked for. */
export function numbers(model: Page, range: Range, o: Opts = {}): Record<string, M> {
  const out: Record<string, M> = {};
  const define = (key: string, get: () => M) => { let v: M | undefined; Object.defineProperty(out, key, { enumerable: true, get: () => (v ??= get()) }); };
  for (const [keys, work] of GROUPS) {
    let g: Group | undefined;
    for (const key of keys) define(key, () => finish(model, key, range, o, (g ??= work(model, range, o))[key]!));
  }
  // always as of today, whatever dates are picked
  define("followUps", () => count(followUps(model, o), "waiting", { today: true }));
  define("ahead", () => count(model.calls.filter((c) => c.status === "upcoming" && isFor(c, o)), "calls", { today: true }));
  return out;
}
export const KEYS = [...GROUPS.flatMap(([k]) => k), "followUps", "ahead"];
if (KEYS.length !== DEFS.length) throw new Error("a number is counted but not defined, or defined but not counted");

/** One row per closer, an unassigned row when there's anything in it, and the true total. People who left go last. */
export function byCloser(model: Page, range: Range, o: Opts = {}) {
  const row = (key: string, name: string, left: boolean) => ({ key, name, left, m: numbers(model, range, { ...o, closer: key }) });
  type R = ReturnType<typeof row>;
  const v = (r: R, k: string) => r.m[k]!.value ?? 0, busy = (r: R) => v(r, "booked") || v(r, "closes") || r.m.cash!.rows.length || v(r, "followUpCalls");
  const best = (a: R, b: R) => v(b, "cash") - v(a, "cash") || v(b, "closes") - v(a, "closes") || v(b, "showed") - v(a, "showed");
  const named = model.closers.filter((c) => has(c.key, o.closer)).map((c) => row(c.key, c.name, c.left)).filter(busy);
  const none = has(null, o.closer) ? [row("none", "No closer", false)].filter(busy) : [], total = numbers(model, range, o);
  return { rows: [...named.filter((r) => !r.left).sort(best), ...none, ...named.filter((r) => r.left).sort(best)], total, overlap: sum([...named, ...none], (r) => v(r, "booked")) - (total.booked!.value ?? 0) };
}

/** Where registrants came from: one row per source and campaign, with that campaign's spend. */
export function byCampaign(model: Page, range: Range, o: Opts = {}) {
  const now = numbers(model, range, o), keys = new Set([...now.leads!.rows, ...now.adSpend!.rows].map((r) => `${r.source}|${r.campaign}`));
  return [...keys].map((id) => { const [source, ...c] = id.split("|"), campaign = c.join("|"); return { id, source: source!, campaign, m: numbers(model, range, { ...o, source: source!, campaign }) }; })
    .sort((a, b) => (b.m.adSpend!.value ?? 0) - (a.m.adSpend!.value ?? 0) || b.m.leads!.value! - a.m.leads!.value!);
}

/** One row per webinar held in the dates, newest first. */
export function byWebinar(model: Page, range: Range) {
  return model.webinars.filter((w) => inRange(w.day, range) && (w.at === null || w.at <= model.now)).map((w) => ({ ...w, m: numbers(model, { from: w.day, to: w.day }, {}) })).reverse();
}

const size = (m: M) => (m.kind === "pct" || m.kind === "days" ? m.den ?? 0 : m.kind === "count" ? m.value ?? 0 : m.rows.length);
/** { text, good } for "Up 10%, was 60%". better: 'up', 'down', or 'flat' when more isn't better or worse. */
export function compare(now: M, was: M | null, better: "up" | "down" | "flat", show: (m: M) => string): { text: string; good: boolean | null } {
  if (!was) return { text: "Nothing to compare yet", good: null };
  if (now.value === null || was.value === null) return { text: was.value === null ? "No data before to compare" : `Was ${show(was)}`, good: null };
  if (was.value <= 0) return { text: `Was ${show(was)}`, good: null };
  const p = Math.round(((now.value - was.value) / was.value) * 100);
  // the note follows the records behind each side: the denominator of a rate, or the rows of a count or total
  const small = size(now) < SMALL || size(was) < SMALL ? " Statistically insignificant." : "";
  if (p === 0) return { text: `No change, was ${show(was)}.${small}`, good: null };
  return { text: `${p > 0 ? "Up" : "Down"} ${Math.abs(p).toLocaleString("en-US")}%, was ${show(was)}.${small}`, good: small || better === "flat" ? null : p > 0 === (better === "up") };
}
