// The sales tracker (Tyler and James, 2026-11-20). One row per call slot, from the GHL "TRC Sales Call" records the engine writes;
// the appointment only says the call was booked (TRC never marks showed or no-show on GHL appointments). Pure functions: the page
// loads rows, this file decides what each call was and every number, so the rules are tested in one place (sales-tracker.test.ts).
//
// Rules (Tyler, 2026-11-20):
// - Every closer the Sales Calls name (roster-core.ts: Daniel, Nick, Tiffany as of 2026-12-07), all or one of them as the page's
//   toggle says. A record with no closer counts under the closer who hosts its booking, flagged; one with neither is left out.
// - One call per slot. A slot the engine marked "rescheduled" is not a call, unless something shows the call happened on it
//   (a recording, a call length, an objection, a disposition): then it is a call that showed and was moved afterwards.
// - Calls on calendar = showed + no-show + cancelled + not filed (past slots nobody filed). Cancels count (James's definition).
// - A blank is flagged, never counted as zero: a past call with no outcome is "not filed", not a no-show.
// - A call after the person's sale (onboarding, a check-in) is not a sales call: it is in no count of calls, shows or rates (Tyler,
//   2026-12-28, Daniel's onboarding call with Ryan Samarel). Close rate on shows counts each person once, however many calls the sale took.
// - Close = closed_won only. Deposit and close pending are counted on their own.
// - Cash: the Sales Call's Cash Collected and Whop's paid payments, side by side; they should match, and every person where
//   they do not is listed. A Shop Pay sale (Payment Terms say Shop Pay: Tiffany's closes) is never on Whop, so it is counted on
//   its own and left out of that comparison (Tyler, 2026-11-29).
// Toggles, where the data can be read two ways: shows from the Sales Call or from Zoom; filed only or filed plus evidence.
import type { ObjectRecord } from "./ghl.ts";

export const OUTCOMES = ["scheduled", "showed", "no_show", "cancelled", "rescheduled"] as const;
export const DISPOSITIONS = ["closed_won", "deposit", "close_pending", "follow_up", "lost", "financing_denied", "dq", "no_offer"] as const;
export const OBJECTIONS = ["price", "partner", "timing", "fear", "competitor", "think_about_it"] as const;
export const DISPOSITION_LABEL: Record<string, string> = {
  closed_won: "Closed won", deposit: "Deposit", close_pending: "Close pending", follow_up: "Follow-up", lost: "Lost",
  financing_denied: "Financing denied", dq: "Financial DQ", no_offer: "No offer (DQ before the pitch)",
};
export const OBJECTION_LABEL: Record<string, string> = {
  price: "Price", partner: "Partner / spouse", timing: "Timing", fear: "Fear", competitor: "Competitor", think_about_it: "Think about it",
};
/** The Sales Call's Package options (field added 2026-11-20). An unknown key shows as itself. */
export const PACKAGE_LABEL: Record<string, string> = {
  leap: "Leap", ignite: "Ignite", "4m": "4M", ignite_4m_bundle: "Ignite + 4M bundle",
  "4m_6mo_ignite": "4M Mastermind + 6 Month Ignite Coaching", ignite_mlo_4m: "Ignite MLO Academy + 4M Mastermind",
};
/** A package as GHL may hold it (its option key, or its label as an end-of-day answer writes it) as the option key; unknown stays as is. */
export const packageKey = (v: string | null): string | null => {
  if (!v) return null;
  const t = v.trim().toLowerCase();
  return Object.keys(PACKAGE_LABEL).find((k) => k === t || PACKAGE_LABEL[k]!.toLowerCase() === t) ?? v.trim();
};
/**
 * The package a person's Whop products say (Tyler, 2026-11-20: "we should be able to read which package from whop"), by rules read in
 * order, bundles before their parts; the first that matches any product. Null when none does (a custom amount like "9997 **").
 */
export function packageFromProducts(products: string[], rules: ReadonlyArray<readonly [RegExp, string]>): string | null {
  return rules.find(([re]) => products.some((p) => re.test(p)))?.[1] ?? null;
}

/**
 * A Sales Call paid through Shop Pay, by its Payment Terms (the sales tab). The webinar tab no longer counts Shop Pay from Sales
 * Calls: since migration 025 it reads GHL's Payment records.
 */
export const isShopPay = (terms: string | null): boolean => /shop\s*pay/i.test(terms ?? "");
/**
 * Whether a call's cash came through Shop Pay. The processors on the person's GHL Payment records (the engine writes one for every
 * payment, with its processor) decide when there are any: Shop Pay only if one is Shopify. Payment Terms is free text the recording
 * review fills with how the call went ("ShopPay installments failed ... ClarityPay approved"), so Calvin Dees's Whop sale read as Shop
 * Pay (2026-12-16); it decides only for a person with no Payment record (Tiffany's closes before the engine wrote them).
 */
export const paidThroughShopPay = (c: { payment_terms: string | null; processors?: ReadonlyArray<string> | null }): boolean =>
  c.processors?.length ? c.processors.includes("shopify") : isShopPay(c.payment_terms);

/**
 * Whether a call's cash came through Tiffany's own Stripe (James 12/18: Michelle Lester, Vicky Porter, Abby Jerin and OJ Linney, $41,491,
 * paid by Stripe link). Same rule as Shop Pay: the processors on the person's GHL Payment records decide when there are any (Stripe only
 * if one is stripe); Payment Terms decide only for a person with none. Stripe is never on Whop, so like Shop Pay it is counted on its own
 * and left out of the Whop comparison.
 */
export const isStripe = (terms: string | null): boolean => /\bstripe\b/i.test(terms ?? "");
export const paidThroughStripe = (c: { payment_terms: string | null; processors?: ReadonlyArray<string> | null }): boolean =>
  c.processors?.length ? c.processors.includes("stripe") && !c.processors.includes("shopify") : isStripe(c.payment_terms) && !isShopPay(c.payment_terms);
/** Paid somewhere the dashboard can't compare with Whop (Shop Pay or Stripe). */
const offWhop = (c: { payment_terms: string | null; processors?: ReadonlyArray<string> | null }) => paidThroughShopPay(c) || paidThroughStripe(c);

/** Dispositions that mean an offer was made, when the Pitched field is blank. */
const OFFER_DISPOSITIONS = new Set(["closed_won", "deposit", "close_pending", "follow_up", "lost", "financing_denied"]);
const NO_OFFER_DISPOSITIONS = new Set(["dq", "no_offer"]);

export type SalesCallRow = {
  id: string; external_id: string; appointment_id: string; contact_id: string | null; slot_at: Date | null; closer: string | null;
  outcome: string | null; disposition: string | null; objection: string | null; call_type: string | null; package: string | null;
  pitched: string | null; cash_collected: number | null; contract_value: number | null; payment_terms: string | null;
  recording_url: string | null; duration_min: number | null; next_step_date: string | null; created_at: Date | null; updated_at: Date | null;
  /** The record has no closer; `closer` is the closer who hosts its booking (roster-core.ts closerOf). */
  closer_inferred?: boolean;
  /** The processors on the person's GHL Payment records (whop, shopify), when they have any: how the cash was paid (paidThroughShopPay). */
  processors?: string[];
};

const text = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) return v.length ? text(v[0]) : null;
  const s = String(v).trim();
  return s ? s : null;
};
/** GHL money fields come as {currency, value}; numbers as numbers or strings. Null when blank (never 0 for blank). */
const money = (v: unknown): number | null => {
  const raw = v && typeof v === "object" && !Array.isArray(v) ? (v as { value?: unknown }).value : v;
  if (raw === null || raw === undefined || String(raw).trim() === "") return null;
  const n = Number(String(raw).replace(/[$,]/g, ""));
  return Number.isFinite(n) ? n : null;
};
const date = (v: unknown): Date | null => { const s = text(v); if (!s) return null; const d = new Date(s); return Number.isNaN(d.getTime()) ? null : d; };

/** One GHL record as a stored row. */
export function salesCallRow(r: ObjectRecord): SalesCallRow {
  const p = r.properties ?? {};
  const ext = text(p.external_id) ?? r.id;
  return {
    id: r.id, external_id: ext, appointment_id: ext.split("@")[0]!, contact_id: text(p.contact_id),
    slot_at: date(p.scheduled_at), closer: text(p.closer)?.toLowerCase() ?? null,
    outcome: text(p.outcome), disposition: text(p.disposition), objection: text(p.objection_primary), call_type: text(p.call_type),
    package: packageKey(text(p.package)), pitched: text(p.pitched)?.toLowerCase() ?? null,
    cash_collected: money(p.cash_collected), contract_value: money(p.contract_value), payment_terms: text(p.payment_terms),
    recording_url: text(p.recording_url), duration_min: money(p.duration_min), next_step_date: text(p.next_step_date)?.slice(0, 10) ?? null,
    created_at: date(r.createdAt), updated_at: date(r.updatedAt),
  };
}

export type Appt = { id: string; contact_id?: string | null; calendar_id: string; start_at: Date; host_user_id: string | null; appointment_status: string | null };
/**
 * One Zoom meeting the dashboard saw for a booking (trc.zoom_instances, matched by the booking's meeting link), when it started and
 * whether a prospect was in it: anyone but the team and note-taker bots ("Nick's Fathom Notetaker" is not a person on the call).
 */
export type ZoomSeen = { appointment_id: string; start_at: Date; prospect: boolean };
// The prospect and held-call rules are shared with the show rate (call-attendance.ts).
export { isProspect, HELD_MINUTES } from "./call-attendance.ts";
export type Person = { contact_id: string; name: string | null; email: string | null };

export type Basis = "evidence" | "filed";
export type ShowSource = "salescall" | "zoom";
export type Status = "showed" | "no_show" | "cancelled" | "not_filed" | "moved" | "upcoming";
export type Flag =
  | "moved_after_call"        // marked rescheduled, but the call happened on this slot
  | "result_too_early"        // filed as showed or no-show before the slot's time, so it says nothing about the slot
  | "recording_elsewhere"     // filed as showed on the recording or result of an earlier call, so nothing says this slot happened
  | "outcome_not_filed"       // no outcome, but a disposition / recording says the call happened
  | "not_filed"               // past call, nothing filed
  | "showed_no_disposition"   // showed, no disposition
  | "close_no_cash"           // closed won / deposit with no Cash Collected
  | "follow_up_no_date"       // disposition follow-up with no Next Step Date
  | "offer_unknown"           // showed, Pitched blank and the disposition does not say
  | "zoom_disagrees"          // Zoom says the other thing (a prospect joined a call marked otherwise, or none joined one marked showed)
  | "off_calendar"            // the appointment is not on a tracker calendar
  | "no_appointment"          // the appointment is not in the synced calendars (deleted, or a test/team booking)
  | "no_sales_call"           // a booking with the closer that has no Sales Call (counted only with "Bookings with no Sales Call: count")
  | "two_closes"              // the same person closed won / deposit on two calls within 30 days: likely one sale filed twice
  | "second_close"            // the later of those, no payment between: one sale, so its close is not counted again (markSecondCloses)
  | "closer_from_booking";    // the Sales Call has no closer; counted under the closer who hosts its booking

export type Call = SalesCallRow & {
  packageFrom?: "sales_call" | "whop";   // where the package came from: the Sales Call, else the person's Whop products
  status: Status; flags: Flag[]; followUp: boolean; offer: boolean | null; zoom: boolean | null; person: Person | null;
  /** A 3-day event call: the person bought an event ticket before the call was booked (markEventCalls); else a LEAP welcome call. */
  event?: boolean;
  /** Tyler 12/17 ("only one call gets marked as closed won"): this close repeats the sale an earlier call already closed (markSecondCloses). */
  secondOf?: { id: string; at: Date; cash: number; contract: number };
  /** The person had already bought when this call was held: when their first closed won call was (markClientCalls). Not a sales call. */
  clientSince?: Date;
};

/**
 * What a call adds to Cash collected and Contracted. A second close of one sale adds only what it has above the call that closed it, so
 * the sale counts the most any of its calls has, once (the setter tab's rule, setter-core.ts creditSales).
 */
export const cashOf = (c: Call): number => (c.secondOf ? Math.max(0, (c.cash_collected ?? 0) - c.secondOf.cash) : c.cash_collected ?? 0);
export const contractOf = (c: Call): number => (c.secondOf ? Math.max(0, (c.contract_value ?? 0) - c.secondOf.contract) : c.contract_value ?? 0);

const CLOSE_DISPOSITIONS: ReadonlySet<string> = new Set(["closed_won", "deposit"]);
const ONE_SALE_MS = 30 * 86_400_000;

/**
 * Tyler (2026-12-17, Calvin Dees's one sale counted as three closes): "only one call gets marked as closed won". For each person, their
 * counted calls with a close (closed won or deposit), oldest first: one within 30 days of the close before it, with no succeeded
 * payment of theirs between the two calls, is the same sale again. It is flagged second_close and its close is not counted; its cash
 * and contract count only above the first's (cashOf, contractOf). A payment between them makes it a sale of its own (an upgrade).
 * `paidAt`: each person's succeeded payment times (GHL Payment records).
 */
export function markSecondCloses(calls: Call[], paidAt: ReadonlyMap<string, ReadonlyArray<Date>>): void {
  const by = new Map<string, Call[]>();
  for (const c of calls) if (c.contact_id && COUNTED.has(c.status) && CLOSE_DISPOSITIONS.has(c.disposition ?? "")) by.set(c.contact_id, [...(by.get(c.contact_id) ?? []), c]);
  for (const [contact, list] of by) {
    list.sort((a, b) => +a.slot_at! - +b.slot_at!);
    const paid = paidAt.get(contact) ?? [];
    // the sale's cash and contract so far: the most any of its calls has (each later call adds only what it has above that)
    let first = list[0]!, cash = first.cash_collected ?? 0, contract = first.contract_value ?? 0;
    for (const c of list.slice(1)) {
      const near = +c.slot_at! - +first.slot_at! <= ONE_SALE_MS;
      const between = paid.some((t) => t > first.slot_at! && t < c.slot_at!);
      if (near && !between) {
        c.secondOf = { id: first.id, at: first.slot_at!, cash, contract };
        if (!c.flags.includes("second_close")) c.flags.push("second_close");
        cash = Math.max(cash, c.cash_collected ?? 0); contract = Math.max(contract, c.contract_value ?? 0);
      } else { first = c; cash = c.cash_collected ?? 0; contract = c.contract_value ?? 0; }
    }
  }
}

/** Checks that ask for a sales call's paperwork: nothing is owed on a call with someone who already bought. */
const SALES_ONLY_FLAGS: ReadonlySet<Flag> = new Set(["not_filed", "outcome_not_filed", "showed_no_disposition", "offer_unknown", "follow_up_no_date", "moved_after_call"]);

/**
 * Tyler 12/28 (Daniel: "it was an onboarding call for someone I closed"; card "Drop onboarding, count people once"). A sale's booking gets
 * moved to a new time for the onboarding, so the engine files one more Sales Call for it. GHL has no onboarding call type, so it is
 * read from the sale itself: a call later than the person's first counted closed won call, with any closer, is a client call, unless it
 * closed a sale of its own (closed won or deposit that markSecondCloses did not find to be the same sale). Call Type "follow-up" can't
 * decide this: people buy on follow-ups. Run it after markSecondCloses, on every closer's calls. Money filed on a client call still counts.
 */
export function markClientCalls(calls: Call[]): void {
  const sale = new Map<string, Date>();
  for (const c of calls) {
    if (!c.contact_id || !COUNTED.has(c.status) || c.disposition !== "closed_won") continue;
    const was = sale.get(c.contact_id);
    if (!was || c.slot_at! < was) sale.set(c.contact_id, c.slot_at!);
  }
  for (const c of calls) {
    const at = c.contact_id ? sale.get(c.contact_id) : undefined;
    if (!at || c.status === "moved" || c.slot_at! <= at || (CLOSE_DISPOSITIONS.has(c.disposition ?? "") && !c.secondOf)) continue;
    c.clientSince = at;
    c.flags = c.flags.filter((f) => !SALES_ONLY_FLAGS.has(f));
  }
}

/**
 * Tyler 12/18 (James's audit: "split LEAP Welcome vs 3-day event calls"): a call is a 3-day event call when its person bought an event
 * ticket before the call was booked, and no more than `windowDays` before (event funnels are reused, so last year's ticket says nothing).
 * `bookedAt`: when each call's booking was made (the appointment's), else its slot. `tickets`: each person's event ticket times.
 */
export function markEventCalls(calls: Call[], bookedAt: (c: Call) => Date, tickets: ReadonlyMap<string, ReadonlyArray<Date>>, windowDays: number): void {
  const win = windowDays * 86_400_000;
  for (const c of calls) {
    const t = c.contact_id ? tickets.get(c.contact_id) ?? [] : [];
    const b = bookedAt(c).getTime();
    c.event = t.some((x) => x.getTime() <= b && b - x.getTime() <= win);
  }
}

const MATCH_MS = 60 * 60_000, EARLY_MS = 3 * 60 * 60_000;
const hasEvidence = (r: SalesCallRow) =>
  !!(r.recording_url || (r.duration_min ?? 0) > 0 || r.objection || r.disposition);

/**
 * What each of the tracker's Sales Calls was. `now` decides past and future; `basis` whether evidence counts when the outcome says
 * otherwise; `shows` whether showed / no-show come from the Sales Call or from Zoom (Zoom only where it saw the slot).
 */
export function classify(
  rows: SalesCallRow[], appts: Map<string, Appt>, people: Map<string, Person>,
  o: { now: Date; closers: ReadonlyArray<string>; calendars: ReadonlyArray<string>; basis: Basis; shows: ShowSource; zoomSeen?: ZoomSeen[] },
): Call[] {
  const zoomOf = (r: SalesCallRow): boolean | null => {
    const near = (o.zoomSeen ?? []).filter((z) => z.appointment_id === r.appointment_id && Math.abs(z.start_at.getTime() - r.slot_at!.getTime()) <= MATCH_MS);
    return near.length ? near.some((z) => z.prospect) : null;
  };
  const mine = rows.filter((r) => r.closer && o.closers.includes(r.closer) && r.slot_at);
  // When a booking is moved, its new Sales Call can be filed with the old call's recording and result. The recording belongs to the first
  // slot it is on, and a record holding another slot's recording says nothing about its own. The same goes for a result last saved hours
  // before the slot, and for a recording that may be an earlier slot's: one held, with no recording of its own (Zoom at this slot settles it).
  const firstSlotOf = new Map<string, number>();
  const recKey = (r: SalesCallRow) => (r.recording_url ? `${r.appointment_id}|${r.recording_url}` : null);
  for (const r of rows) { const k = recKey(r); if (k && r.slot_at && r.outcome !== "no_show" && r.outcome !== "cancelled") firstSlotOf.set(k, Math.min(firstSlotOf.get(k) ?? Infinity, r.slot_at.getTime())); }
  const savedEarly = (r: SalesCallRow) => !!r.updated_at && r.updated_at.getTime() < r.slot_at!.getTime() - EARLY_MS;
  const mayBeEarlierCalls = (r: SalesCallRow) => !!r.recording_url && rows.some((e) => e.appointment_id === r.appointment_id && e.slot_at
    && e.slot_at.getTime() < r.slot_at!.getTime() - 30 * 60_000 && !e.recording_url && e.outcome !== "no_show" && e.outcome !== "cancelled"
    && (e.disposition || e.outcome === "showed"));
  const out: Call[] = mine.map((r) => {
    const flags: Flag[] = [];
    const past = r.slot_at!.getTime() <= o.now.getTime();
    // Zoom, per slot: the meeting that started within an hour of this slot's time, never another slot's (a moved booking keeps its link)
    const zoom = past ? zoomOf(r) : null;
    const k = recKey(r), early = savedEarly(r);
    const carried = early || (k !== null && (firstSlotOf.get(k) ?? Infinity) < r.slot_at!.getTime()) || mayBeEarlierCalls(r);
    const ev = past && ((!carried && hasEvidence(r)) || zoom === true);
    let status: Status;
    switch (r.outcome) {
      // a call that hasn't come yet can't have been attended or missed, whatever is filed on it
      case "showed":
        if (!past) { status = "upcoming"; flags.push("result_too_early"); }
        else if (carried && !ev && o.basis === "evidence") { status = "not_filed"; flags.push(early ? "result_too_early" : "recording_elsewhere"); }
        else status = "showed";
        break;
      case "no_show":
        if (!past) { status = "upcoming"; flags.push("result_too_early"); }
        else if (early && o.basis === "evidence") { status = zoom ? "showed" : "not_filed"; flags.push("result_too_early"); }
        else status = "no_show";
        break;
      case "cancelled": status = "cancelled"; break;
      case "rescheduled":
        if (ev && o.basis === "evidence") { status = "showed"; flags.push("moved_after_call"); }
        else status = "moved";
        break;
      default:
        if (!past) status = "upcoming";
        else if (ev && o.basis === "evidence") { status = "showed"; flags.push("outcome_not_filed"); }
        else { status = "not_filed"; flags.push("not_filed"); }
    }
    const a = appts.get(r.appointment_id);
    // what GHL says against what Zoom saw: a prospect joined a call filed as a no-show or a reschedule, or none joined one filed as showed
    const filedShow = r.outcome === "showed", filedOther = r.outcome === "no_show" || r.outcome === "rescheduled";
    if (zoom !== null && ((filedShow && !zoom) || (filedOther && zoom))) flags.push("zoom_disagrees");
    if (o.shows === "zoom" && zoom !== null && (status === "showed" || status === "no_show" || status === "not_filed" || status === "moved")) {
      if (status === "not_filed" && flags.includes("not_filed")) flags.splice(flags.indexOf("not_filed"), 1);
      if (status === "moved" && zoom && !flags.includes("moved_after_call")) flags.push("moved_after_call");
      status = zoom ? "showed" : status === "moved" ? "moved" : "no_show";
    }
    if (r.id.startsWith("booking:")) flags.push("no_sales_call");
    if (r.closer_inferred) flags.push("closer_from_booking");
    if (!a) flags.push("no_appointment");
    else if (!o.calendars.includes(a.calendar_id)) flags.push("off_calendar");

    const offer = r.pitched === "yes" ? true : r.pitched === "no" ? false
      : r.disposition && OFFER_DISPOSITIONS.has(r.disposition) ? true : r.disposition && NO_OFFER_DISPOSITIONS.has(r.disposition) ? false : null;
    if (status === "showed") {
      if (!r.disposition) flags.push("showed_no_disposition");
      if (offer === null) flags.push("offer_unknown");
    }
    if ((r.disposition === "closed_won" || r.disposition === "deposit") && r.cash_collected === null) flags.push("close_no_cash");
    if (r.disposition === "follow_up" && !r.next_step_date) flags.push("follow_up_no_date");
    return { ...r, status, flags, followUp: false, offer, zoom, person: r.contact_id ? people.get(r.contact_id) ?? null : null };
  });
  // One sale filed on two calls (Stacy Skaggs, Dec 1: closed won $7,777 on both her 12:00 and 3:00 calls) counts its cash and its
  // close twice. Not guessed away: both are flagged until one is corrected in GHL.
  const closesBy = new Map<string, Call[]>();
  for (const c of out) if (c.contact_id && (c.disposition === "closed_won" || c.disposition === "deposit")) closesBy.set(c.contact_id, [...(closesBy.get(c.contact_id) ?? []), c]);
  for (const list of closesBy.values()) for (const c of list) {
    if (list.some((x) => x !== c && Math.abs(x.slot_at!.getTime() - c.slot_at!.getTime()) <= 30 * 86_400_000)) c.flags.push("two_closes");
  }
  // A follow-up call: marked one, or the person already had a call that showed, with any closer, before this slot (the loader passes
  // every closer's calls and filters to the toggle afterwards).
  const byContact = new Map<string, Call[]>();
  for (const c of out) if (c.contact_id) byContact.set(c.contact_id, [...(byContact.get(c.contact_id) ?? []), c]);
  for (const c of out) {
    const earlier = (c.contact_id ? byContact.get(c.contact_id) ?? [] : []).some((x) => x !== c && x.status === "showed" && x.slot_at! < c.slot_at!);
    c.followUp = c.call_type === "follow_up" || earlier;
  }
  return out.sort((a, b) => a.slot_at!.getTime() - b.slot_at!.getTime());
}

/** Zoom meetings on a tracker booking where a prospect joined and no Sales Call covers that time (a call nobody logged): the data check lists them. */
export function zoomWithoutRecord(zoomSeen: ZoomSeen[], rows: SalesCallRow[], appts: Map<string, Appt>, o: { calendars: ReadonlyArray<string>; hostIds: ReadonlyArray<string> }): ZoomSeen[] {
  return zoomSeen.filter((z) => {
    const a = appts.get(z.appointment_id);
    if (!z.prospect || !a || !o.calendars.includes(a.calendar_id) || !a.host_user_id || !o.hostIds.includes(a.host_user_id)) return false;
    return !rows.some((r) => r.appointment_id === z.appointment_id && r.slot_at && Math.abs(r.slot_at.getTime() - z.start_at.getTime()) <= MATCH_MS);
  });
}

/**
 * Tyler, 2026-11-20 ("we should have a toggle"): the closer's bookings on the tracker calendars that have no Sales Call at all (Jonathan
 * Maher's Nov 13 cancel, made before the engine wrote Sales Calls), as rows the classifier reads like any other: a cancel is a cancel,
 * a past one not filed, a future one upcoming. Counted only when the page's toggle says so; each is flagged no_sales_call.
 */
export function bookingRows(appts: Appt[], rows: SalesCallRow[], o: { calendars: ReadonlyArray<string>; hostIds: ReadonlyArray<string>; closer: string }): SalesCallRow[] {
  const have = new Set(rows.map((r) => r.appointment_id));
  return appts.filter((a) => o.calendars.includes(a.calendar_id) && a.host_user_id && o.hostIds.includes(a.host_user_id) && !have.has(a.id))
    .map((a) => ({ id: `booking:${a.id}`, external_id: a.id, appointment_id: a.id, contact_id: a.contact_id ?? null, slot_at: a.start_at, closer: o.closer,
      outcome: a.appointment_status === "cancelled" ? "cancelled" : null, disposition: null, objection: null, call_type: null, package: null, pitched: null,
      cash_collected: null, contract_value: null, payment_terms: null, recording_url: null, duration_min: null, next_step_date: null, created_at: null, updated_at: null }));
}

/** Booked on a tracker calendar with a tracker closer as host, in the past, and the engine never made a Sales Call for it. */
export function bookingsWithoutRecord(appts: Appt[], rows: SalesCallRow[], o: { now: Date; calendars: ReadonlyArray<string>; hostIds: ReadonlyArray<string>; since: Date }): Appt[] {
  const have = new Set(rows.map((r) => r.appointment_id));
  return appts.filter((a) => o.calendars.includes(a.calendar_id) && a.host_user_id && o.hostIds.includes(a.host_user_id)
    && a.start_at >= o.since && a.start_at <= o.now && a.appointment_status !== "cancelled" && !have.has(a.id));
}

export type WhopPayment = { id: string; email: string; paid_at: Date; net_usd: number; product_title: string | null; method: string | null; contact_id?: string | null };

export type Numbers = {
  onCalendar: number; showed: number; noShow: number; cancelled: number; notFiled: number; moved: number; upcoming: number;
  people: number; firstCalls: number; followUps: number;
  showRate: number | null;            // shows ÷ (calls on calendar − not filed): a rate only over calls whose result is known
  offers: number; offerUnknown: number;
  closes: number; deposits: number; pending: number; followUpDisp: number; lost: number; financingDenied: number; dq: number; noOffer: number;
  closeRate: number | null;           // closes ÷ calls on calendar (James: every call on the calendar, not just shows), per call
  peopleClosed: number;               // people who showed and closed, each once
  closeRateShows: number | null;      // people who closed ÷ people who showed, each once (Tyler 2026-12-28)
  clientCalls: number;                // calls held or booked after the person's sale, left out of every count above (markClientCalls)
  cashSalesCall: number; cashShopPay: number; cashStripe: number; contract: number; cashPerCall: number | null;   // cashShopPay / cashStripe: the parts of cashSalesCall paid through Shop Pay / Stripe
  showRateNoCancels: number | null;   // shows ÷ (shows + no-shows): cancels and calls not filed left out (James 12/18)
  peopleKnown: number; peopleShowed: number; prospectShowRate: number | null;   // each prospect once: showed at least once ÷ showed or no-showed at least once
  objections: Record<string, number>; objectionBlank: number;
  packages: Record<string, number>;   // closes, deposits and pending by package; "" = not recorded
};

const COUNTED: ReadonlySet<Status> = new Set(["showed", "no_show", "cancelled", "not_filed"]);

/** Every number for the calls whose slot falls in [from, to). */
/**
 * Tyler (2026-12-07): the names behind Cash collected and Contracted. Every counted call in the dates that has cash or a contract
 * value, oldest first: the same calls `numbers` adds up, so the rows always sum to the two cards.
 */
export function moneyRows(calls: Call[], from: Date, to: Date): Call[] {
  return calls.filter((c) => c.slot_at! >= from && c.slot_at! < to && COUNTED.has(c.status) && (cashOf(c) !== 0 || contractOf(c) !== 0))
    .sort((a, b) => +a.slot_at! - +b.slot_at!);
}

export function numbers(calls: Call[], from: Date, to: Date): Numbers {
  const all = calls.filter((c) => c.slot_at! >= from && c.slot_at! < to);
  // money counts wherever it is filed; every count of calls and people is of sales calls only
  const paid = all.filter((c) => COUNTED.has(c.status));
  const inRange = all.filter((c) => !c.clientSince);
  const counted = inRange.filter((c) => COUNTED.has(c.status));
  const n = (s: Status) => inRange.filter((c) => c.status === s).length;
  const showed = n("showed"), notFiled = n("not_filed"), onCalendar = counted.length;
  // a second close of one sale (markSecondCloses) is not a close again
  const d = (k: string) => counted.filter((c) => c.disposition === k && !c.secondOf).length;
  const closes = d("closed_won");
  const objections: Record<string, number> = Object.fromEntries(OBJECTIONS.map((k) => [k, 0]));
  let objectionBlank = 0;
  for (const c of counted.filter((x) => x.status === "showed")) {
    if (c.objection) objections[c.objection] = (objections[c.objection] ?? 0) + 1;
    else if (c.disposition !== "closed_won") objectionBlank++;
  }
  const packages: Record<string, number> = {};
  for (const c of counted.filter((x) => !x.secondOf && (x.disposition === "closed_won" || x.disposition === "deposit" || x.disposition === "close_pending"))) {
    packages[c.package ?? ""] = (packages[c.package ?? ""] ?? 0) + 1;
  }
  const cash = paid.reduce((a, c) => a + cashOf(c), 0);
  const known = onCalendar - notFiled;
  const whoShowed = new Set(counted.filter((c) => c.status === "showed").map((c) => c.contact_id ?? c.id));
  const whoClosed = new Set(counted.filter((c) => c.status === "showed" && c.disposition === "closed_won" && !c.secondOf).map((c) => c.contact_id ?? c.id));
  const whoKnown = new Set(counted.filter((c) => c.status === "showed" || c.status === "no_show").map((c) => c.contact_id ?? c.id));
  return {
    onCalendar, showed, noShow: n("no_show"), cancelled: n("cancelled"), notFiled, moved: n("moved"), upcoming: n("upcoming"),
    people: new Set(counted.map((c) => c.contact_id ?? c.id)).size,
    firstCalls: counted.filter((c) => !c.followUp).length, followUps: counted.filter((c) => c.followUp).length,
    showRate: known ? showed / known : null,
    showRateNoCancels: showed + n("no_show") ? showed / (showed + n("no_show")) : null,
    peopleKnown: whoKnown.size, peopleShowed: whoShowed.size, prospectShowRate: whoKnown.size ? whoShowed.size / whoKnown.size : null,
    offers: counted.filter((c) => c.offer === true).length, offerUnknown: counted.filter((c) => c.status === "showed" && c.offer === null).length,
    closes, deposits: d("deposit"), pending: d("close_pending"), followUpDisp: d("follow_up"), lost: d("lost"),
    financingDenied: d("financing_denied"), dq: d("dq"), noOffer: d("no_offer"),
    closeRate: onCalendar ? closes / onCalendar : null, peopleClosed: whoClosed.size, closeRateShows: whoShowed.size ? whoClosed.size / whoShowed.size : null,
    clientCalls: paid.length - counted.length,
    cashSalesCall: cash, cashShopPay: paid.filter((c) => paidThroughShopPay(c)).reduce((a, c) => a + cashOf(c), 0),
    cashStripe: paid.filter((c) => paidThroughStripe(c)).reduce((a, c) => a + cashOf(c), 0), contract: paid.reduce((a, c) => a + contractOf(c), 0), cashPerCall: onCalendar ? cash / onCalendar : null,
    objections, objectionBlank, packages,
  };
}

/**
 * Whop's paid payments that belong to the tracker: from a person with a tracker call, paid on or after the day of their first
 * call (the Leap purchase that got them on the calendar comes before it). Matched by email (the Sales Call's contact).
 */
export function trackerPayments(calls: Call[], payments: WhopPayment[], dayStart: (d: Date) => Date): Array<WhopPayment & { contact_id: string }> {
  const first = new Map<string, { at: Date; contact: string }>(), firstOf = new Map<string, { at: Date; contact: string }>();
  for (const c of calls) {
    if (!COUNTED.has(c.status) || !c.contact_id) continue;
    const mine = firstOf.get(c.contact_id);
    if (!mine || c.slot_at! < mine.at) firstOf.set(c.contact_id, { at: c.slot_at!, contact: c.contact_id });
    if (!c.person?.email) continue;
    const k = c.person.email.toLowerCase(), was = first.get(k);
    if (!was || c.slot_at! < was.at) first.set(k, { at: c.slot_at!, contact: c.contact_id });
  }
  // the contact the engine linked the payment to wins; its email only when that contact has no call
  return payments.flatMap((p) => {
    const f = (p.contact_id ? firstOf.get(p.contact_id) : undefined) ?? first.get(p.email.toLowerCase());
    return f && p.paid_at >= dayStart(f.at) ? [{ ...p, contact_id: f.contact }] : [];
  });
}

/** Per person: Cash Collected on their Sales Calls against Whop's paid payments, all time. Only the ones that differ. Shop Pay and Stripe sales are not on Whop, so they are left out. */
export function cashMismatches(calls: Call[], pays: Array<WhopPayment & { contact_id: string }>) {
  const sc = new Map<string, number>(), wh = new Map<string, number>(), who = new Map<string, Person | null>();
  for (const c of calls) {
    if (!c.contact_id || !COUNTED.has(c.status)) continue;
    who.set(c.contact_id, c.person);
    if (c.cash_collected !== null && !offWhop(c)) sc.set(c.contact_id, (sc.get(c.contact_id) ?? 0) + cashOf(c));
  }
  for (const p of pays) wh.set(p.contact_id, (wh.get(p.contact_id) ?? 0) + p.net_usd);
  const ids = new Set([...sc.keys(), ...wh.keys()]);
  return [...ids].map((id) => ({ contact_id: id, person: who.get(id) ?? null, salesCall: sc.get(id) ?? 0, whop: wh.get(id) ?? 0 }))
    .filter((x) => Math.abs(x.salesCall - x.whop) >= 0.5);
}
