// Which webinar attendees get GHL's "attended" and "stayed till pitch" tags (Tyler, 2026-12-02: "add 'attended' if they joined the
// call, and 'stayed till pitch' tags if they stayed 45 mins"). Pure, for the tests; webinar-tags.ts reads the rows and writes the tags.
//
// The webinar runs in Tiffany's Personal Meeting Room without Zoom registration, so Zoom gives each attendee a display name and no
// email. An attendee is matched by email when Zoom has one (Tyler: "exact names and or emails"; Zoom gives one once registration is on):
// to the registrant of that session with that email, else the one GHL contact with it. Otherwise only when their full name (two words or more, normalised) is the name of exactly one
// contact registered for that session. Anything less ("andrea", "Mac's iPhone (2)", two registrants with the same name) is left
// unmatched and listed, never guessed: a wrong "attended" tag is worse than a missing one.
import { normEmail, normName } from "./people.ts";
import { isBot } from "./call-attendance.ts";

export const ATTENDED_TAG = "attended";
export const STAYED_TAG = "stayed till pitch";

export type WebinarAttendee = { session_at: Date; name: string | null; email: string | null; stayed: boolean };
export type SessionRegistrant = { session_at: Date; contact_id: string; name: string | null; email: string | null };
export type AttendeeMatch = { session_at: Date; name: string | null; contact_id: string | null; stayed: boolean; why?: string };

export function matchAttendees(attendees: WebinarAttendee[], registrants: SessionRegistrant[], teamNames: ReadonlySet<string>,
  contactsByEmail: ReadonlyMap<string, ReadonlySet<string>> = new Map()): AttendeeMatch[] {
  const byName = new Map<string, Set<string>>();   // `${session}|${name}` → contact ids
  const byEmail = new Map<string, Set<string>>();  // `${session}|${email}` → contact ids
  for (const r of registrants) {
    const e = normEmail(r.email);
    if (e) { const k = `${r.session_at.getTime()}|${e}`; byEmail.set(k, (byEmail.get(k) ?? new Set()).add(r.contact_id)); }
    const n = normName(r.name);
    if (!n) continue;
    const k = `${r.session_at.getTime()}|${n}`;
    byName.set(k, (byName.get(k) ?? new Set()).add(r.contact_id));
  }
  return attendees.flatMap((a): AttendeeMatch[] => {
    const n = normName(a.name);
    if (isBot(a.name) || (n && teamNames.has(n))) return [];   // the team and note-takers are not attendees
    const base = { session_at: a.session_at, name: a.name, stayed: a.stayed };
    const e = normEmail(a.email);
    if (e) {
      const ids = byEmail.get(`${a.session_at.getTime()}|${e}`) ?? contactsByEmail.get(e);
      if (ids?.size === 1) return [{ ...base, contact_id: [...ids][0]! }];
      if (ids && ids.size > 1) return [{ ...base, contact_id: null, why: "more than one contact with that email" }];
    }
    if (!n || !n.includes(" ")) return [{ ...base, contact_id: null, why: "no full name" }];
    const ids = byName.get(`${a.session_at.getTime()}|${n}`);
    if (!ids) return [{ ...base, contact_id: null, why: "no registrant with that name" }];
    if (ids.size > 1) return [{ ...base, contact_id: null, why: "more than one registrant with that name" }];
    return [{ ...base, contact_id: [...ids][0]! }];
  });
}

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
