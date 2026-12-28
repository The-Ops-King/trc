// What a period's webinars are compared with when the same number of days just before held none (Jay asked for a comparison on
// Dec 23 alone, whose day before had no webinar; Tyler, 2026-12-28: every webinar card compares with the last earlier webinar then).
import type { Sql } from "postgres";

/** A webinar that took place: someone's attendance is on record. A date that was moved keeps its sign-ups but never has any. */
const tookPlace = (s: { attendees: number | null }) => s.attendees !== null;

/** How many earlier webinars to compare with: as many as this period held, or 0 when the usual period before has one (or this one has none). */
export function earlierWebinarsNeeded(current: Array<{ attendees: number | null }>, previous: Array<{ attendees: number | null }>): number {
  return previous.some(tookPlace) ? 0 : current.filter(tookPlace).length;
}

/** The dates of the last `n` webinars that took place before `before`, oldest first. */
export async function lastWebinarDates(sql: Sql, before: Date, n: number): Promise<Date[]> {
  const rows = await sql<Array<{ session_at: Date }>>`
    select s.session_at
    from (select distinct session_at from trc.registrations where session_at < ${before} and email is not null) s
    where exists (select 1 from trc.webinar_people w where w.session_at = s.session_at)
       or exists (select 1 from trc.sheet_webinar_day d where d.date = (s.session_at at time zone 'America/Los_Angeles')::date and d.show_ups is not null)
    order by s.session_at desc limit ${n}`;
  return rows.map((r) => r.session_at).reverse();
}

/** "vs Dec 21 webinar", "vs last 2 webinars (Dec 14, Dec 18)" */
export function earlierLabel(dates: Date[]): string {
  const day = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric" }).format(d);
  return dates.length === 1 ? `vs ${day(dates[0]!)} webinar` : `vs last ${dates.length} webinars (${dates.map(day).join(", ")})`;
}
