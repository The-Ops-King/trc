// The pure part of welcome-status.ts, so the tests can run it without GHL.

/** The evidence for one call, in order: its Sales Call, then Zoom. Pure, for the tests. */
export function markFor(e: { sc_showed: boolean | null; sc_no_show: boolean | null; zoom_attended: boolean | null }): { status: "showed" | "noshow"; evidence: "sales_call" | "zoom" } | null {
  if (e.sc_showed) return { status: "showed", evidence: "sales_call" };
  if (e.sc_no_show) return { status: "noshow", evidence: "sales_call" };
  if (e.zoom_attended === true) return { status: "showed", evidence: "zoom" };
  if (e.zoom_attended === false) return { status: "noshow", evidence: "zoom" };
  return null;
}
