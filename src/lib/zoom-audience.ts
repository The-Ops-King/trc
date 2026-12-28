import type postgres from "postgres";

// When a webinar's audience came in (pure, tested): the room can be open hours before the webinar starts.

/** The middle (median) of each person's first join, or null when nobody joined. */
export function audienceMiddle(evs: ReadonlyArray<{ event: string; participant_key: string; at: Date }>): Date | null {
  const first = new Map<string, number>();
  for (const e of evs) if (e.event.endsWith("joined")) first.set(e.participant_key, Math.min(first.get(e.participant_key) ?? Infinity, e.at.getTime()));
  const t = [...first.values()].sort((a, b) => a - b);
  return t.length ? new Date(t[Math.floor((t.length - 1) / 2)]!) : null;
}


/**
 * The least share of a Zoom Webinar's audience that must be registered for a session before the webinar counts as that session. The
 * real ones run from two thirds up (Dec 8 to 23, 2026); the 3-day workshop had nobody.
 */
export const MIN_REGISTERED_SHARE = 0.25;

/**
 * Whether a Zoom Webinar's audience is this session's: enough of the people in it registered for the session. Start time alone is not
 * enough: on Dec 15, 2026 day 1 of the paid 3-day workshop ran at 9 AM, the same time as a webinar that had been moved to Dec 14, and
 * its 45 people were counted as 45 of that webinar's 47 registrants (95.7% attendance). `emails` and `names` are the session's
 * registrants (lower-case emails, squashed full names). An empty room proves nothing either way.
 */
export function isSessionAudience(
  audience: ReadonlyArray<{ email: string | null; nameKey: string | null }>,
  registered: { emails: ReadonlySet<string>; names: ReadonlySet<string> },
): boolean {
  if (!audience.length) return true;
  const n = audience.filter((p) => (!!p.email && registered.emails.has(p.email.trim().toLowerCase())) || (!!p.nameKey && registered.names.has(p.nameKey))).length;
  return n / audience.length >= MIN_REGISTERED_SHARE;
}

/**
 * The Zoom instances whose attendance has to be worked out (again): those with events no rebuild has read, those last rebuilt under an
 * older rule, and Zoom Webinars that matched no session while registrations at their time were read since. The last one keeps a "not
 * this session's audience" from standing when it was decided before the registrations had loaded (a new server, a sync that failed).
 */
export async function instancesToRebuild(sql: postgres.Sql, limit: number, rule: number): Promise<Array<{ instance_uuid: string }>> {
  return sql<Array<{ instance_uuid: string }>>`
    (select instance_uuid from trc.zoom_dirty order by last_event_id limit ${limit})
    union
    (select i.uuid from trc.zoom_instances i
     where i.attendance_rule < ${rule} and exists (select 1 from trc.zoom_events e where e.instance_uuid = i.uuid)
     order by i.start_at limit ${limit})
    union
    (select u.instance_uuid from trc.zoom_unmatched u
     where exists (select 1 from trc.zoom_events e join trc.registrations r
                     on r.session_at between e.at - interval '3 hours' and e.at + interval '3 hours'
                   where e.instance_uuid = u.instance_uuid and e.zoom_type = 'webinar' and r.synced_at > u.checked_at)
     order by u.checked_at limit ${limit})`;
}
