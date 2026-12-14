// When a server keeps its own copy of the tables, and when a sync may save over the runtime cache's copy (db.ts, run-sync.ts).
// Pure, so it is tested without Vercel's runtime cache.

/**
 * The cache copy a server's tables stand in for: the copy they were loaded from, or, when the copy the pointer named had lost a
 * piece (Vercel's runtime cache may drop any entry), that lost copy, which this server's empty tables replace. 2026-12-14: copy
 * mxnmlftgpe3ryi lost a piece; servers recorded "none", every request reloaded empty and no sync could save over the pointer, so the
 * dashboard stayed empty with nothing to bring it back.
 */
export type Base = { id: string | null; lost: boolean };

/** A server keeps its tables when the cache names the copy they stand in for, or names nothing readable. */
export function keepsLocal(have: Base, pointerId: string | null | undefined): boolean {
  return pointerId === undefined || pointerId === null || pointerId === have.id;
}

/**
 * Whether a finished sync may save its tables as the new copy. `now` is the pointer's id after the run: undefined when the cache
 * was unreadable, null when it names nothing. A run saves only over the copy it started from (another run may have saved meanwhile).
 * A payments run only adds to a full copy: never when the cache can't be checked, and never over a lost copy, which only a full run
 * (hourly, daily, Sync now) rebuilds from the sources.
 */
export function maySave(base: Base, now: string | null | undefined, payments: boolean): { ok: true } | { ok: false; why: string } {
  if (now === undefined) return payments ? { ok: false, why: "the runtime cache is unreadable" } : { ok: true };
  if (now !== base.id) return { ok: false, why: `another run saved copy ${now ?? "none"} meanwhile (this run started from ${base.id ?? "none"})` };
  if (payments && base.lost) return { ok: false, why: `copy ${base.id} was lost; the next full sync rebuilds it` };
  return { ok: true };
}
