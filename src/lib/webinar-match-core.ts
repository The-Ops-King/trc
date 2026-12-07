// Which GHL contact each webinar attendee is (pure, for the tests; webinar-match.ts reads the rows and keeps the result).
//
// The webinar runs in Tiffany's Personal Meeting Room without Zoom registration, so Zoom gives each attendee a display name and
// usually no email. Tyler (2026-12-02): match on "exact names and or emails". An attendee is matched only to exactly one contact:
//   1. by email (Zoom's, or a display name that is an email): that session's registrant, else any registrant, else a GHL contact;
//   2. by exact full name (two words or more): that session's registrants, else any session's, else GHL's contact search.
// "Exact" ignores case, accents, punctuation and spacing ("JoeSalem" = "Joe Salem", "Jennifer O'Brien" = "JENNIFER OBRIEN") and a
// device name Zoom appends ("William Howard iPhone"). Never a first name alone, an initial or a near spelling: a wrong match puts
// the wrong person on a buyer number and a tag on the wrong contact. Unmatched attendees still count as attendees.
import { normEmail } from "./people.ts";
import { isBot } from "./call-attendance.ts";

export type Attendee = { instance_uuid: string; person_key: string; session_at: Date; name: string | null; email: string | null };
export type Registrant = { session_at: Date; contact_id: string; name: string | null; email: string | null };
/** A contact GHL holds, for emails and names no registration has. */
export type Contact = { contact_id: string; email: string | null };
export type Match = {
  instance_uuid: string; person_key: string; session_at: Date;
  contact_id: string | null; email_key: string | null;
  how: "email" | "name (this session)" | "name (another session)" | "name (GHL contact)" | null;
  why: string | null;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
/** A device Zoom names a guest after: "Mac's iPhone (2)", "jpimentel's iPad Pro", "William Howard iPhone". */
const DEVICE = /(^|\s)([\p{L}.'’-]+['’]s\s+)?(iphone|ipad(\s+pro)?|android|galaxy(\s+\S+)?|macbook(\s+\S+)?)\s*$/iu;

/** Letters only, lower case, accents folded: the key two names must share to be the same. */
export const squash = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z]/g, "");
/** The name an attendee joined under, without a device suffix, as words. */
export function nameWords(name: string | null): string[] {
  const n = (name ?? "").replace(/\(\d+\)/g, " ").trim().replace(DEVICE, " ");
  return n.toLowerCase().normalize("NFKD").replace(/[^a-z\s'’-]/g, " ").replace(/['’-]/g, "").split(/\s+/).filter(Boolean);
}
/**
 * The key two names must share (letters only) and whether it is a full name: two words or more, or written together with capitals
 * ("JoeSalem"). A single word ("andrea", "Garrick") only ever matches a registrant of that session with exactly that name.
 */
export function nameKey(name: string | null): { key: string; full: boolean } | null {
  const words = nameWords(name);
  if (!words.length) return null;
  const full = words.length >= 2 || /[a-z][A-Z]/.test((name ?? "").replace(/\(\d+\)/g, " ").trim().replace(DEVICE, ""));
  return { key: squash(words.join("")), full };
}
const asEmail = (a: Attendee) => normEmail(a.email) ?? (a.name && EMAIL.test(a.name.trim()) ? a.name.trim().toLowerCase() : null);

export type MatchInput = {
  attendees: Attendee[];
  registrants: Registrant[];             // every session's (a person can come to another session than the one they picked)
  teamNames: ReadonlySet<string>;        // squashed full names of the team
  contactsByEmail: ReadonlyMap<string, readonly Contact[]>;
  contactsByName: ReadonlyMap<string, readonly Contact[]>;   // GHL contact search, by nameKey
};

/** Full names no registrant has, to look up in GHL (by nameKey). */
export function namesToLookUp(m: Match[], attendees: Attendee[]): string[] {
  const byKey = new Map(attendees.map((a) => [`${a.instance_uuid}|${a.person_key}`, a]));
  return [...new Set(m.filter((x) => !x.contact_id && x.why === "no registrant with that name")
    .map((x) => nameKey(byKey.get(`${x.instance_uuid}|${x.person_key}`)?.name ?? null)).filter((k) => !!k?.full).map((k) => k!.key))];
}

/** Team members and note-takers: not attendees at all (the rebuild leaves them out; this is a second guard). */
export const isTeamOrBot = (a: Attendee, teamNames: ReadonlySet<string>) =>
  isBot(a.name) || isBot(a.email) || (!!a.name && teamNames.has(squash(a.name)));

export function matchAttendees(input: MatchInput): Match[] {
  const { registrants, teamNames, contactsByEmail, contactsByName } = input;
  // contact ids (and their email) by session + key, and across sessions
  const add = (m: Map<string, Map<string, string | null>>, k: string, id: string, email: string | null) => {
    const ids = m.get(k) ?? new Map<string, string | null>();
    if (!ids.has(id) || (email && !ids.get(id))) ids.set(id, email);
    m.set(k, ids);
  };
  const sesEmail = new Map<string, Map<string, string | null>>(), anyEmail = new Map<string, Map<string, string | null>>();
  const sesName = new Map<string, Map<string, string | null>>(), anyName = new Map<string, Map<string, string | null>>();
  for (const r of registrants) {
    const s = r.session_at.getTime(), e = normEmail(r.email), n = nameKey(r.name);
    if (e) { add(sesEmail, `${s}|${e}`, r.contact_id, e); add(anyEmail, e, r.contact_id, e); }
    if (n) add(sesName, `${s}|${n.key}`, r.contact_id, e);
    if (n?.full) add(anyName, n.key, r.contact_id, e);
  }
  const one = (ids: Map<string, string | null> | undefined) => (ids?.size === 1 ? [...ids.entries()][0]! : null);
  const fromContacts = (list: readonly Contact[] | undefined) => {
    const m = new Map<string, string | null>();
    for (const c of list ?? []) if (!m.has(c.contact_id) || (c.email && !m.get(c.contact_id))) m.set(c.contact_id, normEmail(c.email));
    return m.size ? m : undefined;
  };

  return input.attendees.filter((a) => !isTeamOrBot(a, teamNames)).map((a): Match => {
    const base = { instance_uuid: a.instance_uuid, person_key: a.person_key, session_at: a.session_at };
    const hit = (how: NonNullable<Match["how"]>, [id, email]: [string, string | null]): Match => ({ ...base, contact_id: id, email_key: email, how, why: null });
    const miss = (why: string): Match => ({ ...base, contact_id: null, email_key: null, how: null, why });
    const s = a.session_at.getTime();

    const email = asEmail(a);
    if (email) {
      for (const ids of [sesEmail.get(`${s}|${email}`), anyEmail.get(email), fromContacts(contactsByEmail.get(email))]) {
        if (!ids) continue;
        const x = one(ids);
        if (x) return hit("email", [x[0], x[1] ?? email]);
        return miss("more than one contact with that email");
      }
    }
    const n = nameKey(a.name);
    if (!n) return miss("no name");
    const tiers: Array<[NonNullable<Match["how"]>, Map<string, string | null> | undefined]> = [
      ["name (this session)", sesName.get(`${s}|${n.key}`)],
      ...(n.full ? [
        ["name (another session)", anyName.get(n.key)],
        ["name (GHL contact)", fromContacts(contactsByName.get(n.key))],
      ] as Array<[NonNullable<Match["how"]>, Map<string, string | null> | undefined]> : []),
    ];
    for (const [how, ids] of tiers) {
      if (!ids) continue;
      const x = one(ids);
      if (x) return hit(how, x);
      return miss(`more than one ${how === "name (GHL contact)" ? "GHL contact" : "registrant"} with that name`);
    }
    return miss(n.full ? "no registrant with that name" : "first name only");
  });
}
