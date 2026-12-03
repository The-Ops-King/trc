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
