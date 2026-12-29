// The part of welcome-status.ts that doesn't touch GHL, so the tests can run it.
import type postgres from "postgres";

/** What decided a call (welcome_calls.attended_by): the Sales Call, Zoom, or no Zoom meeting opened at all. */
export type Evidence = "sales_call" | "zoom" | "no_meeting";

/**
 * The GHL status to write for one "confirmed" call from the show rate's own verdict (welcome_calls.attended and the evidence
 * behind it). Nothing when the evidence says nothing, or when it is GHL's own mark (already set: never overwritten). Pure, for the tests.
 */
export function markFor(e: { attended: boolean | null; attended_by: string | null }): { status: "showed" | "noshow"; evidence: Evidence } | null {
  if (e.attended === null || (e.attended_by !== "sales_call" && e.attended_by !== "zoom" && e.attended_by !== "no_meeting")) return null;
  return { status: e.attended ? "showed" : "noshow", evidence: e.attended_by };
}

/** Before WELCOME_STATUS_FROM is set, the dry run lists calls from this day on: the Zoom webhook's first full month. */
export const DRY_RUN_FROM = new Date("2026-11-01T07:00:00Z");   // 2026-11-01 00:00 PDT

/**
 * The first welcome call the dashboard may mark, from the WELCOME_STATUS_FROM setting (an ISO date or time). Tyler, 2026-12-07: mark
 * "from today forward", so calls before the go-live keep GHL's status and no GHL no-show workflow fires on an old lead. Live writes
 * need the setting: without it a live run would reach back to the dry run's start, so it stops instead. Pure, for the tests.
 */
export function markFrom(raw: string | null | undefined, live: boolean): { from: Date } | { error: string } {
  const v = raw?.trim();
  if (!v) return live ? { error: "WELCOME_STATUS_FROM is not set: live marking needs the first day to mark" } : { from: DRY_RUN_FROM };
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return { error: `WELCOME_STATUS_FROM is not a date: ${v}` };
  return { from: d };
}

export type CallToMark = { id: string; start_at: Date; email: string | null; attended: boolean | null; attended_by: string | null };

/**
 * Past welcome calls still "confirmed" in GHL that this dashboard hasn't marked, by the show rate's own rule (welcome_calls, migration
 * 028). Each call once, not each booking once: GHL keeps the same booking when it moves, and sets it back to confirmed, so a mark made
 * before the booking's current time was for an earlier call. A mark made after it was for this call, and a person who set that back to
 * confirmed is never overruled.
 */
export const callsToMark = (sql: postgres.Sql, from: Date, settleHours: number) => sql<CallToMark[]>`
  select x.id, x.start_at, x.email_key as email, x.attended, x.attended_by
  from trc.welcome_calls x
  where x.current_slot and x.appointment_status = 'confirmed'
    and x.start_at >= ${from} and x.start_at < now() - make_interval(hours => ${settleHours})
    and not exists (select 1 from trc.welcome_status_writes w where w.appointment_id = x.id and w.written_at >= x.start_at)
  order by x.start_at`;

/** What was written to GHL. One row per booking, the newest mark: an older one was for a time the booking no longer has. */
export const recordMark = (sql: postgres.Sql | postgres.TransactionSql, m: { appointment_id: string; status: "showed" | "noshow"; evidence: Evidence }) => sql`
  insert into trc.welcome_status_writes (appointment_id, status, evidence) values (${m.appointment_id}, ${m.status}, ${m.evidence})
  on conflict (appointment_id) do update set status = excluded.status, evidence = excluded.evidence, written_at = now()`;

/** Whether the booking is still on GHL's calendar at the time the dashboard read. Pure, for the tests. */
export const stillAt = (events: Array<{ id: string; startTime: string; deleted?: boolean }>, id: string, startAt: Date): boolean =>
  events.some((e) => e.id === id && !e.deleted && new Date(e.startTime).getTime() === startAt.getTime());
