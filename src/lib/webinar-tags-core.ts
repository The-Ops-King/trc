// Which webinar attendees get GHL's "attended" and "stayed till pitch" tags (Tyler, 2026-12-02: "add 'attended' if they joined the
// call, and 'stayed till pitch' tags if they stayed 45 mins"). Pure, for the tests; webinar-tags.ts reads the rows and writes the tags.
//
// Who an attendee is is decided once, for every number, in webinar-match-core.ts (exact email or exact name, never a guess: a wrong
// "attended" tag is worse than a missing one).

export const ATTENDED_TAG = "attended";
export const STAYED_TAG = "stayed till pitch";

export type AttendeeMatch = { session_at: Date; name: string | null; contact_id: string | null; stayed: boolean; why?: string | null };

/** The tags each matched contact should carry: attended for anyone matched, stayed till pitch for anyone who stayed in any session. */
export function desiredTags(matches: AttendeeMatch[]): { attended: Set<string>; stayed: Set<string> } {
  const attended = new Set<string>(), stayed = new Set<string>();
  for (const m of matches) {
    if (!m.contact_id) continue;
    attended.add(m.contact_id);
    if (m.stayed) stayed.add(m.contact_id);
  }
  return { attended, stayed };
}
