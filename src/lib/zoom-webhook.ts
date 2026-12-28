import "server-only";
import type postgres from "postgres";
import { EXTRA_TEAM_EMAILS, EXTRA_TEAM_NAMES, PITCH_MINUTE, WEBINAR_ZOOM_IDS } from "./config";
import { isTestOrTeam } from "./people";
import { CALL_MATCH_MS, callShowed, isBot } from "./call-attendance";
import { nameKey } from "./webinar-match-core";
import { audienceMiddle, isSessionAudience } from "./zoom-audience";
export { eventRow, urlValidationAnswer, zoomSignatureOk } from "./zoom-webhook-core";

// Turning stored Zoom joined/left events into attendance per instance (the webhook itself is in zoom-webhook-core.ts).

/**
 * The attendance rule the rebuild applies. Raise it when the rule changes: every instance rebuilt under an older one is rebuilt again
 * (rebuildDirty), so the numbers already stored follow the new rule. 1 = 2026-12-01: note-taker bots and EXTRA_TEAM_EMAILS are not
 * attendees, and a call showed only when a prospect stayed 5 minutes (call-attendance.ts).
 */
export const ATTENDANCE_RULE = 3;   // 2 = 2026-12-07: the team is left out by full name too (EXTRA_TEAM_NAMES), not only by email
                                    // 3 = 2026-12-28: a Zoom Webinar is a session's only when its audience registered for it (isSessionAudience)

/** The team's emails, lower case: trc.team (the GHL users, synced) and the addresses GHL doesn't have (config.ts). */
async function team(sql: postgres.Sql | postgres.TransactionSql): Promise<Set<string>> {
  return new Set([...(await sql<{ email: string }[]>`select email from trc.team`).map((r) => r.email), ...EXTRA_TEAM_EMAILS]);
}

/** The team's full names (two words or more), squashed: the webinar room gives no email, so a team member there is known by name. */
export async function teamNames(sql: postgres.Sql | postgres.TransactionSql): Promise<Set<string>> {
  const names = [...(await sql<{ name: string | null }[]>`select name from trc.team`).map((r) => r.name), ...EXTRA_TEAM_NAMES];
  return new Set(names.map((n) => nameKey(n)).filter((k) => !!k?.full).map((k) => k!.key));
}

/**
 * A booking's zoom_attended from every Zoom meeting matched to it (callShowed), not only the one just rebuilt: a host who reopens the
 * room alone after the call must not turn a held call into a no-show.
 */
export async function setCallAttendance(sql: postgres.Sql | postgres.TransactionSql, appointmentId: string, teamSet: ReadonlySet<string>): Promise<boolean | null> {
  const rows = await sql<Array<{ uuid: string; name: string | null; email: string | null; minutes: string | number | null }>>`
    select zi.uuid, za.name, za.email, za.minutes
    from trc.zoom_instances zi left join trc.zoom_attendees za on za.instance_uuid = zi.uuid
    where zi.appointment_id = ${appointmentId} and zi.kind = 'onboarding'`;
  const meetings = new Map<string, { attendees: Array<{ name: string | null; email: string | null; minutes: string | number | null }> }>();
  for (const r of rows) {
    const m = meetings.get(r.uuid) ?? { attendees: [] };
    if (r.name !== null || r.email !== null) m.attendees.push({ name: r.name, email: r.email, minutes: r.minutes });
    meetings.set(r.uuid, m);
  }
  const showed = callShowed([...meetings.values()], (e, n) => isTestOrTeam(e, n, teamSet));
  await sql`update trc.appointments set zoom_attended = ${showed} where id = ${appointmentId}`;
  return showed;
}

/** Whether the people in a Zoom Webinar (its events, the team left out) are the ones registered for this session. */
async function registeredFor(sql: postgres.Sql, sessionAt: Date, evs: ReadonlyArray<{ participant_key: string; email: string | null; name: string | null }>): Promise<boolean> {
  const regs = await sql<Array<{ email: string | null; full_name: string | null }>>`select email, full_name from trc.registrations where session_at = ${sessionAt}`;
  const full = (n: string | null) => { const k = nameKey(n); return k?.full ? k.key : null; };
  const audience = [...new Map(evs.map((e) => [e.participant_key, { email: e.email, nameKey: full(e.name) }])).values()];
  return isSessionAudience(audience, {
    emails: new Set(regs.map((r) => r.email?.trim().toLowerCase()).filter((x): x is string => !!x)),
    names: new Set(regs.map((r) => full(r.full_name)).filter((x): x is string => !!x)),
  });
}

/** Webinar start can drift from the advertised time: a Zoom instance belongs to the session starting within this window. */
const MATCH_BEFORE_MS = 30 * 60_000, MATCH_AFTER_MS = 90 * 60_000;

/**
 * Rebuild one instance's attendance from its stored events: each person's first join, last leave and minutes in the room
 * (join/leave pairs, a still-open join closed at the last event seen), then match the instance to a webinar session (the webinar
 * room, by start time) or an onboarding call (by meeting number in the call's Zoom link and start time). Unmatched instances are
 * left alone.
 */
export async function rebuildInstance(sql: postgres.Sql, instanceUuid: string): Promise<"webinar" | "onboarding" | "unmatched"> {
  const evs = await sql<Array<{ id: number; event: string; zoom_type: "meeting" | "webinar"; zoom_id: string; topic: string | null; instance_start: Date | null; participant_key: string; email: string | null; name: string | null; at: Date }>>`
    select id::int as id, event, zoom_type, zoom_id, topic, instance_start, participant_key, email, name, at from trc.zoom_events
    where instance_uuid = ${instanceUuid} order by at, id`;
  if (!evs.length) return "unmatched";
  const through = evs.reduce((m, e) => Math.max(m, e.id), 0);
  const unmatched = async () => {
    await sql.begin(async (tx) => {
      // an earlier rebuild (under an older rule) may have matched it: that match no longer stands
      const [was] = await tx<Array<{ appointment_id: string | null }>>`delete from trc.zoom_instances where uuid = ${instanceUuid} returning appointment_id`;
      if (was?.appointment_id) await setCallAttendance(tx, was.appointment_id, await team(tx));
      await tx`
        insert into trc.zoom_unmatched (instance_uuid, rebuilt_through) values (${instanceUuid}, ${through})
        on conflict (instance_uuid) do update set rebuilt_through = excluded.rebuilt_through, checked_at = now()`;
    });
    return "unmatched" as const;
  };
  const first = evs[0]!;
  const start = first.instance_start ?? evs.reduce((m, e) => (e.at < m ? e.at : m), first.at);
  const lastSeen = evs.at(-1)!.at;

  // which session or call is this? The webinar room (or a Zoom Webinar) is only ever a webinar session; any other meeting only
  // ever an onboarding call.
  const webinarRoom = first.zoom_type === "webinar" || WEBINAR_ZOOM_IDS.includes(first.zoom_id);
  // the host, the team and note-taker bots are not attendees (and test joins are not either): the same rule as every other number
  const teamSet = await team(sql), teamNameSet = await teamNames(sql);
  const isStaff = (e: { email: string | null; name: string | null }) =>
    isTestOrTeam(e.email, e.name, teamSet) || isBot(e.name) || isBot(e.email) || (!!e.name && teamNameSet.has(nameKey(e.name)?.key ?? ""));
  // The room can be open long before the webinar: on Nov 25 Tiffany opened it at 8:50 PT for the 11:00 webinar, and matching on when
  // the room opened found no session. A webinar is found from when its audience came in: the middle of their first joins.
  const matchAt = webinarRoom ? audienceMiddle(evs.filter((e) => !isStaff(e))) ?? start : start;
  const [atTime] = !webinarRoom ? [] : await sql<Array<{ session_at: Date }>>`
    select session_at from trc.registrations
    where session_at between ${new Date(matchAt.getTime() - MATCH_AFTER_MS)} and ${new Date(matchAt.getTime() + MATCH_BEFORE_MS)}
    group by session_at order by abs(extract(epoch from session_at - ${matchAt}::timestamptz)) limit 1`;
  // A Zoom Webinar at a session's time can be another event (the 3-day workshop): it is the session's only when the people in it
  // registered for the session. The Personal Meeting Room gives no emails and is only ever the webinar, so it goes by time alone.
  const session = atTime && first.zoom_type === "webinar" && !(await registeredFor(sql, atTime.session_at, evs.filter((e) => !isStaff(e)))) ? undefined : atTime;
  if (atTime && !session) console.warn(`[zoom] ${first.zoom_id} "${first.topic}" ran at the ${atTime.session_at.toISOString()} webinar's time, but its audience isn't registered for that webinar: not counted as it`);
  const [call] = webinarRoom ? [] : await sql<Array<{ id: string }>>`
    select id from trc.appointments
    where kind = 'onboarding' and meeting_url like ${"%" + first.zoom_id + "%"}
      and start_at between ${new Date(start.getTime() - CALL_MATCH_MS)} and ${new Date(start.getTime() + CALL_MATCH_MS)}
    order by abs(extract(epoch from start_at - ${start}::timestamptz)) limit 1`;
  if (!session && !call) return unmatched();

  const people = new Map<string, { email: string | null; name: string | null; first: number; last: number; ms: number; open: number | null }>();
  for (const e of evs) {
    if (isStaff(e)) continue;
    const p = people.get(e.participant_key) ?? { email: e.email, name: e.name, first: Infinity, last: -Infinity, ms: 0, open: null };
    const t = e.at.getTime();
    if (e.event.endsWith("joined")) { p.first = Math.min(p.first, t); if (p.open === null) p.open = t; }
    else { p.last = Math.max(p.last, t); if (p.open !== null) { p.ms += t - p.open; p.open = null; } }
    p.email ??= e.email; p.name ??= e.name;
    people.set(e.participant_key, p);
  }
  const rows = [...people.entries()].map(([person_key, p]) => {
    const last = p.open !== null ? Math.max(p.last, lastSeen.getTime()) : p.last;
    const ms = p.ms + (p.open !== null ? Math.max(0, lastSeen.getTime() - p.open) : 0);
    return {
      instance_uuid: instanceUuid, person_key, email: p.email, name: p.name,
      first_join_at: Number.isFinite(p.first) ? new Date(p.first) : null,
      last_leave_at: Number.isFinite(last) ? new Date(last) : null,
      minutes: Math.round((ms / 60_000) * 100) / 100,
    };
  });

  await sql.begin(async (tx) => {
    const [prev] = await tx<Array<{ appointment_id: string | null }>>`select appointment_id from trc.zoom_instances where uuid = ${instanceUuid}`;
    const wasCall = prev?.appointment_id ?? null;
    await tx`
      insert into trc.zoom_instances (uuid, zoom_id, zoom_type, kind, topic, start_at, session_at, appointment_id, participants_fetched, rebuilt_through, attendance_rule)
      values (${instanceUuid}, ${first.zoom_id}, ${first.zoom_type}, ${session ? "webinar" : "onboarding"}, ${first.topic}, ${start},
              ${session?.session_at ?? null}, ${call?.id ?? null}, true, ${through}, ${ATTENDANCE_RULE})
      on conflict (uuid) do update set session_at = excluded.session_at, appointment_id = excluded.appointment_id,
        start_at = excluded.start_at, participants_fetched = true, rebuilt_through = excluded.rebuilt_through,
        attendance_rule = excluded.attendance_rule, synced_at = now()`;
    await tx`delete from trc.zoom_unmatched where instance_uuid = ${instanceUuid}`;
    await tx`delete from trc.zoom_attendees where instance_uuid = ${instanceUuid}`;
    if (rows.length) await tx`insert into trc.zoom_attendees ${tx(rows)}`;
    // a prospect stayed: the call showed; only the team or bots: a no-show (callShowed, over every meeting matched to the booking)
    if (call) await setCallAttendance(tx, call.id, teamSet);
    // an earlier rebuild matched this meeting to another booking: that booking no longer has it
    if (wasCall && wasCall !== call?.id) await setCallAttendance(tx, wasCall, teamSet);
  });
  return session ? "webinar" : "onboarding";
}

/** Whether someone was still in the webinar at the pitch (PITCH_MINUTE after the start). */
export const stayedToPitch = (start: Date, lastLeave: Date | null) => !!lastLeave && lastLeave.getTime() >= start.getTime() + PITCH_MINUTE * 60_000;

/**
 * Rebuild every instance with events no rebuild has read yet (trc.zoom_dirty), one after another. Called after the webhook has
 * answered Zoom, before the dashboard reads attendance, and by the daily sync, so attendance is current whichever runs first.
 * Two servers rebuilding the same instance at once read the same events; if their writes clash one fails (logged) and the other's
 * result stands, so no lock is needed.
 */
export async function rebuildDirty(sql: postgres.Sql, limit = 50): Promise<{ rebuilt: number; left: number }> {
  // instances with events no rebuild has read, then instances last rebuilt under an older attendance rule (ATTENDANCE_RULE)
  const dirty = await sql<Array<{ instance_uuid: string }>>`
    (select instance_uuid from trc.zoom_dirty order by last_event_id limit ${limit + 1})
    union
    (select i.uuid from trc.zoom_instances i
     where i.attendance_rule < ${ATTENDANCE_RULE} and exists (select 1 from trc.zoom_events e where e.instance_uuid = i.uuid)
     order by i.start_at limit ${limit + 1})`;
  let rebuilt = 0;
  for (const d of dirty.slice(0, limit)) {
    try { await rebuildInstance(sql, d.instance_uuid); rebuilt++; }
    catch (err) { console.error(`[zoom] rebuild ${d.instance_uuid}: ${err instanceof Error ? err.message : String(err)}`); }
  }
  return { rebuilt, left: Math.max(0, dirty.length - limit) };
}
