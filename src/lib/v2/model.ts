/**
 * Turns the stored GHL, Whop, Meta and Zoom rows into the plain rows /v2 counts. No reading and no rates here: source.ts reads,
 * metrics.ts counts. Nothing is dropped quietly: a record that isn't used is in `leftOut` with its reason, and a record that is used
 * but looks wrong is in `flags`. No email or phone ever leaves this file.
 */
import { CALL_MATCH_MS, HELD_MINUTES, isProspect } from "../call-attendance.ts";
import { fromAd, gaveContact } from "../partials.ts";
import { groupPeople, isTestOrTeam, normEmail, normName, type Contactish } from "../people.ts";
import { closerOf, type Closer } from "../roster-core.ts";

/** Closers no longer on the team. They stay in the tables, dimmed and last, so totals still add up. */
export const LEFT_TEAM: ReadonlyArray<string> = ["nick"];
/** A payment of this much or more is high ticket whatever its product is called (trc.high_ticket_min). */
const HIGH_TICKET = 1000;
const HOUR = 3_600_000, DAY = 24 * HOUR;
/** Two closes this close together with no payment between them are one sale (the sales tab's rule, sales-tracker.ts). */
const ONE_SALE = 30 * DAY;

export type RawCall = {
  id: string; appointment_id: string; contact_id: string | null; slot_at: Date | null; closer: string | null; outcome: string | null;
  disposition: string | null; call_type: string | null; cash_collected: number | null; contract_value: number | null;
  recording_url: string | null; duration_min: number | null; created_at: Date | null; updated_at: Date | null;
};
export type RawAppt = { id: string; contact_id: string | null; email: string | null; start_at: Date; booked_at: Date | null; appointment_status: string | null; host_user_id: string | null; welcome: boolean };
export type RawContact = { contact_id: string; full_name: string | null; email: string | null; phone: string | null };
export type RawReg = { id: string; contact_id: string | null; full_name: string | null; email: string | null; phone: string | null; created_at: Date; session_at: Date | null; utm_source: string | null; utm_campaign: string | null };
export type RawWhop = { id: string; status: string; email: string | null; product_id: string | null; product_title: string | null; created_at: Date; paid_at: Date | null; total: number; refunded: number; excluded: boolean };
export type RawGhlPayment = { id: string; transaction_id: string | null; processor: string | null; type: string | null; status: string | null; amount: number; occurred_at: Date | null; contact_id: string | null; excluded: boolean };
export type RawZoomCall = { appointment_id: string; start_at: Date; who: Array<{ name: string | null; email: string | null; minutes: number | null }> };
export type RawAttendee = { session_at: Date; person: string; contact_id: string | null; name: string | null; stayed: boolean };
export type Raw = {
  calls: RawCall[]; appts: RawAppt[]; contacts: RawContact[]; gone: string[]; regs: RawReg[]; whop: RawWhop[]; ghlPayments: RawGhlPayment[];
  tickets: Array<{ contact_id: string; paid_at: Date }>; zoomCalls: RawZoomCall[]; attendees: RawAttendee[];
  sheet: Array<{ day: string; show_ups: number | null; sales: number | null; cash: number | null }>;
  spend: Array<{ day: string; campaign_id: string; campaign: string | null; spend: number; views: number | null }>;
  olderSpendDays: number; team: string[]; roster: Closer[];
};

export type Status = "showed" | "noshow" | "cancelled" | "rescheduled" | "unlogged" | "upcoming";
export type CallType = "welcome" | "event";
export type Kind = "calls" | "payments" | "leads" | "spend" | "webinars";
export type PersonInfo = { name: string; contactId: string | null; source: string; campaign: string };
type Base = { id: string; personId: string; at: number; day: string };
export type Call = Base & {
  closer: string | null; type: CallType; status: Status; followUp: boolean; disposition: string | null; closed: boolean;
  value: number | null; later: boolean;
};
export type Payment = Base & { amount: number; closer: string | null; type: CallType; deposit: boolean; via: string };
export type Sale = Base & { closer: string | null; type: CallType; value: number | null; callId: string; daysToClose: number };
export type Reg = { at: number; day: string; session: string | null; source: string; campaign: string; ad: boolean };
export type Lead = { id: string; personId: string; booked: boolean; regs: Reg[] };
export type Attendee = { id: string; personId: string | null; name: string | null; day: string; stayed: boolean };
export type Webinar = { id: string; day: string; at: number | null; by: "zoom" | "sheet" | null; attended: number | null; sales: number | null; cash: number | null };
export type Spend = { id: string; day: string; campaign: string; spend: number; views: number | null };
export type Flag = { id: string; personId: string | null; day: string; closer: string | null; what: string; fix: string };
export type LeftOut = { kind: string; id: string; name: string; day: string | null; reason: string };
export type Model = {
  now: number; today: string; readAt: string | null; trackedFrom: string;
  /** First day each kind of record exists. Before it there is no data, which is never read as zero. */
  from: Record<Kind, string | null>;
  /** First day it is known to be complete. A period that starts before it is never compared. */
  full: Record<Kind, string | null>;
  closers: Array<{ key: string; name: string; left: boolean }>; people: Record<string, PersonInfo>;
  /** People with a live welcome call booked ahead, whether or not its Sales Call exists yet. */
  ahead: string[];
  calls: Call[]; payments: Payment[]; pending: Payment[]; sales: Sale[]; leads: Lead[]; attendees: Attendee[]; webinars: Webinar[]; spend: Spend[];
  flags: Flag[]; leftOut: LeftOut[]; read: Record<string, number>;
};

export const NO_CAMPAIGN = "No campaign";
/** Where a registration came from, and the ad campaign it names. A campaign still holding Meta's macro ("{{campaign.name}}") names none. */
export function cameFrom(r: { utm_source: string | null; utm_campaign: string | null }): { source: string; campaign: string; ad: boolean } {
  const ad = fromAd(r), c = r.utm_campaign && !r.utm_campaign.startsWith("{{") ? r.utm_campaign : null;
  return { ad, source: ad ? "Meta ads" : r.utm_source ? "Other link" : "Not tracked", campaign: ad && c ? c : NO_CAMPAIGN };
}
const OUTCOME: Record<string, Status> = { showed: "showed", no_show: "noshow", cancelled: "cancelled", rescheduled: "rescheduled" };
const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" });
/** The Pacific day of a moment, YYYY-MM-DD. */
export const dayOf = (d: Date | number) => dayFmt.format(d);
const words = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const usd = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const spanDays = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY);
const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
const isRefund = (p: RawGhlPayment) => /refund|chargeback/i.test(p.type ?? "") || p.amount < 0;
/** GHL files a refund as "refunded", so only one that failed or hasn't landed is left out. */
const refundLanded = (p: RawGhlPayment) => !/^(failed|pending)$/i.test(p.status ?? "");
/** A name to show. Some contacts and Zoom guests are named by their email or phone, and neither leaves the server. */
export const safeName = (n: string | null | undefined): string | null => { const s = n?.trim(); return s && !s.includes("@") && s.replace(/\D/g, "").length < 7 ? s : null; };
const isOff = (status: string | null) => /cancel|invalid/i.test(status ?? "");

const held = (r: RawCall) => r.outcome === "showed" || r.outcome === "no_show";
const MONEY = [["cash_collected", "collected"], ["contract_value", "contract value"]] as const;
/** What a Sales Call says happened, in words. */
const resultOf = (r: RawCall) => [held(r) ? r.outcome!.replace("_", "-") : "", r.disposition ? `"${r.disposition.replace(/_/g, " ")}"` : "", ...MONEY.map(([k, w]) => (r[k] ? `${usd(r[k])} ${w}` : ""))].filter(Boolean).join(", ");
/**
 * Gives one record's result to another, filling only what that one doesn't say. When they disagree the first keeps its own, and what
 * was not taken comes back in words so it can be listed.
 */
function give(from: RawCall, to: RawCall): { gave: boolean; lost: string } {
  const clash = (held(from) && held(to) && from.outcome !== to.outcome) || (!!from.disposition && !!to.disposition && from.disposition !== to.disposition);
  if (clash) return { gave: false, lost: resultOf(from) };
  const lost: string[] = [];
  let gave = false;
  if (held(from) && !held(to)) { to.outcome = from.outcome; gave = true; }
  if (from.disposition && !to.disposition) { to.disposition = from.disposition; gave = true; }
  for (const [k, w] of MONEY) {
    if (!from[k] || from[k] === to[k]) continue;
    if (to[k]) lost.push(`${usd(from[k])} ${w}`); else { to[k] = from[k]; gave = true; }
  }
  if (gave) to.call_type = from.call_type ?? to.call_type;
  return { gave, lost: lost.join(", ") };
}

/**
 * A result filed on a time that hadn't come yet belongs to the call that did happen: the same booking's latest earlier time. GHL moves
 * the booking, the closer files the call they just had, and the result lands on the new time. Returns the calls with each result on the
 * time it happened, the ids whose result was moved, and in words any result that couldn't be placed. A recording or result copied onto the
 * new time stays with the earlier call after the new time passes too. Two records for one time are one call.
 */
export function settle(rows: RawCall[]): { rows: RawCall[]; movedFrom: Map<string, string>; movedTo: Map<string, string>; unplaced: Map<string, string>; doubles: Array<{ row: RawCall; lost: string }> } {
  const movedFrom = new Map<string, string>(), movedTo = new Map<string, string>(), unplaced = new Map<string, string>(), doubles: Array<{ row: RawCall; lost: string }> = [];
  const byAppt = new Map<string, RawCall[]>();
  for (const r of rows) push(byAppt, r.appointment_id, { ...r });
  const out: RawCall[] = [];
  const weight = (r: RawCall) => (r.disposition ? 4 : 0) + (held(r) ? 2 : r.outcome && r.outcome !== "scheduled" ? 1 : 0);
  for (const list of byAppt.values()) {
    const bySlot = new Map<number, RawCall>();
    for (const r of [...list].sort((a, b) => weight(b) - weight(a))) {
      const k = +r.slot_at!, first = bySlot.get(k);
      if (first) doubles.push({ row: r, lost: give(r, first).lost }); else bySlot.set(k, r);
    }
    const slots = [...bySlot.values()].sort((a, b) => +a.slot_at! - +b.slot_at!);
    for (const r of slots) {
      const early = !!r.updated_at && +r.updated_at < +r.slot_at! - HOUR;
      // GHL copies the old call's recording and result onto the new time, so the same recording twice is the earlier call's
      const twin = slots.find((s) => +s.slot_at! < +r.slot_at! && !!r.recording_url && s.recording_url === r.recording_url && !!r.duration_min && s.duration_min === r.duration_min);
      if (!early && !twin) continue;
      const before = slots.filter((s) => s !== r && +s.slot_at! < +r.slot_at! && +s.slot_at! <= +r.updated_at!), last = before.at(-1);
      // a result with no "showed" of its own says nothing about a time that was called off, so it goes to the last one that wasn't
      const real = twin ?? (held(r) ? last : before.filter((s) => s.outcome !== "cancelled" && s.outcome !== "rescheduled").at(-1) ?? last);
      const says = resultOf(r);
      if (says && (early || (!held(r) && r.disposition === twin!.disposition))) {
        const { gave, lost } = real ? give(r, real) : { gave: false, lost: says };
        if (real && gave) movedTo.set(real.id, r.id);
        if (real && !lost && (gave || held(r))) movedFrom.set(r.id, real.id);
        if (lost) unplaced.set(r.id, lost);
        Object.assign(r, { outcome: held(r) ? null : r.outcome, disposition: null, cash_collected: null, contract_value: null });
      }
      if (real) { real.recording_url ??= r.recording_url; real.duration_min ??= r.duration_min; }
      Object.assign(r, { recording_url: null, duration_min: null });
    }
    out.push(...slots);
  }
  return { rows: out, movedFrom, movedTo, unplaced, doubles };
}

export function buildModel(raw: Raw, o: { now: Date; readAt: string | null; eventWindowDays: number; start: string; left?: ReadonlyArray<string> }): Model {
  const now = +o.now, today = dayOf(now), left = o.left ?? LEFT_TEAM, team = new Set(raw.team);
  const leftOut: LeftOut[] = [], flags: Flag[] = [];

  // ── People: one id per person, whatever contacts, emails or registrations they have ──
  const contacts = new Map(raw.contacts.map((c) => [c.contact_id, c]));
  const records: Contactish[] = [
    ...raw.regs.map((r) => ({ key: `r:${r.id}`, contactId: r.contact_id, name: r.full_name, email: r.email, phone: r.phone })),
    ...raw.appts.map((a) => { const c = a.contact_id ? contacts.get(a.contact_id) : undefined; return { key: `a:${a.id}`, contactId: a.contact_id, name: c?.full_name ?? null, email: a.email ?? c?.email ?? null, phone: c?.phone ?? null }; }),
    ...raw.contacts.map((c) => ({ key: `c:${c.contact_id}`, contactId: c.contact_id, name: c.full_name, email: c.email, phone: c.phone })),
    ...raw.calls.filter((c) => c.contact_id).map((c) => ({ key: `s:${c.id}`, contactId: c.contact_id, name: null, email: null, phone: null })),
  ];
  const group = groupPeople(records), gone = new Set(raw.gone);
  const groupOfContact = new Map<string, string>(), groupsOfEmail = new Map<string, Set<string>>(), idsOf = new Map<string, Set<string>>(), nameOf = new Map<string, string>();
  for (const r of records) {
    const g = group.get(r.key)!, e = normEmail(r.email);
    if (r.contactId) { groupOfContact.set(r.contactId, g); idsOf.set(g, (idsOf.get(g) ?? new Set()).add(r.contactId)); }
    if (e) groupsOfEmail.set(e, (groupsOfEmail.get(e) ?? new Set()).add(g));
    const name = safeName(r.name);
    if (name && !nameOf.has(g)) nameOf.set(g, name);
  }
  // the contact a person's calls are on is the one to open; one GHL no longer has, only when there is no other
  const onCalls = new Set(raw.calls.map((c) => c.contact_id)), onPays = new Set(raw.ghlPayments.map((p) => p.contact_id));
  const mainOf = new Map<string, string>();
  for (const [g, ids] of idsOf) {
    mainOf.set(g, [...ids].sort((a, b) => Number(gone.has(a)) - Number(gone.has(b)) || Number(onCalls.has(b)) - Number(onCalls.has(a)) || Number(onPays.has(b)) - Number(onPays.has(a)) || (a < b ? -1 : 1))[0]!);
  }
  const pid = (g: string) => mainOf.get(g) ?? g.replace(/^[a-z]:/, "reg-");
  const people: Record<string, PersonInfo> = {};
  const nobody = (name: string, contactId: string | null): PersonInfo => ({ name, contactId, source: "No registration", campaign: NO_CAMPAIGN });
  const know = (g: string): string => {
    const id = pid(g), c = mainOf.get(g);
    people[id] ??= nobody(nameOf.get(g) ?? "No name", c && !gone.has(c) ? c : null);
    return id;
  };
  const isTeam = (g: string) => [...(idsOf.get(g) ?? [])].some((id) => { const c = contacts.get(id); return !!c && isTestOrTeam(c.email, c.full_name, team); });

  // ── Registrants: one row per person, with every registration ──
  const booked = new Set(raw.appts.map((a) => group.get(`a:${a.id}`)!));
  const regsOf = new Map<string, RawReg[]>();
  let noReach = 0;
  for (const r of raw.regs) { if (gaveContact(r)) push(regsOf, group.get(`r:${r.id}`)!, r); else noReach++; }
  const leads: Lead[] = [];
  for (const [g, rs] of regsOf) {
    rs.sort((a, b) => +a.created_at - +b.created_at);
    const id = know(g), first = cameFrom(rs[0]!);
    Object.assign(people[id]!, { source: first.source, campaign: first.campaign });
    leads.push({
      id: `lead:${id}`, personId: id, booked: booked.has(g),
      regs: rs.map((r) => ({ at: +r.created_at, day: dayOf(r.created_at), session: r.session_at ? dayOf(r.session_at) : null, ...cameFrom(r) })),
    });
  }
  leads.sort((a, b) => a.regs[0]!.at - b.regs[0]!.at);
  if (noReach) leftOut.push({ kind: "Registration", id: "no-reach", name: `${noReach} registrations`, day: null, reason: "No name, or no email and no phone" });

  // ── Calls ──
  const flag = (r: { id: string; personId: string | null; day: string; closer: string | null }, what: string, fix: string) => { flags.push({ id: r.id, personId: r.personId, day: r.day, closer: r.closer, what, fix }); };
  const nameFor = (contactId: string | null) => safeName(contactId ? contacts.get(contactId)?.full_name : null) ?? "No name";
  const usable: RawCall[] = [];
  for (const r of raw.calls) {
    const skip = (reason: string) => { leftOut.push({ kind: "Sales Call", id: r.id, name: nameFor(r.contact_id), day: r.slot_at ? dayOf(r.slot_at) : null, reason }); };
    if (!r.slot_at) { skip("No call time on the record"); continue; }
    if (!r.contact_id) { skip("No contact on the record"); continue; }
    if (isTeam(groupOfContact.get(r.contact_id)!)) { skip("Test or team"); continue; }
    usable.push(r);
  }
  const { rows, movedFrom, movedTo, unplaced, doubles } = settle(usable);
  for (const { row: d, lost } of doubles) leftOut.push({ kind: "Sales Call", id: d.id, name: nameFor(d.contact_id), day: dayOf(d.slot_at!), reason: `Second record for the same call${lost ? `. It also says ${lost}, which isn't counted` : ""}` });
  const callsFrom = rows.filter((r) => r.outcome && r.outcome !== "scheduled" && +r.slot_at! <= now).map((r) => dayOf(r.slot_at!)).sort()[0] ?? null;
  const appts = new Map(raw.appts.map((a) => [a.id, a])), slotOf = new Map(rows.map((r) => [r.id, +r.slot_at!]));
  const ticketsOf = new Map<string, number[]>();
  for (const t of raw.tickets) { const g = groupOfContact.get(t.contact_id); push(ticketsOf, g ? pid(g) : t.contact_id, +t.paid_at); }
  const windowMs = o.eventWindowDays * DAY;
  const eventAt = (personId: string, at: number) => (ticketsOf.get(personId) ?? []).some((t) => t <= at && at - t <= windowMs);
  const zoomOf = new Map<string, RawZoomCall[]>();
  for (const z of raw.zoomCalls) push(zoomOf, z.appointment_id, z);
  const timesOf = new Map<string, number[]>();
  for (const r of rows) push(timesOf, r.appointment_id, +r.slot_at!);
  /** A meeting on the booking's link belongs to the booking's nearest time, within the 3 hours the rest of the app allows. */
  const isAt = (z: RawZoomCall, r: RawCall) => {
    const off = (t: number) => Math.abs(+z.start_at - t), mine = off(+r.slot_at!);
    return mine <= CALL_MATCH_MS && timesOf.get(r.appointment_id)!.every((t) => mine <= off(t));
  };
  const sawProspect = (r: RawCall): boolean | null => {
    const near = (zoomOf.get(r.appointment_id) ?? []).filter((z) => isAt(z, r)).flatMap((z) => {
      const there = z.who.filter((w) => isProspect(w, (e, n) => isTestOrTeam(e, n, team)));
      const held = there.some((w) => Number(w.minutes ?? 0) >= HELD_MINUTES);
      return !held && there.length ? [] : [held]; // someone there only briefly says nothing either way
    });
    return near.length ? near.some(Boolean) : null;
  };

  type Full = Call & { raw: RawCall; bookedAt: number };
  const calls: Full[] = [];
  for (const r of rows) {
    const at = +r.slot_at!, day = dayOf(at), a = appts.get(r.appointment_id);
    if (callsFrom && day < callsFrom) { leftOut.push({ kind: "Sales Call", id: r.id, name: nameFor(r.contact_id), day, reason: `Before results were logged (from ${words(callsFrom)})` }); continue; }
    const personId = know(groupOfContact.get(r.contact_id!)!), who = closerOf(r.closer, a?.host_user_id ?? null, raw.roster);
    const bookedAt = +(a?.booked_at ?? r.created_at ?? r.slot_at!);
    const c: Full = {
      id: r.id, personId, at, day, closer: who.key, type: eventAt(personId, bookedAt) ? "event" : "welcome",
      status: OUTCOME[r.outcome ?? ""] ?? (at > now ? "upcoming" : "unlogged"), followUp: r.call_type === "follow_up",
      disposition: r.disposition, closed: r.disposition === "closed_won", value: r.contract_value || null, later: false, raw: r, bookedAt,
    };
    calls.push(c);
    const zoom = at <= now ? sawProspect(r) : null;
    // GHL's calendar keeps one mark per booking, so it only speaks for the time the booking is on now
    const mark = a && at <= now && Math.abs(+a.start_at - at) <= HOUR / 2 ? OUTCOME[(a.appointment_status ?? "").replace("noshow", "no_show")] : undefined;
    const proof = zoom ? "Zoom shows the prospect there" : r.recording_url ? "there's a recording" : (r.duration_min ?? 0) > 0 ? "it has a call length" : r.disposition ? `its result says "${r.disposition.replace(/_/g, " ")}"` : mark === "showed" ? "GHL's calendar says they showed" : null;
    if (c.status === "unlogged") flag(c, proof ? `No outcome logged, but ${proof}` : "No outcome logged", "Log the outcome on the Sales Call");
    if (c.status === "rescheduled" && proof) flag(c, `Marked rescheduled, but ${proof}`, "If the call happened, mark it showed");
    if (zoom === false && c.status === "showed") flag(c, "Marked showed, but Zoom saw only the team", "Check the recording, then fix the outcome if nobody came");
    if (zoom === true && c.status === "noshow") flag(c, "Marked no-show, but Zoom shows the prospect there", "Check the recording, then fix the outcome");
    if (mark && ((mark === "showed" && (c.status === "cancelled" || (c.status === "noshow" && zoom !== true))) || (mark === "noshow" && (c.status === "cancelled" || (c.status === "showed" && zoom !== false)))))
      flag(c, `Marked ${{ cancelled: "cancelled", noshow: "no-show", showed: "showed" }[c.status as "cancelled"]}, but GHL's calendar says ${mark === "showed" ? "they showed" : "no-show"}`, "Check which is right, then fix the other");
    if (c.closed && c.status !== "showed") flag(c, "Marked closed, but not marked showed", "Fix the outcome or the disposition");
    if (c.status === "showed" && !c.disposition) flag(c, "Showed, but no result logged", "Set the disposition");
    if (movedTo.has(c.id)) flag(c, `Result was filed on the call's new time, ${words(dayOf(slotOf.get(movedTo.get(c.id)!)!))}. Counted here, on the day it happened`, "Move the result to this Sales Call");
    if (movedFrom.has(c.id)) flag(c, "Result was filed before this time came. Counted on the earlier call", "Clear the result on this Sales Call");
    if (unplaced.has(c.id)) flag(c, `Result filed before its time came: ${unplaced.get(c.id)}. Not counted`, "Put the right result on the call that happened, and clear it here");
    if (who.inferred) flag(c, "No closer on the call. Counted for whoever hosts the booking", "Set the closer");
    else if (!who.key) flag(c, "No closer on the call", "Set the closer");
    if (!a) flag(c, "Its booking isn't in GHL's calendars any more", "Check whether the call was moved or deleted");
    else if (!a.welcome) flag(c, "Booked on a calendar that isn't a Leap Welcome Call", "Check that it belongs here");
  }
  calls.sort((a, b) => a.at - b.at);
  const callsBy = new Map<string, Full[]>();
  for (const c of calls) push(callsBy, c.personId, c);
  const liveAppts = new Map<string, RawAppt[]>();
  for (const a of raw.appts) if (!isOff(a.appointment_status)) push(liveAppts, pid(group.get(`a:${a.id}`)!), a);
  for (const [personId, cs] of callsBy) for (const c of cs) {
    c.followUp ||= cs.some((x) => x.at < c.at && x.status === "showed");
    // people also move to an earlier time: a call booked after this one is the new one even when it comes before it
    c.later = cs.some((x) => x !== c && (x.at > c.at || (x.bookedAt > c.bookedAt && x.at > x.bookedAt && x.raw.appointment_id !== c.raw.appointment_id)))
      || (liveAppts.get(personId) ?? []).some((a) => +a.start_at > c.at);
    if (c.status === "rescheduled" && !c.later) flag(c, "Marked rescheduled, but there's no new call", "Book the new call, or change the outcome");
  }
  const ahead = [...callsBy.keys()].filter((id) => (liveAppts.get(id) ?? []).some((a) => a.welcome && +a.start_at > now));
  if (callsFrom) {
    const have = new Set(raw.calls.map((c) => c.appointment_id));
    for (const a of raw.appts) {
      if (!a.welcome || have.has(a.id) || isOff(a.appointment_status) || dayOf(a.start_at) < callsFrom || +a.start_at > now) continue;
      const g = group.get(`a:${a.id}`)!;
      if (isTeam(g)) continue;
      flag({ id: `booking:${a.id}`, personId: know(g), day: dayOf(a.start_at), closer: closerOf(null, a.host_user_id, raw.roster).key }, "Booked, but there's no Sales Call for it. Not counted", "Make the Sales Call, or cancel the booking");
    }
  }

  // ── Payments ──
  const whopRefunds = new Set(raw.ghlPayments.filter((p) => p.processor === "whop" && isRefund(p) && refundLanded(p) && !p.excluded && p.occurred_at).map((p) => p.transaction_id));
  const linked = new Map(raw.ghlPayments.filter((p) => p.transaction_id && p.contact_id && !isRefund(p)).map((p) => [p.transaction_id!, p]));
  // what a product sells for, so a part refund doesn't make it a small sale
  const productOf = (w: RawWhop) => w.product_id ?? w.product_title ?? w.id, productMax = new Map<string, number>();
  for (const w of raw.whop) if (w.status === "paid" && !w.excluded) productMax.set(productOf(w), Math.max(productMax.get(productOf(w)) ?? 0, w.total));
  type Pay = Payment & { weak: boolean; matched: boolean; high: boolean; txn: string | null; processor: string; refund: boolean };
  const buyers = new Map<string, string>(); // an email nobody in GHL has: its payments are one person, known by the first of them
  const whose = (contactId: string | null, email: string | null, id: string): { personId: string; weak: boolean; matched: boolean; team: boolean } => {
    const g = contactId ? groupOfContact.get(contactId) : undefined;
    if (g) return { personId: know(g), weak: false, matched: true, team: isTeam(g) };
    if (contactId) { people[contactId] ??= nobody("No name", contactId); return { personId: contactId, weak: false, matched: true, team: false }; }
    const e = normEmail(email), gs = e ? [...(groupsOfEmail.get(e) ?? [])] : [];
    if (gs.length) { const best = gs.find((x) => callsBy.has(pid(x))) ?? gs[0]!; return { personId: know(best), weak: true, matched: true, team: isTeam(best) }; }
    const key = e ?? id, p = buyers.get(key) ?? `buyer-${id}`;
    buyers.set(key, p);
    people[p] ??= nobody("Not in GHL", null);
    return { personId: p, weak: false, matched: false, team: isTestOrTeam(email, null, team) };
  };
  const all: Pay[] = [], pending: Pay[] = [];
  const VIA: Record<string, string> = { shopify: "Shop Pay", stripe: "Stripe" };
  const skipPay = (id: string, personId: string, at: number | null, reason: string) => { leftOut.push({ kind: "Payment", id, name: people[personId]?.name ?? "No name", day: at ? dayOf(at) : null, reason }); };
  for (const w of raw.whop) {
    if (w.status !== "paid" && w.status !== "pending") continue; // attempts that never went through: counted below
    const link = linked.get(w.id), who = whose(link?.contact_id ?? null, w.email, w.id), at = +(w.paid_at ?? w.created_at);
    if (w.excluded) { skipPay(w.id, who.personId, at, "On the dashboard's list of test charges"); continue; }
    if (who.team) { skipPay(w.id, who.personId, at, "Test or team"); continue; }
    const dated = whopRefunds.has(w.id), amount = w.total - (dated ? 0 : w.refunded);
    const high = /\b4m\b|mastermind|ignite/i.test(w.product_title ?? "") || (productMax.get(productOf(w)) ?? 0) >= HIGH_TICKET;
    const p: Pay = {
      id: w.id, personId: who.personId, at, day: dayOf(at), amount, closer: null, type: "welcome", via: "Whop",
      deposit: link?.type === "deposit" || /\bdeposit\b/i.test(w.product_title ?? ""), weak: who.weak, matched: who.matched, high, txn: w.id, processor: "whop", refund: false,
    };
    if (w.status === "pending") { pending.push(p); continue; }
    if (amount <= 0) { skipPay(w.id, who.personId, at, "Fully refunded"); continue; }
    all.push(p);
    if (w.refunded > 0 && !dated) flag(p, `${usd(w.refunded)} was refunded. Taken off the day it was paid`, "Whop doesn't say when it was refunded");
  }
  const attempts = raw.whop.filter((w) => w.status !== "paid" && w.status !== "pending").length;
  if (attempts) leftOut.push({ kind: "Payment", id: "attempts", name: `${attempts} Whop attempts`, day: null, reason: "Never went through" });
  for (const p of raw.ghlPayments) {
    const refund = isRefund(p), processor = (p.processor ?? "").toLowerCase();
    if (processor === "whop" && !refund) continue; // the same payment is read from Whop itself
    const who = whose(p.contact_id, null, p.id), at = p.occurred_at ? +p.occurred_at : null;
    if (p.excluded) { skipPay(p.id, who.personId, at, "Marked excluded in GHL"); continue; }
    if (processor !== "whop" && !VIA[processor]) { skipPay(p.id, who.personId, at, `Filed under ${p.processor || "no processor"}, so it can be a copy of a Whop payment`); continue; }
    if (!at) { skipPay(p.id, who.personId, null, "No payment date"); continue; }
    if (who.team) { skipPay(p.id, who.personId, at, "Test or team"); continue; }
    const row: Pay = {
      id: p.id, personId: who.personId, at, day: dayOf(at), amount: refund ? -Math.abs(p.amount) : p.amount, closer: null, type: "welcome",
      via: VIA[processor] ?? "Whop", deposit: p.type === "deposit", weak: false, matched: who.matched, high: p.amount >= HIGH_TICKET, txn: p.transaction_id, processor, refund,
    };
    if (p.status === "pending") { if (!refund) pending.push(row); }
    else if (refund ? !refundLanded(p) : p.status !== "succeeded") skipPay(p.id, who.personId, at, p.status ? `Payment status is ${p.status}` : "No payment status");
    else all.push(row);
  }
  all.sort((a, b) => a.at - b.at);
  const closedBy = new Set(calls.filter((c) => c.closed).map((c) => c.personId));
  const bought = all.filter((p) => !p.refund).filter((p) => {
    // a small Whop payment is only high ticket when it's a deposit: a closed buyer can buy the $97 there too
    if (p.high || (closedBy.has(p.personId) && (p.processor !== "whop" || p.deposit))) return true;
    if (closedBy.has(p.personId)) {
      skipPay(p.id, p.personId, p.at, "Under $1,000 on Whop, and not marked as a deposit");
      flag(p, `${usd(p.amount)} payment not counted: it's under $1,000 on Whop and isn't marked as a deposit`, "If it's part of a high-ticket sale, set its type to deposit in GHL");
      return false;
    }
    skipPay(p.id, p.personId, p.at, "Under $1,000, and the buyer has no closed Sales Call");
    flag(p, `${usd(p.amount)} payment not counted: it's under $1,000 and the buyer has no closed Sales Call`, "If it's part of a high-ticket sale, file the Sales Call");
    return false;
  });
  // a refund only comes off when what it refunds was counted: by its payment id (GHL can put an "r" in front), else that buyer's payments there
  const counted = new Set(bought.map((p) => p.id)), byTxn = new Map(all.filter((p) => !p.refund && p.txn).map((p) => [`${p.processor}:${p.txn}`, p]));
  const back = all.filter((p) => p.refund).filter((p) => {
    const of = byTxn.get(`${p.processor}:${p.txn}`) ?? byTxn.get(`${p.processor}:${(p.txn ?? "").replace(/^r/, "")}`);
    if (of ? counted.has(of.id) : bought.some((b) => b.personId === p.personId && b.processor === p.processor && b.at <= p.at)) return true;
    skipPay(p.id, p.personId, p.at, "Refund of a payment that isn't counted");
    return false;
  });
  const payments = [...bought, ...back].sort((a, b) => a.at - b.at);
  const paysBy = new Map<string, Pay[]>();
  for (const p of payments) push(paysBy, p.personId, p);

  // ── Sales: one sale filed on several calls is one close, dated by the first ──
  const sales: Sale[] = [], salesBy = new Map<string, Sale[]>();
  for (const [personId, cs] of callsBy) {
    let last: Sale | null = null;
    for (const c of cs.filter((x) => x.closed)) {
      const from: Sale | null = last;
      if (from && c.at - from.at <= ONE_SALE && !(paysBy.get(personId) ?? []).some((p) => p.amount > 0 && p.at > from.at && p.at < c.at)) {
        from.value = Math.max(from.value ?? 0, c.value ?? 0) || null;
        flag(c, `Closed again within 30 days with no payment in between. Counted once, on ${words(from.day)}`, "Keep closed won on one Sales Call");
        continue;
      }
      last = { id: `sale:${c.id}`, personId, at: c.at, day: c.day, closer: c.closer, type: c.type, value: c.value, callId: c.id, daysToClose: spanDays(cs[0]!.day, c.day) };
      sales.push(last);
      push(salesBy, personId, last);
    }
  }
  sales.sort((a, b) => a.at - b.at);

  // ── Credit each payment: the sale it belongs to, else the latest attended call by then, else nobody ──
  const ghlDays = raw.ghlPayments.flatMap((p) => (p.occurred_at ? [dayOf(p.occurred_at)] : [])).sort(), paysFull = ghlDays[0] ?? all[0]?.day ?? null;
  const listed = new Set<string>();
  for (const p of [...payments, ...pending]) {
    const by = (s: { at: number }) => s.at <= p.at + 6 * HOUR;
    const mine = salesBy.get(p.personId) ?? [], cs = callsBy.get(p.personId) ?? [];
    const credit = mine.filter(by).pop() ?? mine[0] ?? cs.filter((c) => c.status === "showed" && by(c)).pop();
    p.closer = credit?.closer ?? null;
    const call = credit ?? cs.filter(by).pop() ?? cs[0];
    p.type = call ? call.type : eventAt(p.personId, paysBy.get(p.personId)?.[0]?.at ?? p.at) ? "event" : "welcome";
    // before GHL kept payment records there were no Sales Calls either, so those payments can't be checked against one
    if (listed.has(p.personId) || !paysFull || p.day < paysFull) continue;
    listed.add(p.personId);
    if (!p.matched) flag(p, "Paid, but nobody in GHL has the buyer's email", "Link the payment to the right contact");
    else if (!cs.length) flag(p, p.type === "event" ? "Paid after a 3-day event ticket, but has no Sales Call. Its cash is left out of return on ad spend" : "Paid, but has no Sales Call", "File the Sales Call, or link the payment to the right contact");
    else if (!mine.length) flag(p, "Paid, but no call is marked closed won", "Set the disposition on the call it closed on");
    if (p.weak) flag(p, "Payment matched to this person by email only", "Check the payment is linked to the right contact in GHL");
  }
  for (const s of sales) {
    const got = (paysBy.get(s.personId) ?? []).reduce((t, p) => t + p.amount, 0), one = salesBy.get(s.personId)!.length === 1;
    const said = callsBy.get(s.personId)!.filter((c) => c.closed).reduce((t, c) => Math.max(t, c.raw.cash_collected ?? 0), 0);
    if (!s.value) flag(s, "Closed with no contract value", "Set Contract Value on the Sales Call");
    if (!got) flag(s, "Closed, but no payment is on record", "Check the payment landed, and file it in GHL if it did");
    else if (said && one && Math.abs(said - got) >= 1) flag(s, `Sales Call says ${usd(said)} collected, payments say ${usd(got)}`, "Fix Cash Collected on the Sales Call. This page counts the payments");
    if (s.value && one && got > s.value + 1) flag(s, `Paid ${usd(got)}, more than the ${usd(s.value)} contract value`, "Check Contract Value on the Sales Call");
  }

  // ── Webinars, by their Pacific day ──
  const byDay = new Map<string, Webinar>();
  const web = (day: string): Webinar => { const w = byDay.get(day) ?? { id: `web:${day}`, day, at: null, by: null, attended: null, sales: null, cash: null }; byDay.set(day, w); return w; };
  for (const r of raw.regs) if (r.session_at && +r.session_at <= now) { const w = web(dayOf(r.session_at)); w.at = Math.min(w.at ?? Infinity, +r.session_at); }
  const attendees: Attendee[] = raw.attendees.map((a, i) => {
    const day = dayOf(a.session_at), g = a.contact_id ? groupOfContact.get(a.contact_id) : undefined, w = web(day);
    w.by = "zoom"; w.attended = (w.attended ?? 0) + 1; w.at ??= +a.session_at;
    return { id: `att:${i}`, personId: g ? know(g) : null, name: g ? null : safeName(a.name) ?? "Joined without a name", day, stayed: a.stayed };
  });
  for (const s of raw.sheet) {
    if (s.show_ups === null && s.sales === null) continue;
    const w = web(s.day);
    if (!w.by && s.show_ups !== null) { w.by = "sheet"; w.attended = s.show_ups; }
    w.sales = s.sales; w.cash = s.cash;
  }
  const webinars = [...byDay.values()].filter((w) => w.day >= o.start && w.day <= today).sort((a, b) => (a.day < b.day ? -1 : 1));

  // ── Ads ──
  const spend: Spend[] = raw.spend.filter((s) => s.day >= o.start).map((s) => ({ id: `ad:${s.day}:${s.campaign_id}`, day: s.day, campaign: s.campaign ?? NO_CAMPAIGN, spend: s.spend, views: s.views })).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  if (raw.olderSpendDays) leftOut.push({ kind: "Ad spend", id: "older-spend", name: `${raw.olderSpendDays} days`, day: null, reason: `Typed on the team's sheet before ${words(o.start)}, when nothing else was tracked` });

  // ── Two people who might be one: same name, nothing else in common. Listed, never merged. ──
  const sameName = new Map<string, string[]>();
  for (const id of new Set([...callsBy.keys(), ...paysBy.keys()])) { const n = normName(people[id]!.name); if (n && n !== "no name" && n !== "not in ghl") push(sameName, n, id); }
  for (const ids of sameName.values()) if (ids.length > 1) {
    const c = callsBy.get(ids[0]!)?.[0] ?? paysBy.get(ids[0]!)![0]!;
    flag({ id: `same:${ids[0]}`, personId: ids[0]!, day: c.day, closer: c.closer }, `Same name on ${ids.length} contacts, counted as ${ids.length} people`, "Merge them in GHL if they are one person");
  }
  for (const [id, cs] of callsBy) if (!people[id]!.contactId) flag(cs[0]!, "Contact was deleted or merged in GHL", "Check whether this person is also listed under a newer contact");
  flags.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));

  const from: Model["from"] = { calls: callsFrom, payments: all[0]?.day ?? null, leads: leads[0]?.regs[0]!.day ?? null, spend: spend[0]?.day ?? null, webinars: webinars[0]?.day ?? null };
  const used = new Set<string | null>([...calls, ...payments, ...pending, ...leads, ...flags, ...attendees].map((r) => r.personId));
  for (const id of Object.keys(people)) if (!used.has(id)) delete people[id];
  const plain = ({ weak: _w, matched: _m, high: _h, txn: _t, processor: _p, refund: _r, ...p }: Pay): Payment => p;
  return {
    now, today, readAt: o.readAt, trackedFrom: Object.values(from).filter((d): d is string => !!d).sort()[0] ?? o.start, from, full: { ...from, payments: paysFull },
    closers: raw.roster.map((c) => ({ key: c.key, name: c.name, left: left.includes(c.key) })), people, ahead,
    calls: calls.map(({ raw: _r, bookedAt: _b, ...c }) => c), payments: payments.map(plain), pending: pending.map(plain), sales, leads, attendees, webinars, spend, flags, leftOut,
    read: { calls: raw.calls.length, payments: raw.whop.length + raw.ghlPayments.length, contacts: raw.contacts.length, registrations: raw.regs.length, appointments: raw.appts.length },
  };
}
