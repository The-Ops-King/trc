// The welcome call's showed / no-show in GHL, filled in by the dashboard (Tyler, 2026-12-01: the show rate "should be coming from
// GHL"; he chose "Auto-fill from Zoom, hosts fix"). GHL's appointment status is the one record of whether a welcome call happened, and
// the show rate reads only it. Nobody marked it after Sep 3, so the dashboard marks it from what it knows: the call's Sales Call
// (the engine's Fathom review or the closer's end of day: showed, a disposition, or no_show for this slot), else Zoom (a prospect
// stayed 5 minutes = showed; only the team and note-taker bots = no-show; call-attendance.ts), else no Zoom meeting opened at all =
// no-show (2026-12-03, Tyler: "no-show means they scheduled a call, and didn't show up"). The rule is the show rate's: this reads
// welcome_calls. A call with no evidence is left for a person.
//
// Only ever confirmed → showed / noshow, never over a status someone set, and each booking at most once (trc.welcome_status_writes),
// so a host's correction in GHL always stands. Writes only when WELCOME_STATUS=live; otherwise a dry run that lists what it would mark.
import type postgres from "postgres";
import * as ghl from "./ghl";
import { markFor, markFrom, type Evidence } from "./welcome-status-core";
export { markFor, markFrom };
/** A call is marked this long after its start: the meeting has ended and Zoom's events have been rebuilt. */
export const SETTLE_HOURS = 3;

export type StatusMark = { appointment_id: string; start_at: Date; email: string | null; status: "showed" | "noshow"; evidence: Evidence };
export type StatusPlan = {
  mode: "dry-run" | "live";
  aborted?: string;
  unmarked: number;            // past welcome calls in scope still "confirmed" in GHL
  toMark: StatusMark[];
  noEvidence: number;          // of those, nothing says either way: left for a person
  written?: number;
  skipped?: Array<{ appointment_id: string; ghl: string | null }>;   // GHL already held another status: theirs stands
  failed?: Array<{ appointment_id: string; error: string }>;
  left?: number;
};

export async function reconcileWelcomeStatus(sql: postgres.Sql, creds: ghl.GhlCreds, opts: { live: boolean; from: string | null | undefined; maxWrites?: number; deadline?: number }): Promise<StatusPlan> {
  const mode = opts.live ? "live" : "dry-run";
  // only calls from the WELCOME_STATUS_FROM setting on are marked (welcome-status-core.ts markFrom)
  const start = markFrom(opts.from, opts.live);
  if ("error" in start) return { mode, aborted: start.error, unmarked: 0, toMark: [], noEvidence: 0 };
  const [state] = await sql<{ appts_done: boolean | null }[]>`
    select (select (cursor->>'backfilled')::boolean from trc.sync_state where source = 'ghl_appointments') as appts_done`;
  if (!state?.appts_done) return { mode, aborted: "the calendars have not been read in full yet", unmarked: 0, toMark: [], noEvidence: 0 };

  // the show rate's own rule (welcome_calls.attended / attended_by, migration 028), read from the view so the two can't differ. Only the
  // booking's current time: a call held before it was moved says nothing about the new one, and marking that showed is what 028 stopped; GHL's own mark is excluded by the "confirmed" filter, since that is what this fills in
  const rows = await sql<Array<{ id: string; start_at: Date; email: string | null; attended: boolean | null; attended_by: string | null }>>`
    select x.id, x.start_at, x.email_key as email, x.attended, x.attended_by
    from trc.welcome_calls x
    where x.current_slot and x.appointment_status = 'confirmed'
      and x.start_at >= ${start.from} and x.start_at < now() - make_interval(hours => ${SETTLE_HOURS})
      and not exists (select 1 from trc.welcome_status_writes w where w.appointment_id = x.id)
    order by x.start_at`;
  const toMark: StatusMark[] = rows.flatMap((r) => {
    const m = markFor(r);
    return m ? [{ appointment_id: r.id, start_at: r.start_at, email: r.email, ...m }] : [];
  });
  const plan: StatusPlan = { mode, unmarked: rows.length, toMark, noEvidence: rows.length - toMark.length };
  if (!opts.live) return plan;

  const cap = opts.maxWrites ?? Infinity;
  let written = 0, done = 0;
  const skipped: NonNullable<StatusPlan["skipped"]> = [], failed: NonNullable<StatusPlan["failed"]> = [];
  for (const m of toMark) {
    if (done >= cap || (opts.deadline && Date.now() > opts.deadline)) break;
    done++;
    try {
      const r = await ghl.setAppointmentStatus(creds, m.appointment_id, m.status);
      if (!r.written) {
        skipped.push({ appointment_id: m.appointment_id, ghl: r.before });
        await sql`update trc.appointments set appointment_status = ${r.before} where id = ${m.appointment_id}`;
        continue;
      }
      await sql.begin(async (tx) => {
        await tx`insert into trc.welcome_status_writes (appointment_id, status, evidence) values (${m.appointment_id}, ${m.status}, ${m.evidence})`;
        await tx`update trc.appointments set appointment_status = ${m.status} where id = ${m.appointment_id}`;
      });
      written++;
    } catch (err) {
      failed.push({ appointment_id: m.appointment_id, error: err instanceof Error ? err.message.slice(0, 160) : String(err) });
    }
  }
  return { ...plan, written, skipped, failed, left: toMark.length - done };
}

/** The plan for the sync log: counts, and the calls it would mark or marked (a few dozen a week). */
export const summarizeStatus = (p: StatusPlan) => ({
  ...p, toMark: p.toMark.length,
  marks: p.toMark.slice(0, 60).map((m) => `${m.start_at.toISOString().slice(0, 16)} ${m.email ?? m.appointment_id} → ${m.status} (${m.evidence})`),
  failures: (p.failed ?? []).slice(0, 5), skipped: (p.skipped ?? []).length,
});
