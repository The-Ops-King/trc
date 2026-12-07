// Who the closers are, read from the Sales Calls themselves (Tyler and James, 2026-12-07: "Looks like Daniel hasn't been added to
// the dashboard"). The list used to be written in config.ts (Nick, Tiffany), so Daniel's Sales Calls, closes and cash were left out of
// the sales tracker and the host toggle until someone edited code. Now a closer is anyone the engine has filed a Sales Call for, and
// a new closer shows up on their own at the next sync. Pure, for the tests (roster.test.ts); roster.ts reads the rows.

/** A closer, by the Sales Call's closer key, with the GHL user who hosts their bookings (null when none of their calls has a host). */
export type Closer = { key: string; name: string; ghlUserId: string | null };

/** How many of a closer's Sales Calls are on bookings hosted by each GHL user (host null: the booking has none or is not synced). */
export type RosterRow = { closer: string; host_user_id: string | null; n: number };

/** "daniel" → "Daniel". The closer field's option keys are first names. */
const nameOf = (key: string) => key.charAt(0).toUpperCase() + key.slice(1);

/**
 * Every closer key on a Sales Call, with the GHL user who hosts most of their bookings. A host belongs to one closer only: when two
 * closers' calls mostly sit on the same host (a call handed over by hand), the closer with more of them keeps it and the other gets
 * their next host, or none. Sorted by name, so the toggles keep one order.
 */
export function rosterFrom(rows: ReadonlyArray<RosterRow>): Closer[] {
  const keys = [...new Set(rows.map((r) => r.closer))].sort();
  // every (closer, host) pair, most calls first, then by key and host so a tie always resolves the same way
  const pairs = rows.filter((r) => r.host_user_id && r.n > 0)
    .sort((a, b) => b.n - a.n || (a.closer < b.closer ? -1 : a.closer > b.closer ? 1 : 0) || (a.host_user_id! < b.host_user_id! ? -1 : 1));
  const hostOf = new Map<string, string>();
  const taken = new Set<string>();
  for (const p of pairs) {
    if (hostOf.has(p.closer) || taken.has(p.host_user_id!)) continue;
    hostOf.set(p.closer, p.host_user_id!);
    taken.add(p.host_user_id!);
  }
  return keys.map((key) => ({ key, name: nameOf(key), ghlUserId: hostOf.get(key) ?? null }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * The closer a Sales Call counts under: the one filed on it, else the closer who hosts its booking. The engine left the closer blank
 * on some of Daniel's records before it knew him as a closer (Dec 1-3: Tyndale Cobb, Brooke Mann, Susie Greco-Perry); his bookings
 * say whose calls they are. `inferred` is true when it came from the booking, so the tracker can say so.
 */
export function closerOf(filed: string | null, hostUserId: string | null, roster: ReadonlyArray<Closer>): { key: string | null; inferred: boolean } {
  if (filed) return { key: filed, inferred: false };
  const byHost = hostUserId ? roster.find((c) => c.ghlUserId === hostUserId)?.key ?? null : null;
  return { key: byHost, inferred: byHost !== null };
}

/** A closer's name by key or by GHL user id; null when neither is on the roster. */
export function closerLabel(v: string | null, roster: ReadonlyArray<Closer>): string | null {
  if (!v) return null;
  return roster.find((c) => c.key === v || c.ghlUserId === v)?.name ?? null;
}
