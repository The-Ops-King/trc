// The pure part of welcome-status.ts, so the tests can run it without GHL.

/** What decided a call (onboarding_attribution.attended_by): the Sales Call, Zoom, or no Zoom meeting opened at all. */
export type Evidence = "sales_call" | "zoom" | "no_meeting";

/**
 * The GHL status to write for one "confirmed" call from the show rate's own verdict (onboarding_attribution.attended and the evidence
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
