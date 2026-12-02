// Who on a Zoom call is the prospect, and whether a welcome call happened. One rule for the show rate (onboarding_attribution's
// zoom_attended, written by the Zoom rebuild) and the sales tracker tab, so the two never disagree. Pure, so the tests run it.
//
// 2026-12-01 (Tyler: "the welcome call show rate is showing 100%"): the show rate counted a call as showed when anyone outside
// trc.team joined its Zoom meeting. Tiffany joins as tiffrose1111@gmail.com, which is not her GHL user, and the hosts' Fathom
// note-takers join every call they open, so every call a host opened counted as showed, and no call could be a no-show.

/** Note-taker bots. Some spell "Notetaker" with Cyrillic letters ("Al Li's Calendly Nоtеtаkеr"), so names are folded first. */
const BOT = /notetaker|note taker|fathom|otter|fireflies|read\.ai|tl;dv|tldv|recorder|\bbot\b/i;
const LOOKALIKE: Record<string, string> = { "а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "х": "x", "у": "y", "к": "k", "т": "t", "н": "h", "м": "m", "і": "i", "ѕ": "s" };
const fold = (s: string) => s.normalize("NFKC").replace(/[а-яіѕ]/gi, (ch) => {
  const low = LOOKALIKE[ch.toLowerCase()];
  return low === undefined ? ch : ch === ch.toLowerCase() ? low : low.toUpperCase();
});
export const isBot = (nameOrEmail: string | null | undefined) => !!nameOrEmail && BOT.test(fold(nameOrEmail));

/** Whether one Zoom attendee was a prospect: not the team (by email or the internal rule), not a note-taker bot. */
export const isProspect = (a: { name: string | null; email: string | null }, isTeam: (email: string | null, name: string | null) => boolean) =>
  !isBot(a.name) && !isBot(a.email) && !isTeam(a.email, a.name);

/**
 * A prospect in the meeting long enough for it to be the call: 5 minutes (the engine's rule for a phone call, D308). Anthony Monreal
 * joined for 2 minutes on Nov 20 and was rebooked: that is not a held call.
 */
export const HELD_MINUTES = 5;

/**
 * A Zoom meeting belongs to a booking when it is on the booking's meeting link and starts within this long of the booked time,
 * nearest first. 3 hours, the engine's rule (D365). It was 1 hour until 2026-12-02: Nick opened Luis Moreno's Dec 1 call 61 minutes
 * after the booked start, so that no-show was never seen.
 */
export const CALL_MATCH_MS = 3 * 60 * 60_000;

export type CallMeeting = { attendees: Array<{ name: string | null; email: string | null; minutes: number | string | null }> };

/**
 * What the Zoom meetings matched to one booking say about it: true = a prospect stayed HELD_MINUTES or more in one of them; false =
 * meetings were opened and only the team or bots came; null = no meeting was seen, or a prospect came only briefly (joined to
 * rebook), so Zoom says nothing and the call stays out of the show rate's denominator.
 */
export function callShowed(meetings: CallMeeting[], isTeam: (email: string | null, name: string | null) => boolean): boolean | null {
  if (!meetings.length) return null;
  const prospects = meetings.flatMap((m) => m.attendees).filter((a) => isProspect(a, isTeam));
  if (prospects.some((a) => Number(a.minutes ?? 0) >= HELD_MINUTES)) return true;
  return prospects.length ? null : false;
}
