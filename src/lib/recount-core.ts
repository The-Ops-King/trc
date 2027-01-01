// The nightly accuracy check, counting part (recount.ts reads the rows and keeps the result). The dashboard's main numbers are worked out
// again here from the stored source rows, with code that shares nothing with the page's own SQL and grouping, and compared. A number that
// disagrees is named with the records behind it: the check never changes a number to make it match. Pure, so the tests run it.
import { nameKey } from "./webinar-match-core.ts";
import { isTestOrTeam } from "./people.ts";
import { isBot } from "./call-attendance.ts";

/**
 * off: two counts disagree, or a record is missing somewhere it should be. cant: a source was not read, so nothing was compared (never
 * shown as a match). `fixed`: rows this run's full read of the source corrected. `notes`: true, but worth a person knowing.
 */
export type Check = { key: string; label: string; status: "match" | "off" | "cant"; detail: string; items: string[]; fixed: string[]; notes: string[] };

export const check = (key: string, label: string, detail: string, o: { items?: string[]; fixed?: string[]; notes?: string[] } = {}): Check =>
  ({ key, label, status: o.items?.length ? "off" : "match", detail, items: o.items ?? [], fixed: o.fixed ?? [], notes: o.notes ?? [] });
export const cant = (key: string, label: string, why: string): Check => ({ key, label, status: "cant", detail: why, items: [], fixed: [], notes: [] });

const LA = "America/Los_Angeles";
export const laDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: LA, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const when = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: LA, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(d).replace(":00", "");
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const cents = (n: number) => Math.round(n * 100);
const low = (s: string | null | undefined) => (s ?? "").trim().toLowerCase() || null;

// ── What a full read of a source changed ──

export type Stamp = { mark: string; at: number | null; name: string };
/**
 * Stored rows before and after a source was read whole. `added` counts only rows older than `settledBefore` (a newer one had simply not
 * been read yet), and `changed` only rows older than `rereadFrom` (the hourly sync reads newer ones again anyway).
 */
export function drift(before: ReadonlyMap<string, Stamp>, after: ReadonlyMap<string, Stamp>, settledBefore: number, rereadFrom: number) {
  const added: string[] = [], gone: string[] = [], changed: string[] = [];
  for (const [id, a] of after) {
    const b = before.get(id);
    if (!b) { if ((a.at ?? 0) < settledBefore) added.push(a.name); }
    else if (b.mark !== a.mark && (a.at ?? 0) < rereadFrom) changed.push(`${a.name}: ${b.mark} is now ${a.mark}`);
  }
  for (const [id, b] of before) if (!after.has(id)) gone.push(b.name);
  return { added, gone, changed };
}
const list = (xs: string[]) => (xs.length > 25 ? [...xs.slice(0, 25), `and ${xs.length - 25} more`] : xs).join("; ");
export const driftLines = (what: string, d: ReturnType<typeof drift>) => [
  ...(d.added.length ? [`${d.added.length} ${what} had been missed: ${list(d.added)}`] : []),
  ...(d.gone.length ? [`${d.gone.length} ${what} no longer in the source: ${list(d.gone)}`] : []),
  ...(d.changed.length ? [`${d.changed.length} older ${what} had changed: ${list(d.changed)}`] : []),
];

/**
 * Rows the source no longer returns may be removed, unless so many are missing that the read itself is the likelier fault: more than 10
 * and more than a tenth of what is stored.
 */
export const mayRemove = (gone: number, stored: number) => gone <= Math.max(10, stored * 0.1);

// ── Registrants ──

type Contact = { contact_id: string | null; name: string | null; email: string | null; phone: string | null };
export type Reg = Contact & { id: string; created_at: Date; session_at: Date | null };

const plain = (n: string | null) => (n ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z\s]/g, " ").split(/\s+/).filter(Boolean).join(" ") || null;
const ten = (p: string | null) => { const d = (p ?? "").replace(/\D/g, ""); return d.length >= 10 ? d.slice(-10) : null; };

/**
 * A number per person for every registration. Two records are one person when they are the same GHL contact, share a name and an email, or
 * share a name and a phone; a record with no name goes with its email. Bookings are included because one can tie two registrations together.
 * Worked out by walking from record to record, where the page (people.ts) merges sets.
 */
export function peopleOf(regs: Reg[], bookings: Contact[]): Map<string, number> {
  const recs: Array<Contact & { id?: string }> = [...regs, ...bookings];
  const nameless = new Set(recs.filter((r) => !plain(r.name)).map((r) => low(r.email)));
  const tags = recs.map((r) => {
    const n = plain(r.name), e = low(r.email), p = ten(r.phone);
    return [r.contact_id && `c ${r.contact_id}`, n && e && `n ${n} ${e}`, n && p && `p ${n} ${p}`, e && nameless.has(e) && `e ${e}`].filter((x): x is string => !!x);
  });
  const holders = new Map<string, number[]>();
  tags.forEach((ts, i) => ts.forEach((t) => (holders.get(t) ?? holders.set(t, []).get(t)!).push(i)));
  const person = new Array<number>(recs.length).fill(-1);
  for (let i = 0, n = 0; i < recs.length; i++) {
    if (person[i] !== -1) continue;
    const queue = [i];
    person[i] = n;
    while (queue.length) for (const t of tags[queue.pop()!]!) { for (const j of holders.get(t) ?? []) if (person[j] === -1) { person[j] = n; queue.push(j); } holders.delete(t); }
    n++;
  }
  return new Map(regs.map((r, i) => [r.id, person[i]!]));
}

export function registrantsCheck(o: {
  regs: Reg[]; bookings: Contact[]; from: Date; to: Date; fixed: string[]; gone?: string[];
  page: { period: number; sessions: Array<{ session_at: Date; registrants: number }> };
}): Check {
  const who = peopleOf(o.regs, o.bookings);
  const real = o.regs.filter((r) => plain(r.name) && (low(r.email) || ten(r.phone)));
  const period = new Set(real.filter((r) => r.created_at >= o.from && r.created_at < o.to).map((r) => who.get(r.id)!));
  const items: string[] = [];
  if (period.size !== o.page.period) items.push(`Registered in these dates: the page says ${o.page.period}, the recount says ${period.size}`);
  for (const s of o.page.sessions) {
    const n = new Set(real.filter((r) => r.session_at && +r.session_at === +s.session_at).map((r) => who.get(r.id)!)).size;
    if (n !== s.registrants) items.push(`${when(s.session_at)} webinar: the page says ${s.registrants} registered, the recount says ${n}`);
  }
  const dateless = real.filter((r) => r.created_at >= o.from && r.created_at < o.to && !r.session_at);
  const elsewhere = new Set(real.filter((r) => r.session_at).map((r) => who.get(r.id)!));
  const lost = new Set(dateless.map((r) => who.get(r.id)!).filter((p) => !elsewhere.has(p))).size;
  return check("registrants", "Registrants against the GHL form", `${period.size} people from ${real.filter((r) => r.created_at >= o.from && r.created_at < o.to).length} form entries, and ${o.page.sessions.length} webinars one by one.`,
    { items, fixed: o.fixed, notes: [
      ...(lost ? [`${lost} of them sent the form without picking a webinar date, so they are in no webinar's count`] : []),
      ...(o.gone?.length ? [`${o.gone.length} registered and are counted, but their form entry has since been deleted in GHL: ${list(o.gone)}`] : []),
    ] });
}

// ── Webinar attendance ──

export type ZoomEvent = { uuid: string; zoom_type: string; topic: string | null; key: string; email: string | null; name: string | null; event: string; at: Date };
/** An attendance rate this far above the others is a sign that another event was counted as the webinar (Dec 15, 2026: 95.7%). */
const UNUSUAL = { times: 2, registrants: 20, certain: 0.75 };   // over `certain` it is reported as wrong, under it only mentioned

export function attendanceCheck(o: {
  sessions: Array<{ session_at: Date; registrants: number; attendees: number | null; attendance_source: string | null }>;
  events: ZoomEvent[]; sessionOf: ReadonlyMap<string, number>;   // Zoom meeting → the webinar it is counted as (ms)
  contactOf: ReadonlyMap<string, string>;                        // `${uuid}|${key}` → the GHL contact they were matched to
  team: ReadonlySet<string>; teamNames: ReadonlySet<string>; webinarRooms: ReadonlySet<string>; now: Date;
}): Check {
  const staff = (e: ZoomEvent) => isTestOrTeam(e.email, e.name, o.team) || isBot(e.name) || isBot(e.email) || (!!e.name && o.teamNames.has(nameKey(e.name)?.key ?? ""));
  // who was in each meeting, and whether any of their joins was not a team member's or a bot's
  const inRoom = new Map<string, Map<string, boolean>>();
  for (const e of o.events) {
    const m = inRoom.get(e.uuid) ?? inRoom.set(e.uuid, new Map()).get(e.uuid)!;
    m.set(e.key, (m.get(e.key) ?? false) || !staff(e));
  }
  const items: string[] = [], notes: string[] = [];
  const held = o.sessions.filter((s) => +s.session_at < +o.now - 3 * 3600_000);
  const rated = held.filter((s) => s.attendees !== null && s.registrants >= UNUSUAL.registrants).map((s) => s.attendees! / s.registrants).sort((a, b) => a - b);
  const typical = rated[Math.floor((rated.length - 1) / 2)] ?? null;
  let zoomed = 0;
  for (const s of held) {
    const name = `${when(s.session_at)} webinar`;
    if (s.attendance_source === "zoom") {
      zoomed++;
      const people = new Set<string>();
      for (const [uuid, at] of o.sessionOf) if (at === +s.session_at) for (const [k, real] of inRoom.get(uuid) ?? []) if (real) people.add(o.contactOf.get(`${uuid}|${k}`) ?? `zoom ${k}`);
      if (people.size !== s.attendees) items.push(`${name}: the page says ${s.attendees} attended, Zoom's joins say ${people.size}`);
    } else if (s.attendees === null && s.registrants >= 5) notes.push(`${name}: ${s.registrants} registered and there is no attendance, so it is left out of the rate. Moved or cancelled, or Zoom didn't report it`);
    if (typical !== null && s.attendees !== null && s.registrants >= UNUSUAL.registrants && s.attendees / s.registrants > UNUSUAL.times * typical) {
      (s.attendees / s.registrants >= UNUSUAL.certain ? items : notes).push(`${name}: ${Math.round((100 * s.attendees) / s.registrants)}% attended, when ${Math.round(100 * typical)}% is typical. Check that this meeting was the webinar`);
    }
  }
  const first = Math.min(...held.map((s) => +s.session_at));
  for (const [uuid, m] of inRoom) {
    const n = [...m.values()].filter(Boolean).length, e = o.events.find((x) => x.uuid === uuid)!;
    if (n >= 10 && !o.sessionOf.has(uuid) && o.webinarRooms.has(uuid) && +e.at >= first) notes.push(`"${e.topic ?? "Zoom meeting"}" on ${when(e.at)} had ${n} people and is counted as no webinar`);
  }
  return check("attendance", "Webinar attendance against Zoom's joins", `${zoomed} webinars${typical === null ? "" : `, ${Math.round(100 * typical)}% is typical`}.`, { items, notes });
}

// ── Ad spend ──

/** `meta`: spend per day read from Meta at campaign level just now, by the same campaign rule. `stored`: what the page adds up. Up to yesterday. */
export function spendCheck(o: { meta: ReadonlyMap<string, number>; stored: ReadonlyMap<string, number>; from: string; to: string; today: string; pageTotal: number; fixed: string[] }): Check {
  const items: string[] = [];
  const days = [...new Set([...o.meta.keys(), ...o.stored.keys()])].filter((d) => d >= o.from && d < o.today).sort();
  for (const d of days) {
    const m = o.meta.get(d) ?? 0, s = o.stored.get(d) ?? 0;
    // Meta rounds each ad's spend to the cent, so many ads can differ from their campaign by a few cents
    if (Math.abs(cents(m) - cents(s)) > 10) items.push(`${d}: the page has ${usd(s)}, Meta says ${usd(m)}`);
  }
  const all = [...o.stored].filter(([d]) => d >= o.from && d <= o.to).reduce((a, [, v]) => a + v, 0);
  if (Math.abs(cents(all) - cents(o.pageTotal)) > 1) items.push(`The days add up to ${usd(all)}, the page says ${usd(o.pageTotal)}`);
  return check("spend", "Ad spend against Meta's campaign totals", `${days.length} finished days, ${usd(days.reduce((a, d) => a + (o.stored.get(d) ?? 0), 0))}.`, { items, fixed: o.fixed });
}

// ── High-ticket cash ──

export type Whop = { id: string; status: string; email: string | null; product_title: string | null; paid_at: Date | null; created_at: Date; net: number; excluded: boolean; substatus?: string | null; method?: string | null };
export type GhlPayment = { id: string; transaction_id: string | null; processor: string | null; type: string | null; status: string | null; amount: number | null; occurred_at: Date | null; contact_id: string | null; excluded: boolean };
export type Close = { contact_id: string | null; name: string | null; slot_at: Date | null; disposition: string | null };
const HIGH_TICKET = 1000;
const LENDERS = new Set(["sezzle", "klarna", "afterpay_clearpay", "splitit", "claritypay", "affirm"]);
const back = (p: GhlPayment) => /refund|chargeback/.test(p.type ?? "") || (p.amount ?? 0) < 0;

export function cashCheck(o: {
  whop: Whop[]; ghl: GhlPayment[]; closes: Close[]; from: Date; to: Date; now: Date; fixed: string[];
  page: { total: number; payments: Array<{ id: string; net_usd: number; paid_at: Date }> };
  paidContacts: ReadonlySet<string>;   // contacts with any high-ticket payment on the page, whatever its date
}): Check {
  const items: string[] = [], notes: string[] = [];
  const inDates = (d: Date | null) => !!d && d >= o.from && d < o.to;
  const page = new Map(o.page.payments.map((p) => [p.id, p]));
  const sum = o.page.payments.reduce((a, p) => a + p.net_usd, 0);
  if (cents(sum) !== cents(o.page.total)) items.push(`The payments listed add up to ${usd(sum)}, the card says ${usd(o.page.total)}`);

  // every payment on the page, against the processor's own record
  const whop = new Map(o.whop.map((w) => [w.id, w])), ghl = new Map(o.ghl.map((g) => [g.id, g]));
  // a financed sale counts on the day it was accepted (its GHL Payment record), while it is still clearing too (Tyler 12/31)
  const recorded = new Map<string, Date>();
  for (const g of o.ghl) {
    if (g.processor !== "whop" || g.status !== "succeeded" || g.excluded || back(g) || !(g.amount ?? 0) || !g.transaction_id || !g.occurred_at) continue;
    const had = recorded.get(g.transaction_id);
    if (!had || +g.occurred_at < +had) recorded.set(g.transaction_id, g.occurred_at);
  }
  const financed = (w: Whop) => LENDERS.has(w.method ?? "") && recorded.has(w.id);
  const good = (w: Whop) => w.status === "paid" || (financed(w) && (w.status === "pending" || w.substatus === "pending"));
  // never before the checkout began, never after Whop says it was paid
  const day = (w: Whop) => (financed(w) ? new Date(Math.min(Math.max(+recorded.get(w.id)!, +w.created_at), w.paid_at ? +w.paid_at : Infinity)) : w.paid_at);
  for (const p of o.page.payments) {
    const w = whop.get(p.id), g = p.id.startsWith("ghl_payment:") ? ghl.get(p.id.slice(12)) : undefined;
    if (!w && !g) { items.push(`${usd(p.net_usd)} on ${laDate(p.paid_at)} is on the page, but no processor has it (${p.id})`); continue; }
    if (w && (!good(w) || cents(w.net) !== cents(p.net_usd))) items.push(`${w.email ?? p.id}: the page has ${usd(p.net_usd)}, Whop has ${usd(w.net)} (${w.status})`);
    const said = w && financed(w) ? recorded.get(w.id) : null;
    if (w && said && laDate(said) !== laDate(p.paid_at)) items.push(`${w.email ?? p.id}: the page counts ${usd(p.net_usd)} on ${laDate(p.paid_at)}, GHL's Payment record says ${laDate(said)}`);
    if (g && (g.status !== "succeeded" || cents(g.amount ?? 0) < cents(p.net_usd))) items.push(`${p.id}: the page has ${usd(p.net_usd)}, GHL has ${usd(g.amount ?? 0)} (${g.status})`);
  }
  // every large payment that landed, on the page
  for (const w of o.whop) {
    if (good(w) && !w.excluded && w.net >= HIGH_TICKET && inDates(day(w)) && !page.has(w.id)) items.push(`${w.email ?? w.id} paid ${usd(w.net)} on Whop on ${laDate(day(w)!)} and isn't on the page`);
  }
  const landed = o.ghl.filter((g) => g.status === "succeeded" && !g.excluded && !back(g) && (g.amount ?? 0) > 0 && g.occurred_at);
  const refunds = o.ghl.filter((g) => back(g) && !g.excluded && g.status !== "failed" && g.status !== "pending");
  for (const g of landed) {
    if ((g.amount ?? 0) < HIGH_TICKET || !inDates(g.occurred_at)) continue;
    const say = `${usd(g.amount!)} on ${laDate(g.occurred_at!)} (${g.processor ?? "no processor"}, GHL Payment ${g.id})`;
    if (g.processor === "whop") {
      const w = g.transaction_id ? whop.get(g.transaction_id) : undefined;
      if (!w) items.push(`${say} says Whop, but Whop doesn't have it`);
      else if (w.status === "paid" && w.net !== g.amount && !refunds.some((r) => r.contact_id === g.contact_id)) items.push(`${w.email ?? g.id}: Whop took ${usd(w.net)}, GHL's Payment record says ${usd(g.amount!)}`);
    } else if (o.whop.some((w) => page.has(w.id) && cents(w.net) === cents(g.amount!) && day(w) && Math.abs(+day(w)! - +g.occurred_at!) < 3 * 86_400_000)) {
      continue;   // the same money relayed into GHL under another processor's name: Whop's own record of it is on the page
    } else if (!page.has(`ghl_payment:${g.id}`) && !refunds.some((r) => r.contact_id === g.contact_id && r.processor === g.processor)) items.push(`${say} isn't on the page`);
  }
  // money that landed on Whop and never reached GHL has no closer and no Slack post
  const known = new Set(o.ghl.map((g) => g.transaction_id));
  for (const w of o.whop) if (page.has(w.id) && !known.has(w.id) && +w.created_at < +o.now - 2 * 3600_000) items.push(`${w.email ?? w.id}: ${usd(w.net)} on Whop on ${laDate(w.paid_at ?? w.created_at)} has no Payment record in GHL`);
  // a sale a closer closed with no money anywhere: how the four Stripe sales were missed in December
  for (const c of o.closes) {
    if (c.disposition !== "closed_won" || !inDates(c.slot_at) || (c.contact_id && o.paidContacts.has(c.contact_id))) continue;
    (+c.slot_at! < +o.now - 3 * 86_400_000 ? items : notes).push(`${c.name ?? c.contact_id ?? "Someone"} was closed on ${laDate(c.slot_at!)} and no payment from them is on the page`);
  }
  return check("cash", "High-ticket cash against Whop, Shop Pay and Stripe", `${o.page.payments.length} payments, ${usd(o.page.total)}.`, { items: [...new Set(items)], fixed: o.fixed, notes });
}

// ── Stripe ──

export type StripeCharge = {
  id: string; amount: number; amount_refunded?: number; currency?: string; status?: string; captured?: boolean; livemode?: boolean; created: number; invoice?: string | null; description?: string | null;
  billing_details?: { email?: string | null; name?: string | null } | null; payment_method_details?: { card?: { brand?: string | null; last4?: string | null } | null } | null;
};

/**
 * Stripe's own charges against GHL's Payment records, the only place the page reads Stripe sales from. The engine writes that record once it
 * knows who paid, so a charge with no name or email on it stayed off the page while every check still matched (two of $2,000 on Dec 31, 2026).
 * One-time charges of $1,000 or more only, as the engine counts them (Tyler 12/19): a renewal is an older plan, and is only mentioned.
 */
export function stripeCheck(o: { charges: StripeCharge[]; ghl: Array<Pick<GhlPayment, "transaction_id" | "status">>; from: Date; to: Date; now: Date }): Check {
  const recorded = new Set(o.ghl.filter((g) => g.status === "succeeded").map((g) => g.transaction_id));
  const items: string[] = [], notes: string[] = [];
  let sales = 0, total = 0;
  for (const c of [...o.charges].sort((a, b) => a.created - b.created)) {
    const at = new Date(c.created * 1000), net = (c.amount - (c.amount_refunded ?? 0)) / 100;
    if (c.status !== "succeeded" || c.livemode === false || c.captured === false || net < HIGH_TICKET || at < o.from || at >= o.to) continue;
    const card = c.payment_method_details?.card;
    const say = [c.billing_details?.name || c.billing_details?.email || "no name on it", c.description, card?.last4 && `${card.brand ?? "card"} ${card.last4}`].filter(Boolean).join(", ");
    if (c.currency && c.currency.toLowerCase() !== "usd") { notes.push(`A charge in ${c.currency.toUpperCase()} on Stripe on ${when(at)} (${say}, ${c.id}) isn't compared`); continue; }
    const line = `${usd(net)} on Stripe on ${when(at)} (${say}, ${c.id})`;
    if (c.invoice) { if (!recorded.has(c.id)) notes.push(`${line} was billed by an invoice or a subscription, so it isn't counted as a sale`); continue; }
    sales++; total += net;
    // the engine writes the record within minutes; a charge younger than this may simply not be there yet
    if (!recorded.has(c.id) && +at < +o.now - 2 * 3600_000) items.push(`${line} has no Payment record in GHL, so it isn't on the page. If it has an Unlinked payment post in Slack, link it to its buyer there. If it doesn't, the engine never recorded it`);
  }
  return check("stripe", "Stripe's charges against the payments in GHL", `${sales} one-time charges of $1,000 or more, ${usd(total)}.`, { items, notes });
}

// ── Welcome calls ──

export type Call = { appointment_id: string; name: string | null; start_at: Date; attended: boolean | null; attended_by: string | null; cancelled: boolean };
export type Filed = { appointment_id: string; slot_at: Date | null; outcome: string | null };

/** Each finished call's result on the page against the Sales Call filed for that same slot, and calls GHL has that the page doesn't. */
export function callsCheck(o: { calls: Call[]; filed: Filed[]; booked: Array<{ id: string; name: string | null; start_at: Date }>; from: Date; to: Date; now: Date; fixed: string[] }): Check {
  const items: string[] = [];
  const past = o.calls.filter((c) => c.start_at >= o.from && c.start_at < o.to && +c.start_at < +o.now);
  for (const c of past) {
    const mine = o.filed.filter((f) => f.appointment_id === c.appointment_id && f.slot_at && Math.abs(+f.slot_at - +c.start_at) <= 30 * 60_000).map((f) => f.outcome);
    const says = mine.includes("showed") && !mine.includes("no_show") ? true : mine.includes("no_show") && !mine.includes("showed") ? false : null;
    if (says !== null && c.attended !== null && says !== c.attended && !c.cancelled) {
      items.push(`${c.name ?? c.appointment_id}, ${when(c.start_at)}: the page says ${c.attended ? "showed" : "no-show"} (from ${c.attended_by ?? "nothing"}), the Sales Call says ${says ? "showed" : "no-show"}`);
    }
  }
  const have = new Set(o.calls.map((c) => c.appointment_id));
  for (const b of o.booked) if (!have.has(b.id)) items.push(`${b.name ?? b.id}, ${when(b.start_at)}: a welcome call in GHL that isn't on the page`);
  return check("calls", "Welcome calls against the Sales Calls", `${past.filter((c) => !c.cancelled).length} calls that have happened.`, { items, fixed: o.fixed });
}

export function summary(checks: Check[]): { off: number; cant: number; text: string } {
  const off = checks.filter((c) => c.status === "off").length, not = checks.filter((c) => c.status === "cant").length;
  return { off, cant: not, text: off || not ? [off && `${off} off`, not && `${not} not checked`].filter(Boolean).join(", ") : "matches" };
}
