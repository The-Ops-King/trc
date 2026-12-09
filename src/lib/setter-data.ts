// The setter report's data from the store, for the page and the tags (setter-core.ts decides). Takes the connection as an argument
// and has no "server-only" import, so setter-data.test.ts runs these exact queries against a test database.
import type postgres from "postgres";
import { buildEpisodes, creditSales, touches, SETTER_FROM, type Appointment, type ContactFields, type Episode, type Episodes, type Inputs, type Message, type Sale } from "./setter-core.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sql = postgres.Sql<any>;
const DAY = 86_400_000;

export type SetterData = Episodes & {
  inputs: Inputs;
  messages: Message[];
  team: Set<string>;
  /** GHL user id → name, for the per-person table. */
  teamNames: Map<string, string>;
  sales: Sale[];
  /** Per session (iso): people Zoom saw in the webinar room, and how many of them were matched to a registrant's contact. */
  zoomJoiners: Map<string, { joined: number; matched: number }>;
  /** Each sale's window (only sales the setters worked: contacted or booked in a window). */
  credited: Map<Episode, Sale[]>;
  /** What the numbers can't see yet. */
  gaps: string[];
  /** Contact id → the person's name (GHL), else their email: the pipeline card's name. */
  names: Map<string, string>;
};

/** Everything the report and the tags read, from the store. */
export async function loadSetter(sql: Sql, now = new Date()): Promise<SetterData> {
  // one query after another: the in-memory store takes one at a time (db-serial.test.ts)
  const regs = await sql<{ contact_id: string | null; email: string | null; created_at: Date; session_at: Date | null }[]>`
      select r.contact_id, r.email, r.created_at, r.session_at from trc.registrations r
      -- scoped by the session, not the registration: someone who registered in November for a Dec 1 session is a Dec 1 lead
      where coalesce(r.session_at, r.created_at) >= ${SETTER_FROM}
        -- a contact GHL no longer has (deleted or merged) is nobody's lead: it can't be called, texted or tagged
        and not exists (select 1 from trc.setter_contact_fields f where f.contact_id = r.contact_id and f.gone)`;
  const attended = await sql<{ contact_id: string | null; email_key: string | null; session_at: Date }[]>`
      select contact_id, email_key, session_at from trc.webinar_people where session_at >= ${SETTER_FROM}`;
  const sessions = await sql<{ session_at: Date; last_leave: Date | null }[]>`
      select zi.session_at, max(za.last_leave_at) as last_leave from trc.zoom_instances zi
      join trc.zoom_attendees za on za.instance_uuid = zi.uuid
      where zi.kind = 'webinar' and zi.participants_fetched and zi.session_at >= ${SETTER_FROM} group by zi.session_at`;
  const fieldsRows = await sql<{ contact_id: string; attendance: string | null; session_start: Date | null; last_outcome: string | null; unreachable: boolean; customer: boolean;
    next_call_due: string | null; setter_session_at: string | null; script_tags: string[]; full_name: string | null; entry_reason: string | null }[]>`
      select contact_id, attendance, session_start, last_outcome, unreachable, customer, next_call_due, setter_session_at, script_tags, full_name, entry_reason
      from trc.setter_contact_fields where not gone`;
  // whether each booked call happened: the welcome call's show rule (onboarding_attribution: GHL's mark, the Sales Call, Zoom), and for
  // a sales call GHL's mark or its Sales Call; the newest disposition filed on it
  const appts = await sql<{ contact_id: string | null; email: string | null; booked_at: Date | null; start_at: Date; status: string | null; showed: boolean | null; disposition: string | null }[]>`
      select a.contact_id, a.email, a.booked_at, a.start_at, a.appointment_status as status,
        case
          when a.kind = 'onboarding' then (select oa.attended from trc.onboarding_attribution oa where oa.id = a.id)
          when a.appointment_status = 'showed' then true
          when a.appointment_status = 'noshow' then false
          when sc.showed then true
          when sc.no_show then false
        end as showed,
        sc.disposition
      from trc.appointments a
      left join lateral (
        select bool_or(s.outcome = 'showed' or s.disposition is not null) as showed, bool_or(s.outcome = 'no_show') as no_show,
          (array_agg(s.disposition order by s.updated_at desc nulls last) filter (where s.disposition is not null))[1] as disposition
        from trc.sales_calls s where s.appointment_id = a.id
      ) sc on true
      where a.kind in ('onboarding', 'sales') and a.start_at >= ${new Date(SETTER_FROM.getTime() - 60 * DAY)}`;
  const msgs = await sql<{ contact_id: string; channel: "call" | "sms"; direction: string; source: string | null; user_id: string | null; status: string | null; duration_s: number | null; at: Date; opt_out: boolean }[]>`
      select contact_id, channel, direction, source, user_id, status, duration_s, at, opt_out from trc.ghl_messages where at >= ${new Date(SETTER_FROM.getTime() - 14 * DAY)}`;
  const team = await sql<{ user_id: string; name: string | null; email: string }[]>`select user_id, name, email from trc.team where user_id is not null`;
  const salesRows = await sql<{ contact_id: string | null; email: string | null; at: Date; revenue: string | null; cash: string | null }[]>`
      select sc.contact_id, coalesce(g.email, a.email) as email, sc.slot_at as at, sc.contract_value as revenue, sc.cash_collected as cash
      from trc.sales_calls sc
      left join trc.ghl_contacts g on g.contact_id = sc.contact_id
      left join trc.appointments a on a.id = sc.appointment_id
      where sc.disposition in ('closed_won', 'deposit') and sc.slot_at >= ${new Date(SETTER_FROM.getTime() - 14 * DAY)}`;
  const state = await sql<{ source: string; cursor: { through?: string } }[]>`select source, cursor from trc.sync_state where source like 'ghl_messages_%'`;
  const zoomAttended = new Set<string>();
  const zoomJoiners = new Map<string, { joined: number; matched: number }>();
  for (const a of attended) {
    const k = a.session_at.toISOString();
    const j = zoomJoiners.get(k) ?? { joined: 0, matched: 0 };
    j.joined++;
    if (a.contact_id || a.email_key) j.matched++;
    zoomJoiners.set(k, j);
    if (a.contact_id) zoomAttended.add(`c:${a.contact_id}|${k}`);
    if (a.email_key) zoomAttended.add(`e:${a.email_key}|${k}`);
  }
  const sales = salesRows.map((s) => ({ contactId: s.contact_id, email: s.email, at: s.at, revenue: Number(s.revenue ?? 0), cash: Number(s.cash ?? 0) }));
  const inputs: Inputs = {
    sales,
    now,
    registrations: regs.map((r) => ({ contactId: r.contact_id, email: r.email, createdAt: r.created_at, sessionAt: r.session_at })),
    zoomAttended,
    zoomSessions: new Map(sessions.map((s) => [s.session_at.toISOString(), s.last_leave])),
    fields: new Map<string, ContactFields>(fieldsRows.map((f) => [f.contact_id, { attendance: f.attendance, sessionStart: f.session_start, lastOutcome: f.last_outcome,
      unreachable: f.unreachable, customer: f.customer, nextCallDue: f.next_call_due, setterSessionAt: f.setter_session_at, scriptTags: f.script_tags ?? [], entryReason: f.entry_reason }])),
    appointments: appts.map((a): Appointment => ({ contactId: a.contact_id, email: a.email, bookedAt: a.booked_at, startAt: a.start_at, status: a.status, showed: a.showed, disposition: a.disposition })),
  };
  const gaps: string[] = [];
  if (state.length < 2) gaps.push("GHL's calls and texts have not been read yet");
  if (!team.length) gaps.push("the team's GHL user ids are not read yet, so no call or text is credited to anyone");
  const unbooked = appts.filter((a) => !a.booked_at && a.start_at >= new Date(now.getTime() - 45 * DAY)).length;
  if (unbooked) gaps.push(`${unbooked} bookings have no booked time yet`);
  const built = buildEpisodes(inputs);
  const messages = msgs.map((m): Message => ({ contactId: m.contact_id, channel: m.channel, direction: m.direction, source: m.source, userId: m.user_id, status: m.status, durationS: m.duration_s, at: m.at, optOut: m.opt_out }));
  const teamIds = new Set(team.map((t) => t.user_id));
  const credited = creditSales(built.episodes, sales, (e, at) => {
    const first = touches(e, messages, teamIds).firstTouch;
    return (!!e.bookedAt && e.bookedAt <= at) || (!!first && first <= at);
  });
  return {
    ...built, inputs, gaps, messages, team: teamIds, sales, credited, zoomJoiners,
    teamNames: new Map(team.map((t) => [t.user_id, t.name?.trim() || t.email])),
    names: new Map([
      ...regs.filter((r) => r.contact_id && r.email).map((r) => [r.contact_id!, r.email!] as [string, string]),
      ...fieldsRows.filter((f) => f.full_name?.trim()).map((f) => [f.contact_id, f.full_name!.trim()] as [string, string]),
    ]),
  };
}

/**
 * The registrants whose contact fields (and DND) the next sync reads, at most `cap`: never read first, because until every registrant
 * is read the segment tags wait (reconcileSetterTags) and re-reads must not crowd them out; then the oldest reads (3 hours, or 24 for
 * a contact GHL refused, which can be temporary).
 */
export async function dueSetterContacts(sql: Sql, recent: Date, cap: number): Promise<Array<{ contact_id: string }>> {
  return sql<{ contact_id: string }[]>`
    select r.contact_id from trc.registrations r
    left join trc.setter_contact_fields f on f.contact_id = r.contact_id
    where r.contact_id is not null and coalesce(r.session_at, r.created_at) >= ${recent}
      and (f.contact_id is null or f.fetched_at < now() - (case when f.gone then interval '24 hours' else interval '3 hours' end))
    group by r.contact_id, f.contact_id, f.fetched_at
    order by (f.contact_id is null) desc, f.fetched_at nulls first, r.contact_id
    limit ${cap}`;
}
