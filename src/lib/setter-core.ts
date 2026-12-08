// The setter report's rules (James's ask, 2026-12-08; Jay's metrics and targets). Pure: setter.ts reads the store and GHL, this decides.
//
// Daniel works webinar leads in three segments, each on James's 10-day cadence:
//   pre_webinar       everyone who registers, from registering until the session starts (the goal: get them to show up)
//   no_show           registrants who missed their session, from an hour after it ends
//   attended_no_book  registrants who attended and had not booked a call an hour after it ended (Tyler, 2026-12-08: "they didn't
//                     book a call on the webinar, maybe 1 hour after the webinar")
// Someone with a call already booked for after the session is nobody's setter lead, so they enter neither post-webinar segment.
// Nothing is logged by hand. A touch is a call or text a person on the team made from GHL (GHL's message history names the user; a
// workflow's text names none, and the registration reminders are workflow texts, so they never count). A response is a text back or a
// call that connected. "Positive" is the one judgement: the Last Outcome Daniel picks on the contact after a conversation.

export const SETTER_FROM = new Date("2026-12-01T08:00:00Z");   // registrations from Dec 1 (Pacific) on: the cadence's baseline weeks
export const CADENCE_DAYS = 10;                                // James: day 0 to day 10
export const BOOK_GRACE_MIN = 60;                              // Tyler: booked within an hour of the webinar = booked on the webinar
export const WEBINAR_LENGTH_MIN = 120;                         // when Zoom has no leave times for the session
export const CONNECTED_CALL_S = 30;                            // a call of 30s or more reached a person (shorter: voicemail or hang-up)
export const SALE_DAYS = 30;                                   // a sale counts for the segment within 30 days of entering it
/** Jim's v6 GHL fields and the engine's dial cadence field (TRC contact field ids). */
export const FIELDS = { attendance: "RzUb7vwDjQnUKYVoH8eC", sessionStart: "sQ3aeYpnN73B5oNHt2vT", lastOutcome: "rlEcwU499RWkMsDeiKtj" } as const;
/** Last Outcome values that mean a positive conversation. */
export const POSITIVE_OUTCOMES: ReadonlySet<string> = new Set(["Connected Callback Set", "Booked"]);
/** v6's attendance values are matched to its session only within this much of the registration's session. */
const SESSION_MATCH_MS = 3 * 3_600_000;

export type Segment = "pre_webinar" | "no_show" | "attended_no_book";
export const SEGMENTS: ReadonlyArray<Segment> = ["pre_webinar", "no_show", "attended_no_book"];
/** The GHL tag each segment's open leads carry: what Daniel's smart lists and the dial cadence read. */
export const SEGMENT_TAG: Record<Segment, string> = {
  pre_webinar: "setter-pre-webinar", no_show: "setter-no-show", attended_no_book: "setter-attended-no-booking",
};
export const SEGMENT_LABEL: Record<Segment, string> = {
  pre_webinar: "Pre-webinar registrants", no_show: "Webinar no-shows", attended_no_book: "Attended, didn't book",
};

export type Registration = { contactId: string | null; email: string | null; createdAt: Date; sessionAt: Date | null };
export type ContactFields = { attendance: string | null; sessionStart: Date | null; lastOutcome: string | null };
export type Appointment = { contactId: string | null; email: string | null; bookedAt: Date | null; startAt: Date };
export type Message = { contactId: string; channel: "call" | "sms"; direction: string; source: string | null; userId: string | null; status: string | null; durationS: number | null; at: Date };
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
};

export type Attendance = "attended" | "no_show" | "unknown";

export type Episode = {
  person: string;
  contactId: string | null;
  email: string | null;
  segment: Segment;
  sessionAt: Date;
  enteredAt: Date;
  /** The cadence ends here: touches and bookings after it are not this segment's. */
  endsAt: Date;
  /** The first call booked in the window (null: none yet). */
  bookedAt: Date | null;
};

export type Episodes = {
  episodes: Episode[];
  /** Sessions past their settle time with no Zoom report and no v6 value: their registrants are in no post-webinar segment yet. */
  unknownAttendance: number;
  /** Registrations with no session (the form gave none). */
  noSession: number;
};

const iso = (d: Date) => d.toISOString();
const MIN = 60_000, DAY = 86_400_000;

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
export function attendance(r: Registration, sessionAt: Date, inp: Pick<Inputs, "zoomAttended" | "zoomSessions" | "fields">): Attendance {
  const f = r.contactId ? inp.fields.get(r.contactId) : undefined;
  const v6For = f?.sessionStart && Math.abs(f.sessionStart.getTime() - sessionAt.getTime()) <= SESSION_MATCH_MS ? f.attendance?.toLowerCase() : null;
  if (v6For === "attended") return "attended";
  const k = iso(sessionAt);
  if ((r.contactId && inp.zoomAttended.has(`c:${r.contactId}|${k}`)) || (r.email && inp.zoomAttended.has(`e:${r.email.toLowerCase()}|${k}`))) return "attended";
  if (v6For === "no-show" || v6For === "no show") return "no_show";
  if (inp.zoomSessions.has(k)) return "no_show";
  return "unknown";
}

function samePerson(a: { contactId: string | null; email: string | null }, b: { contactId: string | null; email: string | null }) {
  return (!!a.contactId && a.contactId === b.contactId) || (!!a.email && !!b.email && a.email.toLowerCase() === b.email.toLowerCase());
}

/** Every segment entry from the registrations: one per person, segment and session. */
export function buildEpisodes(inp: Inputs): Episodes {
  const out = new Map<string, Episode>();
  let unknownAttendance = 0, noSession = 0;
  const byPerson = new Map<string, Appointment[]>();
  const apptsFor = (r: { contactId: string | null; email: string | null }) => {
    const key = r.contactId ?? r.email?.toLowerCase() ?? "";
    let list = byPerson.get(key);
    if (!list) { list = inp.appointments.filter((a) => samePerson(a, r)); byPerson.set(key, list); }
    return list;
  };
  const firstBooking = (r: Registration, from: Date, to: Date) => {
    const t = apptsFor(r).map((a) => a.bookedAt).filter((d): d is Date => !!d && d >= from && d <= to).sort((a, b) => +a - +b);
    return t[0] ?? null;
  };

  for (const r of inp.registrations) {
    if (r.createdAt < SETTER_FROM) continue;
    const person = r.contactId ?? (r.email ? `email:${r.email.toLowerCase()}` : null);
    if (!person) continue;
    if (!r.sessionAt) { noSession++; continue; }
    const add = (e: Episode) => { const k = `${person}|${e.segment}|${iso(e.sessionAt)}`; if (!out.has(k)) out.set(k, e); };
    const base = { person, contactId: r.contactId, email: r.email?.toLowerCase() ?? null, sessionAt: r.sessionAt };

    if (r.createdAt < r.sessionAt) {
      add({ ...base, segment: "pre_webinar", enteredAt: r.createdAt, endsAt: r.sessionAt, bookedAt: firstBooking(r, r.createdAt, r.sessionAt) });
    }
    const end = sessionEnd(r.sessionAt, inp.zoomSessions);
    const entered = new Date(end.getTime() + BOOK_GRACE_MIN * MIN);
    if (inp.now < entered) continue;
    // a call already booked by then, for the session or after it: they booked, nobody chases them
    const booked = apptsFor(r).some((a) => a.bookedAt && a.bookedAt <= entered && a.startAt >= new Date(r.sessionAt!.getTime() - DAY));
    if (booked) continue;
    const seen = attendance(r, r.sessionAt, inp);
    if (seen === "unknown") { unknownAttendance++; continue; }
    const endsAt = new Date(entered.getTime() + CADENCE_DAYS * DAY);
    add({ ...base, segment: seen === "attended" ? "attended_no_book" : "no_show", enteredAt: entered, endsAt, bookedAt: firstBooking(r, entered, endsAt) });
  }
  return { episodes: [...out.values()], unknownAttendance, noSession };
}

/** Whether a call reached a person. */
export const connected = (m: Message) => m.channel === "call" && m.status === "completed" && (m.durationS ?? 0) >= CONNECTED_CALL_S;

export type Touches = { calls: number; texts: number; connected: boolean; texted: boolean; called: boolean; textedBack: boolean };

/** What the team did with one lead in one segment's window, and whether the lead answered. */
export function touches(e: Episode, messages: ReadonlyArray<Message>, team: ReadonlySet<string>): Touches {
  const to = e.bookedAt && e.bookedAt < e.endsAt ? e.bookedAt : e.endsAt;
  const mine = messages.filter((m) => m.contactId === e.contactId && m.at >= e.enteredAt && m.at <= to);
  // A workflow's text can carry a user id too (GHL sends some "as" Tiffany), so the source has to say a person sent it.
  const human = mine.filter((m) => m.direction === "outbound" && m.source !== "workflow" && m.userId && team.has(m.userId));
  const calls = human.filter((m) => m.channel === "call").length;
  const texts = human.filter((m) => m.channel === "sms").length;
  return {
    calls, texts, called: calls > 0, texted: texts > 0,
    // a response is to the team's outreach: a reply to a reminder text, or a call nobody on the team made, is not one
    connected: calls > 0 && mine.some(connected),
    textedBack: texts > 0 && mine.some((m) => m.channel === "sms" && m.direction === "inbound"),
  };
}

export type SegmentNumbers = {
  segment: Segment;
  leads: number;
  open: number;               // still inside their window: their numbers can still move
  showed: number | null;      // pre-webinar only: attended their session
  contacted: number;
  called: number;
  texted: number;
  calls: number;
  texts: number;
  connected: number;
  textedBack: number;
  responded: number;
  positive: number;
  booked: number;
  respondersBooked: number;
  sales: number;
  revenue: number;
  cash: number;
};

/** One segment's numbers for the leads that entered it in [from, to). */
export function segmentNumbers(seg: Segment, eps: ReadonlyArray<Episode>, ctx: {
  now: Date; messages: ReadonlyArray<Message>; team: ReadonlySet<string>; fields: ReadonlyMap<string, ContactFields>; sales: ReadonlyArray<Sale>;
  showedFor?: (e: Episode) => boolean;
}): SegmentNumbers {
  const n: SegmentNumbers = {
    segment: seg, leads: 0, open: 0, showed: seg === "pre_webinar" ? 0 : null, contacted: 0, called: 0, texted: 0, calls: 0, texts: 0,
    connected: 0, textedBack: 0, responded: 0, positive: 0, booked: 0, respondersBooked: 0, sales: 0, revenue: 0, cash: 0,
  };
  for (const e of eps) {
    n.leads++;
    if (ctx.now < e.endsAt && !e.bookedAt) n.open++;
    if (n.showed !== null && ctx.showedFor?.(e)) n.showed++;
    const t = touches(e, ctx.messages, ctx.team);
    n.calls += t.calls; n.texts += t.texts;
    if (t.called) n.called++;
    if (t.texted) n.texted++;
    const contacted = t.called || t.texted;
    if (contacted) n.contacted++;
    if (t.connected) n.connected++;
    if (t.textedBack) n.textedBack++;
    const responded = t.connected || t.textedBack;
    if (responded) n.responded++;
    const outcome = e.contactId ? ctx.fields.get(e.contactId)?.lastOutcome : null;
    if (contacted && outcome && POSITIVE_OUTCOMES.has(outcome)) n.positive++;
    if (e.bookedAt) { n.booked++; if (responded) n.respondersBooked++; }
    const saleTo = new Date(e.enteredAt.getTime() + SALE_DAYS * DAY);
    for (const s of ctx.sales) {
      if (s.at < e.enteredAt || s.at > saleTo || !samePerson(s, e)) continue;
      n.sales++; n.revenue += s.revenue; n.cash += s.cash;
    }
  }
  return n;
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

/** The tags GHL should carry now: each open, unbooked lead's segment tag. */
export function desiredTags(eps: ReadonlyArray<Episode>, now: Date): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const e of eps) {
    if (!e.contactId || e.bookedAt || now < e.enteredAt || now >= e.endsAt) continue;
    let s = out.get(e.contactId);
    if (!s) out.set(e.contactId, (s = new Set()));
    s.add(SEGMENT_TAG[e.segment]);
  }
  return out;
}
