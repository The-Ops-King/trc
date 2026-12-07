// GHL's "attended" and "stayed till pitch" tags on webinar attendees, from Zoom (webinar-tags-core.ts decides who). Every hourly sync
// adds the tags a matched attendee doesn't carry yet; it never removes one. Only webinars from WEBINAR_TAGS_FROM on. Writes only when
// WEBINAR_TAGS=live; otherwise a dry run that reports what it would add and who it could not match.
import type postgres from "postgres";
import * as ghl from "./ghl";
import { PITCH_MINUTE } from "./config";
import { ATTENDED_TAG, STAYED_TAG, desiredTags, type AttendeeMatch } from "./webinar-tags-core";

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
  gone?: string[];               // contacts GHL no longer has (deleted or merged): nothing to tag, not a failure
  left?: number;
};

/** Who was in each webinar from WEBINAR_TAGS_FROM on, with the contact each was matched to (webinar-match.ts). Also read by the dashboard. */
export async function webinarMatches(sql: postgres.Sql): Promise<{ sessions: number; matches: AttendeeMatch[] }> {
  const matches = await sql<AttendeeMatch[]>`
    select w.session_at, za.name, w.contact_id, w.why,
           coalesce(za.last_leave_at >= zi.session_at + make_interval(mins => ${PITCH_MINUTE}), false) as stayed
    from trc.webinar_attendee_contacts w
    join trc.zoom_attendees za on za.instance_uuid = w.instance_uuid and za.person_key = w.person_key
    join trc.zoom_instances zi on zi.uuid = w.instance_uuid
    where w.session_at >= ${WEBINAR_TAGS_FROM}
    order by w.session_at, za.name`;
  return { sessions: new Set(matches.map((m) => m.session_at.getTime())).size, matches };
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
  const gone: string[] = [];
  for (const w of toAdd) {
    if (done >= cap || (opts.deadline && Date.now() > opts.deadline)) break;
    done++;
    try { await ghl.addTags(creds, w.contactId, [w.tag]); added++; }
    catch (err) {
      // A contact deleted or merged in GHL since it registered refuses every tag write (7fpJPMTTa5ZBxYQKcFLp, 2026-12-07). As in
      // partial-tags.ts: asked again rather than read from the error's wording, and when GHL confirms it has no such contact there
      // is nothing to tag.
      if (await ghl.getContact(creds, w.contactId).then((k) => k === null, () => false)) { gone.push(w.contactId); continue; }
      failed.push({ ...w, error: err instanceof Error ? err.message.slice(0, 160) : String(err) });
    }
  }
  return { ...plan, added, failed, gone, left: toAdd.length - done };
}

/** The plan for the sync log. */
export const summarizeWebinarTags = (p: WebinarTagPlan) => ({
  ...p, toAdd: p.toAdd.length, unmatched: p.unmatched.length, gone: p.gone?.length ?? 0, sampleGone: (p.gone ?? []).slice(0, 5),
  sampleAdd: p.toAdd.slice(0, 20),
  sampleUnmatched: p.unmatched.slice(0, 20).map((m) => `${m.session_at.toISOString().slice(0, 10)} ${m.name ?? "(no name)"}: ${m.why}`),
  failures: (p.failed ?? []).slice(0, 5),
});
