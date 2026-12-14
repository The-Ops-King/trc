// The setter report's rules (James's ask, 2026-12-08; Jay's metrics and targets). Pure: setter.ts reads the store and GHL, this decides.
//
// The setters (Daniel, and Nick) work webinar leads in three segments, each on James's 10-day cadence:
//   pre_webinar       everyone who registers for a session, from registering until the session starts (the goal: get them to show up)
//   no_show           registrants who missed their session, from an hour after it ends
//   attended_no_book  registrants who attended and had not booked a call an hour after it ended (Tyler, 2026-12-08: "they didn't
//                     book a call on the webinar, maybe 1 hour after the webinar")
// Someone with a call already booked for after the session is nobody's setter lead, so they enter neither post-webinar segment.
// A person is in one segment at a time: a lead's window ends when the same person's next one starts (a re-registration).
// Nothing is logged by hand. A touch is a call or text a person on the team made from GHL (GHL's message history names the user and the
// source; a workflow's text is not a touch even when GHL sends it "as" someone). A response is a text back, or a connected call, after
// the team's first touch. "Positive" is the one judgement: the Last Outcome the setter picks on the contact after a conversation.

import { laWallTimeToUtc } from "./session.ts";

export const SETTER_FROM = new Date("2026-12-01T08:00:00Z");   // sessions from Dec 1 (Pacific) on: the cadence's baseline weeks
export const CADENCE_DAYS = 10;                                // James: day 0 to day 10 (to the end of day 10, Pacific)
export const BOOK_GRACE_MIN = 60;                              // Tyler: booked within an hour of the webinar = booked on the webinar
export const WEBINAR_LENGTH_MIN = 120;                         // when Zoom has no leave times for the session
export const CONNECTED_CALL_S = 30;                            // a call of 30s or more reached a person (shorter: voicemail or hang-up)
export const DIAL_COLLAPSE_MIN = 15;                           // a redial within 15 minutes is the same attempt (double-dial)
export const SALE_DAYS = 30;                                   // a sale counts for the segment within 30 days of entering it
/**
 * Jim's v6 GHL fields, the engine's dial cadence fields, and Setter Session At (TRC contact field ids). Setter Session At is ours: the
 * session a pre-webinar lead signed up for, as an ISO time, written before their tag so the engine's Setter cadence can call the
 * morning of the webinar.
 */
export const FIELDS = {
  attendance: "RzUb7vwDjQnUKYVoH8eC", sessionStart: "sQ3aeYpnN73B5oNHt2vT", lastOutcome: "rlEcwU499RWkMsDeiKtj",
  nextCallDue: "NgnnUlEX79DoZ0sDB13G", entryReason: "8jSKsu61K3Encsw4oJIb", setterSessionAt: "uUanmS2UfTda9u3rRA1i",
} as const;
/** Last Outcome options (GHL's labels, exactly) that mean a positive conversation. */
export const POSITIVE_OUTCOMES: ReadonlyArray<string> = ["Connected, Callback Set", "Booked"];
/** Last Outcome options that end the lead (Not Interested, DQ, Do Not Call). */
/** Entry Reason values the engine's Setter cadence writes (D405); any other reason is the Leap dial cadence's. */
export const SETTER_REASONS: ReadonlyArray<string> = ["Pre-webinar", "Webinar no-show", "Attended, no booking"];
export const LOST_OUTCOMES: ReadonlyArray<string> = ["Connected, Not Interested", "Financial DQ", "Do Not Call"];
/** A Last Outcome compared on its letters alone, so "Connected Callback Set" and "Connected, Callback Set" are one option. */
const outcomeKey = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z]/g, "");
export const isPositiveOutcome = (s: string | null | undefined) => !!s && POSITIVE_OUTCOMES.some((o) => outcomeKey(o) === outcomeKey(s));
export const isLostOutcome = (s: string | null | undefined) => !!s && LOST_OUTCOMES.some((o) => outcomeKey(o) === outcomeKey(s));
/** GHL tags that mean the person already bought: they are nobody's setter lead (the Leap dial cadence and delivery own them). */
export const CUSTOMER_TAG = /^(leap-buyer|stat-customer|pay-paid-full|purchased\b.*)$/i;
/** GHL tags that mean the phone can't be reached. */
export const UNREACHABLE_TAG = /number invalid|invalid number|undeliverable/i;
/** A text back that only opts out is not a response. */
export const OPT_OUT = /^\s*(stop|stop all|stopall|unsubscribe|cancel|end|quit|opt[\s-]?out|remove( me)?)\s*[.!]*\s*$/i;
/** v6's attendance values are matched to its session only within this much of the registration's session. */
const SESSION_MATCH_MS = 3 * 3_600_000;

export type Segment = "pre_webinar" | "no_show" | "attended_no_book";
export const SEGMENTS: ReadonlyArray<Segment> = ["pre_webinar", "no_show", "attended_no_book"];
/** The GHL tag each segment's open leads carry: what the setters' smart lists and the dial cadence read. */
export const SEGMENT_TAG: Record<Segment, string> = {
  pre_webinar: "setter-pre-webinar", no_show: "setter-no-show", attended_no_book: "setter-attended-no-booking",
};
export const SEGMENT_LABEL: Record<Segment, string> = {
  pre_webinar: "Pre-webinar registrants", no_show: "Webinar no-shows", attended_no_book: "Attended, didn't book",
};

export type Registration = { contactId: string | null; email: string | null; createdAt: Date; sessionAt: Date | null };
export type ContactFields = {
  attendance: string | null; sessionStart: Date | null; lastOutcome: string | null;
  /** DND, no phone, or GHL tagged the number invalid. */
  unreachable?: boolean;
  /** Already a customer by their GHL tags (CUSTOMER_TAGS): a setter doesn't work them. */
  customer?: boolean;
  /** Next Call Due (the engine's cadence sets it when a call is due, clears it after the dial): yyyy-MM-dd, or null. */
  nextCallDue?: string | null;
  /** Entry Reason: which dial cycle the contact is in (Setter cadence: Pre-webinar / Webinar no-show / Attended, no booking). */
  entryReason?: string | null;
  /** Setter Session At as GHL holds it (ISO), so it is only written when it changes. */
  setterSessionAt?: string | null;
  /** The contact's script version tags (script-<segment>-<version>). */
  scriptTags?: ReadonlyArray<string>;
};
export type Appointment = {
  contactId: string | null; email: string | null; bookedAt: Date | null; startAt: Date; status?: string | null;
  /** Whether the call happened (the dashboard's show rule: GHL's mark, the Sales Call, Zoom); null = not known yet. */
  showed?: boolean | null;
  /** The Sales Call's disposition for this slot, when one was filed. */
  disposition?: string | null;
};
export type Message = {
  contactId: string; channel: "call" | "sms"; direction: string; source: string | null; userId: string | null; status: string | null;
  durationS: number | null; at: Date; optOut?: boolean;
};
export type Sale = { contactId: string | null; email: string | null; at: Date; revenue: number; cash: number };

export type Inputs = {
  now: Date;
  registrations: Registration[];
  /** The dashboard's Zoom match: "c:<contactId>|<session iso>" and "e:<email>|<session iso>" for each attendee it matched. */
  zoomAttended: ReadonlySet<string>;
  /** Sessions (iso) Zoom reported attendees for, with when the last attendee left. */
  zoomSessions: ReadonlyMap<string, Date | null>;
  fields: ReadonlyMap<string, ContactFields>;
  appointments: Appointment[];
  /** Closed sales (high ticket): someone who bought before a window would start is not a lead. */
  sales?: ReadonlyArray<Sale>;
};

export type Attendance = "attended" | "no_show" | "unknown";

export type Episode = {
  person: string;
  contactId: string | null;
  email: string | null;
  segment: Segment;
  sessionAt: Date;
  enteredAt: Date;
  /** Touches count from here: the session's end for the post-webinar segments (the hour before entering is the setter's too). */
  touchFrom: Date;
  /** The window ends here (end of day 10 Pacific, the session start for pre-webinar, or the person's next window). */
  endsAt: Date;
  /** The first call booked in the window (null: none yet). */
  bookedAt: Date | null;
  /** That booking. */
  booking?: Appointment | null;
  /** DND or no phone in GHL: nobody can call or text them, so they are not judged and not tagged. */
  unreachable: boolean;
};

/** One session's registrants (people) and what became of them. */
export type SessionTally = {
  sessionAt: Date; registrants: number; attended: number; noShow: number; unknown: number;
  /** Not sorted yet (the hour after the webinar hasn't passed); attendedSoFar is who is already known to have been there. */
  pending: number; attendedSoFar: number;
  /** Registrants who are already customers or had a call booked: in no setter segment. */
  notLeads: number;
};

export type Episodes = {
  episodes: Episode[];
  sessions: SessionTally[];
  /** Registrations with no session (the form gave none). */
  noSession: number;
};

const iso = (d: Date) => d.toISOString();
const MIN = 60_000, DAY = 86_400_000;
const LA = "America/Los_Angeles";

/** The end of the Pacific day `days` after `d` (the instant the next day starts). */
export function endOfLaDay(d: Date, days: number): Date {
  const [y, m, dd] = new Intl.DateTimeFormat("en-CA", { timeZone: LA, year: "numeric", month: "2-digit", day: "2-digit" }).format(d).split("-").map(Number) as [number, number, number];
  return laWallTimeToUtc(y, m - 1, dd + days + 1, 0, 0);
}

/** A GHL custom field value as a date: epoch ms (number or digits) or a date string; null when it is neither. */
export function fieldDate(v: unknown): Date | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : /^\d{10,13}$/.test(String(v).trim()) ? Number(String(v).trim()) : NaN;
  const d = Number.isFinite(n) ? new Date(n < 1e12 ? n * 1000 : n) : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function fieldText(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = (Array.isArray(v) ? v.join(", ") : String(v)).trim();
  return s || null;
}

/** When a session ended: the last attendee leaving (Zoom), else the advertised start plus the usual length. */
export function sessionEnd(sessionAt: Date, zoomSessions: ReadonlyMap<string, Date | null>): Date {
  const left = zoomSessions.get(iso(sessionAt));
  const fallback = new Date(sessionAt.getTime() + WEBINAR_LENGTH_MIN * MIN);
  // a leave time hours after the start is someone who left the room open, not the webinar's length
  return left && left > sessionAt && left.getTime() - sessionAt.getTime() <= 4 * 3_600_000 ? left : fallback;
}

/**
 * Whether a registrant attended their session. v6 (Jim's GHL workflows, from Zoom registration) when its value is for this session;
 * otherwise the dashboard's Zoom match. No-show only on evidence: v6 says so, or Zoom reported the session and they were not in it.
 */
export function attendance(r: { contactId: string | null; email: string | null }, sessionAt: Date, inp: Pick<Inputs, "zoomAttended" | "zoomSessions" | "fields">): Attendance {
  const f = r.contactId ? inp.fields.get(r.contactId) : undefined;
  const v6For = f?.sessionStart && Math.abs(f.sessionStart.getTime() - sessionAt.getTime()) <= SESSION_MATCH_MS ? f.attendance?.toLowerCase() : null;
  if (v6For === "attended") return "attended";
  const k = iso(sessionAt);
  if ((r.contactId && inp.zoomAttended.has(`c:${r.contactId}|${k}`)) || (r.email && inp.zoomAttended.has(`e:${r.email.toLowerCase()}|${k}`))) return "attended";
  if (v6For === "no-show" || v6For === "no show") return "no_show";
  if (inp.zoomSessions.has(k)) return "no_show";
  return "unknown";
}

export function samePerson(a: { contactId: string | null; email: string | null }, b: { contactId: string | null; email: string | null }) {
  return (!!a.contactId && a.contactId === b.contactId) || (!!a.email && !!b.email && a.email.toLowerCase() === b.email.toLowerCase());
}

const liveAppt = (a: Appointment) => !a.status || !["cancelled", "canceled", "invalid"].includes(a.status.toLowerCase());

/** Every segment entry from the registrations: one per person and session, each person in one window at a time. */
export function buildEpisodes(inp: Inputs): Episodes {
  let noSession = 0;
  const appts = inp.appointments.filter(liveAppt);
  const byPerson = new Map<string, Appointment[]>();
  const apptsFor = (r: { contactId: string | null; email: string | null }, key: string) => {
    let list = byPerson.get(key);
    if (!list) { list = appts.filter((a) => samePerson(a, r)); byPerson.set(key, list); }
    return list;
  };

  // one registration per person and session: the earliest
  const regs = new Map<string, Registration & { person: string; sessionAt: Date }>();
  for (const r of inp.registrations) {
    // by email first: two GHL contacts with one email are one person (one window, one tag on the first registration's contact)
    const person = r.email ? `email:${r.email.toLowerCase()}` : r.contactId;
    if (!person) continue;
    if (!r.sessionAt) { noSession++; continue; }
    if (r.sessionAt < SETTER_FROM) continue;
    const k = `${person}|${iso(r.sessionAt)}`;
    const had = regs.get(k);
    if (!had || r.createdAt < had.createdAt) regs.set(k, { ...r, person, sessionAt: r.sessionAt });
  }

  const tallies = new Map<string, SessionTally>();
  const episodes: Episode[] = [];
  for (const r of regs.values()) {
    const key = iso(r.sessionAt);
    let t = tallies.get(key);
    if (!t) tallies.set(key, (t = { sessionAt: r.sessionAt, registrants: 0, attended: 0, noShow: 0, unknown: 0, pending: 0, attendedSoFar: 0, notLeads: 0 }));
    t.registrants++;
    const list = apptsFor(r, r.person);
    const firstBooking = (from: Date, to: Date) =>
      list.map((a) => a.bookedAt).filter((d): d is Date => !!d && d >= from && d < to).sort((a, b) => +a - +b)[0] ?? null;
    const f = r.contactId ? inp.fields.get(r.contactId) : undefined;
    const unreachable = !!f?.unreachable;
    const boughtBefore = (at: Date) => !!f?.customer || (inp.sales ?? []).some((x) => samePerson(x, r) && x.at <= at);
    // a call already booked (and not cancelled) for `at` or later: they booked, nobody chases them
    const bookedFor = (at: Date) => list.some((a) => !!a.bookedAt && a.bookedAt <= at && a.startAt >= at);
    const base = { person: r.person, contactId: r.contactId, email: r.email?.toLowerCase() ?? null, sessionAt: r.sessionAt, unreachable };

    let lead = false;
    if (r.createdAt < r.sessionAt) {
      // registered before the report starts: their pre-webinar window starts with it (GHL's calls and texts are read from then)
      const start = r.createdAt < SETTER_FROM ? SETTER_FROM : r.createdAt;
      if (start < r.sessionAt && !boughtBefore(start) && !bookedFor(start)) lead = true;
      if (start < r.sessionAt && lead) episodes.push({ ...base, segment: "pre_webinar", enteredAt: start, touchFrom: start, endsAt: r.sessionAt, bookedAt: null });
    }
    const end = sessionEnd(r.sessionAt, inp.zoomSessions);
    const entered = new Date(end.getTime() + BOOK_GRACE_MIN * MIN);
    const seen = attendance(r, r.sessionAt, inp);
    if (inp.now < entered) {
      t.pending++;
      if (seen === "attended") t.attendedSoFar++;
      if (!lead) t.notLeads++;
      continue;
    }
    if (seen === "attended") t.attended++; else if (seen === "no_show") t.noShow++; else t.unknown++;
    // a call already booked by then, for the session or after it, or already a customer: nobody chases them
    const booked = list.some((a) => a.bookedAt && a.bookedAt <= entered && a.startAt >= new Date(r.sessionAt.getTime() - DAY));
    if (booked || boughtBefore(entered)) { t.notLeads++; continue; }
    if (seen === "unknown") continue;
    episodes.push({ ...base, segment: seen === "attended" ? "attended_no_book" : "no_show", enteredAt: entered, touchFrom: end,
      endsAt: endOfLaDay(entered, CADENCE_DAYS), bookedAt: null });
  }

  // One window per person at a time. Where a person's windows overlap (they registered again), the next session comes first: a
  // pre-webinar window beats a post-webinar one (getting them to the session they signed up for is the job), the earliest session's
  // pre-webinar window beats a later one's, and the newest post-webinar window beats an older one. Each window keeps the first stretch
  // it owns; a window that owns nothing is dropped.
  const rank = (e: Episode) => (e.segment === "pre_webinar" ? [0, +e.sessionAt] : [1, -e.enteredAt]) as [number, number];
  const beats = (a: Episode, b: Episode) => { const x = rank(a), y = rank(b); return x[0] !== y[0] ? x[0] < y[0] : x[1] < y[1]; };
  const kept: Episode[] = [];
  const byWho = new Map<string, Episode[]>();
  for (const e of episodes) { const l = byWho.get(e.person) ?? []; l.push(e); byWho.set(e.person, l); }
  for (const list of byWho.values()) {
    if (list.length === 1) { kept.push(list[0]!); continue; }
    // a post-webinar window never runs past the start of a later session the person signed up for: from there it's that session's lead
    for (const e of list) {
      if (e.segment === "pre_webinar") continue;
      const next = list.filter((x) => x.sessionAt > e.sessionAt).reduce<Date | null>((a, x) => (!a || x.sessionAt < a ? x.sessionAt : a), null);
      if (next && next < e.endsAt) e.endsAt = next;
    }
    const cuts = [...new Set(list.flatMap((e) => [+e.touchFrom, +e.endsAt]))].sort((a, b) => a - b);
    const owned = new Map<Episode, [number, number]>();
    for (let i = 0; i + 1 < cuts.length; i++) {
      const lo = cuts[i]!, hi = cuts[i + 1]!;
      const live = list.filter((e) => +e.touchFrom <= lo && hi <= +e.endsAt);
      if (!live.length) continue;
      const owner = live.reduce((a, b) => (beats(b, a) ? b : a));
      const run = owned.get(owner);
      if (!run) owned.set(owner, [lo, hi]);
      else if (run[1] === lo) run[1] = hi;       // still its first stretch; a later stretch is not its
    }
    for (const [e, [lo, hi]] of owned) {
      if (lo > +e.touchFrom) { e.touchFrom = new Date(lo); if (+e.enteredAt < lo) e.enteredAt = new Date(lo); }
      e.endsAt = new Date(hi);
      if (e.enteredAt < e.endsAt) kept.push(e);
    }
  }
  for (const e of kept) {
    const list = apptsFor(e, e.person);
    e.booking = list.filter((a) => !!a.bookedAt && a.bookedAt >= e.enteredAt && a.bookedAt < e.endsAt).sort((a, b) => +a.bookedAt! - +b.bookedAt!)[0] ?? null;
    e.bookedAt = e.booking?.bookedAt ?? null;
  }
  return { episodes: kept, sessions: [...tallies.values()].sort((a, b) => +a.sessionAt - +b.sessionAt), noSession };
}

/** Whether a call reached a person. */
export const connected = (m: Message) => m.channel === "call" && m.status === "completed" && (m.durationS ?? 0) >= CONNECTED_CALL_S;
/** A call or text a person on the team made (a workflow's never counts, even when GHL sends it "as" someone). */
export const isTeamTouch = (m: Message, team: ReadonlySet<string>) =>
  m.direction === "outbound" && m.source !== "workflow" && !!m.userId && team.has(m.userId);

/** Calls, with redials of the same lead within DIAL_COLLAPSE_MIN folded into one attempt. */
export function collapseDials(calls: ReadonlyArray<Message>): Message[] {
  const out: Message[] = [];
  for (const m of [...calls].sort((a, b) => +a.at - +b.at)) {
    const prev = out[out.length - 1];
    if (prev && prev.contactId === m.contactId && m.at.getTime() - prev.at.getTime() <= DIAL_COLLAPSE_MIN * MIN) {
      if (connected(m) && !connected(prev)) out[out.length - 1] = m;
      continue;
    }
    out.push(m);
  }
  return out;
}

export type Touches = {
  calls: number; texts: number; connected: boolean; texted: boolean; called: boolean;
  /** Texted back after the team texted them (Jay's SMS response). */
  textedBack: boolean;
  /** Texted back after any team touch (counts toward the combined response). */
  replied: boolean;
  firstTouch: Date | null;
};

/** What the team did with one lead in one window, and whether the lead answered after the team reached out. */
export function touches(e: Episode, messages: ReadonlyArray<Message>, team: ReadonlySet<string>): Touches {
  const to = e.bookedAt && e.bookedAt < e.endsAt ? e.bookedAt : e.endsAt;
  const mine = messages.filter((m) => m.contactId === e.contactId && m.at >= e.touchFrom && m.at < to);
  const human = mine.filter((m) => isTeamTouch(m, team));
  const calls = collapseDials(human.filter((m) => m.channel === "call")).length;
  const texts = human.filter((m) => m.channel === "sms").length;
  const firstTouch = human.length ? human.reduce((a, m) => (m.at < a ? m.at : a), human[0]!.at) : null;
  const after = firstTouch ? mine.filter((m) => m.at >= firstTouch) : [];
  // a response answers the team's outreach: a reply to a reminder before anyone reached out, or an opt-out, is not one
  const replied = after.some((m) => m.channel === "sms" && m.direction === "inbound" && !m.optOut);
  return {
    calls, texts, called: calls > 0, texted: texts > 0, firstTouch, replied,
    connected: calls > 0 && after.some(connected),
    textedBack: texts > 0 && replied,
  };
}

/**
 * Which window each sale belongs to: the same person's latest window entered before the sale (within SALE_DAYS) where, before the sale,
 * the team reached them or they booked. A sale with no such window is not the setters'. Closes by the same person within SALE_DAYS of
 * each other are one sale entered twice (or a deposit and its close): kept once, with the larger revenue and cash of the two.
 */
export function creditSales(eps: ReadonlyArray<Episode>, sales: ReadonlyArray<Sale>, workedBefore: (e: Episode, at: Date) => boolean): Map<Episode, Sale[]> {
  const merged: Sale[] = [];
  for (const s of [...sales].sort((a, b) => +a.at - +b.at)) {
    const first = merged.find((c) => samePerson(c, s) && s.at.getTime() - c.at.getTime() <= SALE_DAYS * DAY);
    if (first) { first.revenue = Math.max(first.revenue, s.revenue); first.cash = Math.max(first.cash, s.cash); continue; }
    merged.push({ ...s });
  }
  const out = new Map<Episode, Sale[]>();
  for (const s of merged) {
    const e = eps
      .filter((x) => samePerson(s, x) && x.enteredAt <= s.at && s.at.getTime() - x.enteredAt.getTime() <= SALE_DAYS * DAY && workedBefore(x, s.at))
      .sort((a, b) => +b.enteredAt - +a.enteredAt)[0];
    if (!e) continue;
    const l = out.get(e) ?? [];
    l.push(s);
    out.set(e, l);
  }
  return out;
}

export type SegmentNumbers = {
  segment: Segment | "all";
  leads: number;
  eligible: number;           // leads the setters can reach (not DND, has a phone); every setter number below is over these
  open: number;               // reachable, window still running and not booked: their numbers can still move
  showed: number | null;      // pre-webinar only: attended their session
  contacted: number;
  called: number;
  texted: number;
  calls: number;
  texts: number;
  connected: number;
  textedBack: number;
  responded: number;
  outcomesFiled: number;      // contacted leads with any Last Outcome set
  positive: number;
  booked: number;
  respondersBooked: number;
  sales: number;
  revenue: number;
  cash: number;
};

export type Ctx = {
  now: Date; messages: ReadonlyArray<Message>; team: ReadonlySet<string>; fields: ReadonlyMap<string, ContactFields>;
  credited: ReadonlyMap<Episode, ReadonlyArray<Sale>>;
  showedFor?: (e: Episode) => boolean;
};

/**
 * One segment's numbers for the given windows. With "all", each person counts once (a lead who was in two segments is one lead,
 * contacted if either window was); calls, texts and sales add up, as no two windows of a person overlap.
 */
export function segmentNumbers(seg: Segment | "all", eps: ReadonlyArray<Episode>, ctx: Ctx): SegmentNumbers {
  const n: SegmentNumbers = {
    segment: seg, leads: 0, eligible: 0, open: 0, showed: seg === "pre_webinar" ? 0 : null, contacted: 0, called: 0, texted: 0, calls: 0, texts: 0,
    connected: 0, textedBack: 0, responded: 0, outcomesFiled: 0, positive: 0, booked: 0, respondersBooked: 0, sales: 0, revenue: 0, cash: 0,
  };
  const groups = new Map<string, Episode[]>();
  for (const e of eps) {
    const k = seg === "all" ? e.person : `${e.person}|${e.segment}|${iso(e.sessionAt)}`;
    const l = groups.get(k) ?? [];
    l.push(e);
    groups.set(k, l);
  }
  for (const list of groups.values()) {
    n.leads++;
    if (n.showed !== null && list.some((e) => ctx.showedFor?.(e))) n.showed++;
    let booked = false;
    for (const e of list) {
      booked ||= !!e.bookedAt;
      for (const s of ctx.credited.get(e) ?? []) { n.sales++; n.revenue += s.revenue; n.cash += s.cash; }
    }
    if (booked) n.booked++;
    // DND or no phone: counted as a lead, booking and sale, but left out of everything the setters are judged on
    if (list.every((e) => e.unreachable)) continue;
    n.eligible++;
    if (list.some((e) => ctx.now < e.endsAt && !e.bookedAt)) n.open++;
    let called = false, texted = false, conn = false, back = false, replied = false;
    for (const e of list) {
      if (e.unreachable) continue;
      const t = touches(e, ctx.messages, ctx.team);
      n.calls += t.calls; n.texts += t.texts;
      called ||= t.called; texted ||= t.texted; conn ||= t.connected; back ||= t.textedBack; replied ||= t.replied;
    }
    const contacted = called || texted, responded = conn || replied;
    if (called) n.called++;
    if (texted) n.texted++;
    if (contacted) n.contacted++;
    if (conn) n.connected++;
    if (back) n.textedBack++;
    if (responded) n.responded++;
    const outcome = list[0]!.contactId ? ctx.fields.get(list[0]!.contactId)?.lastOutcome : null;
    if (contacted && outcome) { n.outcomesFiled++; if (isPositiveOutcome(outcome)) n.positive++; }
    if (booked && responded) n.respondersBooked++;
  }
  return n;
}

export type Activity = { userId: string; calls: number; dials: number; connected: number; texts: number; leads: number };

/** What each person on the team did in [from, to), whoever the lead was: calls (redials folded), raw dials, connects, texts, leads touched. */
export function activity(messages: ReadonlyArray<Message>, team: ReadonlySet<string>, from: Date, to: Date): Activity[] {
  const by = new Map<string, Message[]>();
  for (const m of messages) {
    if (m.at < from || m.at >= to || !isTeamTouch(m, team)) continue;
    const l = by.get(m.userId!) ?? [];
    l.push(m);
    by.set(m.userId!, l);
  }
  return [...by].map(([userId, ms]) => {
    const calls = ms.filter((m) => m.channel === "call");
    const attempts = [...new Set(calls.map((m) => m.contactId))].flatMap((c) => collapseDials(calls.filter((m) => m.contactId === c)));
    return {
      userId, dials: calls.length, calls: attempts.length, connected: attempts.filter(connected).length,
      texts: ms.filter((m) => m.channel === "sms").length, leads: new Set(ms.map((m) => m.contactId)).size,
    };
  }).sort((a, b) => b.calls + b.texts - (a.calls + a.texts));
}

/**
 * Outbound dials as the end of day counts them (Tyler, 2026-12-14: "each person once. and make that clear"): the people each team member
 * called from GHL each day, each person once however many times they were dialed. The engine pre-fills the TRC end of day's "Outbound
 * dials" with the same count (engine D415: outbound, a team member's GHL user, not a workflow), so this tab and the EOD read one log one way.
 * Returns userId -> day (dayOf, the LA day) -> people dialed; a week is its days added up (someone called on two days counts on each).
 */
export function peopleDialedByDay(messages: ReadonlyArray<Message>, team: ReadonlySet<string>, from: Date, to: Date, dayOf: (d: Date) => string): Map<string, Map<string, number>> {
  const seen = new Map<string, Map<string, Set<string>>>();
  for (const m of messages) {
    if (m.channel !== "call" || m.at < from || m.at >= to || !isTeamTouch(m, team)) continue;
    const byDay = seen.get(m.userId!) ?? new Map<string, Set<string>>();
    const day = dayOf(m.at), set = byDay.get(day) ?? new Set<string>();
    set.add(m.contactId);
    byDay.set(day, set);
    seen.set(m.userId!, byDay);
  }
  return new Map([...seen].map(([u, byDay]) => [u, new Map([...byDay].map(([d, set]) => [d, set.size]))]));
}

/** Jay's targets (his weekly report, #marketing-and-sales 2026-12-08). [low, high] as fractions; high null = "or more". */
export type Target = { low: number; high: number | null };
export const TARGETS = {
  contacted: { low: 1, high: null },
  touchesPerLead: { low: 5, high: 8 },
  liveConnection: { low: 0.15, high: 0.25 },
  smsResponse: { low: 0.15, high: 0.25 },
  combinedResponse: { low: 0.35, high: null },     // Jay's range is 30-40%; his setter target is 35%+
  positive: { low: 0.15, high: 0.25 },
  respondersBooked: { low: 0.3, high: null },      // range 25-35%; setter target 30%+
  noShowBooked: { low: 0.1, high: null },          // range 5-10%; setter target 10%+
  attendedBooked: { low: 0.2, high: null },        // range 10-20%; setter target 20%+
} satisfies Record<string, Target>;

export const ratio = (a: number, b: number) => (b > 0 ? a / b : null);
export function judge(v: number | null, t: Target): "good" | "low" | null {
  if (v === null) return null;
  return v >= t.low - 1e-9 ? "good" : "low";
}

/** The tags GHL should carry now: each open, unbooked, reachable lead's segment tag (one per person: windows don't overlap). */
export function desiredTags(eps: ReadonlyArray<Episode>, now: Date): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const e of eps) {
    if (!e.contactId || e.unreachable || e.bookedAt || now < e.enteredAt || now >= e.endsAt) continue;
    let s = out.get(e.contactId);
    if (!s) out.set(e.contactId, (s = new Set()));
    s.add(SEGMENT_TAG[e.segment]);
  }
  return out;
}
