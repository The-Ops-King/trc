// GHL's "attended" and "stayed till pitch" tags on webinar attendees, from Zoom (webinar-tags-core.ts decides who). Every hourly sync
// adds the tags a matched attendee doesn't carry yet; it never removes one. Only webinars from WEBINAR_TAGS_FROM on. Writes only when
// WEBINAR_TAGS=live; otherwise a dry run that reports what it would add and who it could not match.
import type postgres from "postgres";
import * as ghl from "./ghl";
import { PITCH_MINUTE } from "./config";
import { normName } from "./people";
import { ATTENDED_TAG, STAYED_TAG, desiredTags, matchAttendees, type AttendeeMatch } from "./webinar-tags-core";

/** Only webinars from this day on are tagged (Pacific). */
export const WEBINAR_TAGS_FROM = new Date("2026-12-01T08:00:00Z");   // 2026-12-01 00:00 PST

export type WebinarTagPlan = {
  mode: "dry-run" | "live";
  sessions: number;
  attendees: number;
  matched: number;
  unmatched: AttendeeMatch[];
  toAdd: Array<{ contactId: string; tag: string }>;
  added?: number;
  failed?: Array<{ contactId: string; tag: string; error: string }>;
  left?: number;
};

/** Who was in each webinar from WEBINAR_TAGS_FROM on, matched to a contact where that is certain. Also read by the dashboard. */
export async function webinarMatches(sql: postgres.Sql): Promise<{ sessions: number; matches: AttendeeMatch[] }> {
  const attendees = await sql<Array<{ session_at: Date; name: string | null; email: string | null; stayed: boolean }>>`
    select zi.session_at, za.name, za.email,
           coalesce(za.last_leave_at >= zi.start_at + make_interval(mins => ${PITCH_MINUTE}), false) as stayed
    from trc.zoom_instances zi join trc.zoom_attendees za on za.instance_uuid = zi.uuid
    where zi.kind = 'webinar' and zi.session_at >= ${WEBINAR_TAGS_FROM} and zi.participants_fetched`;
  const sessions = [...new Set(attendees.map((a) => a.session_at.getTime()))].map((t) => new Date(t));
  const registrants = sessions.length ? await sql<Array<{ session_at: Date; contact_id: string; name: string | null; email: string | null }>>`
    select r.session_at, r.contact_id, coalesce(r.full_name, g.full_name) as name, lower(coalesce(r.email, g.email)) as email
    from trc.registrations r left join trc.ghl_contacts g on g.contact_id = r.contact_id
    where r.contact_id is not null and r.session_at = any(${sessions.map((d) => d.toISOString())}::timestamptz[])` : [];
  const team = new Set((await sql<{ name: string | null }[]>`select name from trc.team`).map((t) => normName(t.name)).filter((n): n is string => !!n));
  // contacts by email, for an attendee Zoom gives an email for who registered for another session
  const emails = [...new Set(attendees.map((a) => a.email?.trim().toLowerCase()).filter((e): e is string => !!e))];
  const byEmail = new Map<string, Set<string>>();
  if (emails.length) for (const r of await sql<{ email: string; contact_id: string }[]>`
    select lower(g.email) as email, g.contact_id from trc.ghl_contacts g where lower(g.email) in ${sql(emails)}`) byEmail.set(r.email, (byEmail.get(r.email) ?? new Set()).add(r.contact_id));
  return { sessions: sessions.length, matches: matchAttendees(attendees, registrants, team, byEmail) };
}

export async function reconcileWebinarTags(sql: postgres.Sql, creds: ghl.GhlCreds, opts: { live: boolean; maxWrites?: number; deadline?: number }): Promise<WebinarTagPlan> {
  const mode = opts.live ? "live" : "dry-run";
  const { sessions, matches } = await webinarMatches(sql);
  const want = desiredTags(matches);
  const has = async (tag: string) => new Set((await ghl.contactsWithTag(creds, tag))
    .filter((k) => k.tags.some((t) => t.toLowerCase() === tag)).map((k) => k.id));
  const [hasAttended, hasStayed] = want.attended.size ? await Promise.all([has(ATTENDED_TAG), has(STAYED_TAG)]) : [new Set<string>(), new Set<string>()];
  const toAdd = [
    ...[...want.attended].filter((id) => !hasAttended.has(id)).map((contactId) => ({ contactId, tag: ATTENDED_TAG })),
    ...[...want.stayed].filter((id) => !hasStayed.has(id)).map((contactId) => ({ contactId, tag: STAYED_TAG })),
  ];
  const plan: WebinarTagPlan = {
    mode, sessions, attendees: matches.length, matched: matches.filter((m) => m.contact_id).length,
    unmatched: matches.filter((m) => !m.contact_id), toAdd,
  };
  if (!opts.live) return plan;

  const cap = opts.maxWrites ?? Infinity;
  let added = 0, done = 0;
  const failed: NonNullable<WebinarTagPlan["failed"]> = [];
  for (const w of toAdd) {
    if (done >= cap || (opts.deadline && Date.now() > opts.deadline)) break;
    done++;
    try { await ghl.addTags(creds, w.contactId, [w.tag]); added++; }
    catch (err) { failed.push({ ...w, error: err instanceof Error ? err.message.slice(0, 160) : String(err) }); }
  }
  return { ...plan, added, failed, left: toAdd.length - done };
}

/** The plan for the sync log. */
export const summarizeWebinarTags = (p: WebinarTagPlan) => ({
  ...p, toAdd: p.toAdd.length, unmatched: p.unmatched.length,
  sampleAdd: p.toAdd.slice(0, 20),
  sampleUnmatched: p.unmatched.slice(0, 20).map((m) => `${m.session_at.toISOString().slice(0, 10)} ${m.name ?? "(no name)"}: ${m.why}`),
  failures: (p.failed ?? []).slice(0, 5),
});
