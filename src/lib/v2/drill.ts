/**
 * Going deeper into a number. A path is a list of steps: a number, then what narrows it (a closer, a call type, a source, a campaign,
 * a week or a day), then one person. Every level is counted by the same code as the page, so no level can disagree with another.
 */
import { buckets, isDay } from "./dates.mjs";
import { DEF } from "./definitions.ts";
import { cantSplit, FILTERS, numbers, type Filter, type M, type Opts, type Page, type Range, type Row } from "./metrics.ts";

export type Step = [string, string];
export type At = { metric: string; range: Range; opts: Opts; timed: boolean; person: string | null };

/** The numbers another number is made of. "sum" ones add up to it. */
export const PARTS: Record<string, { keys: string[]; title: string; sum?: boolean }> = {
  showRate: { keys: ["showed", "noshow", "neverRebooked"], title: "Worked out from" },
  closeRate: { keys: ["closes", "showed"], title: "Worked out from" },
  callClose: { keys: ["closes", "onCalendar"], title: "Worked out from" },
  roas: { keys: ["adCash", "adSpend"], title: "Worked out from" },
  costPerLead: { keys: ["adSpend", "leads"], title: "Worked out from" },
  costPerClose: { keys: ["adSpend", "closes"], title: "Worked out from" },
  optIn: { keys: ["adLeads", "views"], title: "Worked out from" },
  attendRate: { keys: ["attended", "webRegs"], title: "Worked out from" },
  leadToBooked: { keys: ["leadsBooked", "leads"], title: "Worked out from" },
  leadToClosed: { keys: ["leadsClosed", "leads"], title: "Worked out from" },
  cash: { keys: ["adCash", "eventCash"], title: "How it splits", sum: true },
  booked: { keys: ["showed", "noshow", "cancelled", "rescheduled", "unlogged", "upcoming"], title: "How it splits", sum: true },
  leads: { keys: ["leadsBooked", "leadsShowed", "leadsClosed"], title: "How far they got" },
};
export const partsOf = (metric: string, now: Record<string, M>, cancels = false): string[] => (PARTS[metric]?.keys ?? []).filter((k) => (k === "neverRebooked" ? cancels : PARTS[metric]!.sum ? !!now[k]!.value : true));

export const write = (steps: Step[]) => steps.map(([k, v]) => `${k}:${encodeURIComponent(v).replace(/~/g, "%7E")}`).join("~");

/** Every value a filter can take, in the order it's listed. */
export function valuesOf(model: Page, dim: Filter): string[] {
  if (dim === "closer") return [...model.closers.map((c) => c.key), "none"];
  if (dim === "type") return ["welcome", "event"];
  const seen = new Set<string>([...model.calls, ...model.payments].map((r) => r[dim]));
  for (const l of model.leads) for (const r of l.regs) seen.add(r[dim]);
  for (const s of model.spend) seen.add(dim === "source" ? "Meta ads" : s.campaign);
  return [...seen].sort();
}

const listOf = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const isFilter = (k: string): k is Filter => (FILTERS as readonly string[]).includes(k);

/**
 * Reads a path from the link. Gives back null when any step isn't real, so a bad link opens the page and not an empty panel.
 * levels[i] is the state after step i.
 */
export function read(path: string, model: Page, range: Range, opts: Opts): { steps: Step[]; levels: At[]; now: At } | null {
  if (!path) return null;
  let steps: Step[];
  try { steps = path.split("~").map((s): Step => { const i = s.indexOf(":"); return [s.slice(0, i), decodeURIComponent(s.slice(i + 1))]; }); } catch { return null; }
  if (steps[0]![0] !== "m") return null;
  let at: At = { metric: "", range, opts, timed: false, person: null };
  const levels: At[] = [], base = numbers(model, range, opts);
  for (const [k, v] of steps) {
    if (at.person) return null;
    if (k === "m") { if (!Object.hasOwn(DEF, v)) return null; at = { ...at, metric: v }; }
    else if (isFilter(k)) {
      const had = listOf(at.opts[k]);
      if (cantSplit(at.metric, k) || !valuesOf(model, k).includes(v) || (had.length && !had.includes(v))) return null;
      at = { ...at, opts: { ...at.opts, [k]: v } };
    } else if (k === "t") {
      const [from, to, more] = v.split("_");
      if (more !== undefined || !from || !to || !isDay(from) || !isDay(to) || from > to || from < at.range.from || to > at.range.to || base[at.metric]!.today) return null;
      at = { ...at, range: { from, to }, timed: true };
    } else if (k === "p") {
      if (!personOf(model, v)) return null;
      at = { ...at, person: v };
    } else return null;
    levels.push(at);
  }
  return { steps, levels, now: at };
}

export type Split = { dim: string; rows: Array<{ step: Step; range?: Range; m: M }>; extra: number };
/** What a number can still be split by. */
export function splitsOf(model: Page, at: At, today: string): Split[] {
  const of = (range: Range, opts: Opts) => numbers(model, range, opts)[at.metric]!, m = of(at.range, at.opts);
  const dims = FILTERS.filter((k) => !cantSplit(at.metric, k) && listOf(at.opts[k]).length !== 1);
  const out: Array<{ dim: string; rows: Split["rows"] }> = dims.map((dim) => ({
    dim, rows: valuesOf(model, dim).filter((v) => { const w = listOf(at.opts[dim]); return !w.length || w.includes(v); }).map((v) => ({ step: [dim, v] as Step, m: of(at.range, { ...at.opts, [dim]: v }) })),
  }));
  if (!m.today && at.range.from !== at.range.to) {
    const b = buckets(at.range, today, undefined) as { unit: string; list: Range[] };
    out.push({ dim: b.unit, rows: b.list.map((r) => ({ step: ["t", `${r.from}_${r.to}`] as Step, range: { from: r.from, to: r.to }, m: of(r, at.opts) })) });
  }
  return out.map((s) => ({ ...s, rows: order(s.rows.filter((r) => r.m.rows.length || r.m.den), s.dim) })).filter((s) => s.rows.length > 1)
    .map((s) => ({ ...s, extra: m.kind === "count" ? s.rows.reduce((t, r) => t + (r.m.value ?? 0), 0) - (m.value ?? 0) : 0 }));
}
/** Days stay in order. Everything else is biggest first, with rates on fewer than 5 below the rest. */
const order = (rows: Split["rows"], dim: string) => (["day", "week", "month"].includes(dim) ? rows : [...rows].sort((a, b) => Number(!!a.m.small) - Number(!!b.m.small) || (b.m.value ?? -1) - (a.m.value ?? -1)));

/** Everything known about one person, oldest first. */
export function personOf(model: Page, id: string) {
  const p = model.people[id];
  if (!p) return null;
  const mine = <T extends { personId: string | null }>(rows: T[]) => rows.filter((r) => r.personId === id);
  const lead = mine(model.leads)[0], calls = model.callsBy.get(id) ?? [], payments = model.paysBy.get(id) ?? [], sales = mine(model.sales);
  const any = calls[0] ?? payments[0] ?? mine(model.flags)[0];
  const events: Row[] = [
    ...(lead?.regs ?? []).map((r, i) => ({ kind: "lead", id: `${lead!.id}:${i}`, ...r })), ...calls.map((c) => ({ kind: "call", ...c })), ...payments.map((x) => ({ kind: "payment", ...x })),
    ...mine(model.pending).map((x) => ({ kind: "pending", ...x })), ...mine(model.attendees).map((a) => ({ kind: "webinar", ...a, at: model.webinars.find((w) => w.day === a.day)?.at ?? Date.parse(`${a.day}T19:00:00Z`) })),
  ].sort((a, b) => a.at - b.at);
  return { id, name: p.name, url: any?.url ?? null, contactId: p.contactId, source: p.source, campaign: p.campaign, sales, paid: payments.reduce((t, x) => t + x.amount, 0), events, flags: mine(model.flags) };
}

/** Which of a person's records are behind the number they were opened from. */
export function countedIn(metric: string, m: M, id: string, person: NonNullable<ReturnType<typeof personOf>>): Set<string> {
  const ids = new Set<string>();
  for (const r of m.rows.filter((x) => x.personId === id)) {
    if (m.list === "leads") {
      const reg = person.events.find((e) => e.kind === "lead" && e.at === r.at);
      if (metric === "leadCash" || metric === "leadToClosed" || metric === "leadsClosed") for (const e of person.events) if (e.kind === "payment" && e.day >= r.day) ids.add(e.id);
      if (metric === "leadsShowed") for (const e of person.events) if (e.kind === "call" && e.status === "showed" && e.day >= r.day) ids.add(e.id);
      if (reg && metric !== "leadCash") ids.add(reg.id);
    } else if (metric === "webRegs") { const reg = person.events.find((e) => e.kind === "lead" && e.at === r.at); if (reg) ids.add(reg.id); }
    else if (String(r.id).startsWith("sale:")) ids.add(r.callId);
    else if (String(r.id).startsWith("deposit:")) ids.add(String(r.id).slice(8));
    else ids.add(r.id);
  }
  return ids;
}
