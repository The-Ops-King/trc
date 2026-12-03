// "Their words" (Tyler, Jay, James, 2026-12-03): what prospects said on closer calls, in their own words, week by week, to build
// targeted pre-call emails and videos. Two large-text fields on each GHL TRC Sales Call: "Objection in their words" and "What they
// want most". The engine's Fathom call review fills them when they are empty; a closer can change either and theirs stands.
// Pure functions: the page loads rows, this file groups them, so the rules are tested here (call-words.test.ts).

export type WordsRow = {
  id: string; contact_id: string | null; name: string | null; slot_at: Date; closer: string | null; outcome: string | null;
  disposition: string | null; objection: string | null; objection_words: string | null; want_most: string | null; recording_url: string | null;
};

/** Which calls a view shows, by how the call ended. "open" = pitched and not bought (the objections worth answering before a call). */
export type Ending = "all" | "open" | "won";
const WON = new Set(["closed_won", "deposit"]);
const OPEN = new Set(["follow_up", "lost", "financing_denied", "close_pending"]);
export const endingOf = (disposition: string | null): Ending | null =>
  disposition && WON.has(disposition) ? "won" : disposition && OPEN.has(disposition) ? "open" : null;

/** A call that happened: marked showed, or filed with a disposition. */
export const held = (r: Pick<WordsRow, "outcome" | "disposition">) => r.outcome === "showed" || !!r.disposition;
export const hasWords = (r: Pick<WordsRow, "objection_words" | "want_most">) => !!(r.objection_words?.trim() || r.want_most?.trim());

const TZ = "America/Los_Angeles";
const laYmd = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
/** The Monday (LA) of the week a moment falls in, as yyyy-mm-dd. */
export function weekOf(d: Date): string {
  const ymd = laYmd(d);
  const noon = new Date(`${ymd}T12:00:00Z`);
  return new Date(noon.getTime() - ((noon.getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
}

export type Week = { week: string; calls: WordsRow[]; held: number; withWords: number };

/**
 * Held calls grouped by LA week, newest week first, each week's calls newest first. `calls` are the ones with words that match the
 * ending; `held` and `withWords` count every held call that week (whatever the ending), so a week's gap shows.
 */
export function byWeek(rows: WordsRow[], o: { ending: Ending; closer: string | null }): Week[] {
  const weeks = new Map<string, Week>();
  for (const r of rows) {
    if (!held(r)) continue;
    if (o.closer && r.closer !== o.closer) continue;
    const k = weekOf(r.slot_at);
    const w = weeks.get(k) ?? { week: k, calls: [], held: 0, withWords: 0 };
    w.held++;
    if (hasWords(r)) {
      w.withWords++;
      if (o.ending === "all" || endingOf(r.disposition) === o.ending) w.calls.push(r);
    }
    weeks.set(k, w);
  }
  for (const w of weeks.values()) w.calls.sort((a, b) => b.slot_at.getTime() - a.slot_at.getTime());
  return [...weeks.values()].sort((a, b) => (a.week < b.week ? 1 : -1));
}
