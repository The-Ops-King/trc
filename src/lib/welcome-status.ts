// The welcome call's showed / no-show in GHL, filled in by the dashboard (Tyler, 2026-12-01: the show rate "should be coming from
// GHL"; he chose "Auto-fill from Zoom, hosts fix"). GHL's appointment status is the one record of whether a welcome call happened, and
// the show rate reads only it. Nobody marked it after Sep 3, so the dashboard marks it from what it knows: the call's Sales Call
// (the engine's Fathom review or the closer's end of day: showed, a disposition, or no_show for this slot), else Zoom (a prospect
// stayed 5 minutes = showed; only the team and note-taker bots = no-show; call-attendance.ts). A call with neither is left for a
// person and counted on the dashboard as not marked.
//
// Only ever confirmed → showed / noshow, never over a status someone set, and each booking at most once (trc.welcome_status_writes),
// so a host's correction in GHL always stands. Writes only when WELCOME_STATUS=live; otherwise a dry run that lists what it would mark.
import type postgres from "postgres";
import * as ghl from "./ghl";
import { markFor } from "./welcome-status-core";
export { markFor };

/** Only calls from this day on are marked (Pacific). Calls before it have no Zoom record (the webhook started Nov 11). */
export const WELCOME_STATUS_FROM = new Date("2026-11-01T07:00:00Z");   // 2026-11-01 00:00 PDT
/** A call is marked this long after its start: the meeting has ended and Zoom's events have been rebuilt. */
export const SETTLE_HOURS = 3;

export type StatusMark = { appointment_id: string; start_at: Date; email: string | null; status: "showed" | "noshow"; evidence: "sales_call" | "zoom" };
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

export async function reconcileWelcomeStatus(sql: postgres.Sql, creds: ghl.GhlCreds, opts: { live: boolean; maxWrites?: number; deadline?: number }): Promise<StatusPlan> {
  const mode = opts.live ? "live" : "dry-run";
  const [state] = await sql<{ appts_done: boolean | null }[]>`
    select (select (cursor->>'backfilled')::boolean from trc.sync_state where source = 'ghl_appointments') as appts_done`;
  if (!state?.appts_done) return { mode, aborted: "the calendars have not been read in full yet", unmarked: 0, toMark: [], noEvidence: 0 };

  // the same Sales Call rule as onboarding_attribution (migration 010), without GHL's own mark, which is what this fills in
  const rows = await sql<Array<{ id: string; start_at: Date; email: string | null; sc_showed: boolean | null; sc_no_show: boolean | null; zoom_attended: boolean | null }>>`
    select a.id, a.start_at, lower(a.email) as email, sc.showed as sc_showed, sc.no_show as sc_no_show, a.zoom_attended
    from trc.appointments a
    left join lateral (
      select bool_or(s.outcome = 'showed' or s.disposition is not null) as showed,
             bool_or(s.outcome = 'no_show' and s.slot_at = a.start_at) as no_show
      from trc.sales_calls s where s.appointment_id = a.id
    ) sc on true
    where a.kind = 'onboarding' and a.appointment_status = 'confirmed'
      and a.start_at >= ${WELCOME_STATUS_FROM} and a.start_at < now() - make_interval(hours => ${SETTLE_HOURS})
      and not exists (select 1 from trc.welcome_status_writes w where w.appointment_id = a.id)
    order by a.start_at`;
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
