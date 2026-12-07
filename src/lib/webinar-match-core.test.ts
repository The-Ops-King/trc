import { test } from "node:test";
import assert from "node:assert/strict";
import { matchAttendees, nameKey, namesToLookUp, type Attendee, type Contact } from "./webinar-match-core.ts";

// The 2026-12-01 and 12-03 webinars (real Zoom names; contact ids made up)
const D1 = new Date("2026-12-01T17:00:00Z"), D3 = new Date("2026-12-03T19:00:00Z"), NOV = new Date("2026-11-23T17:00:00Z");
const reg = (session_at: Date, contact_id: string, name: string, email: string | null = null) => ({ session_at, contact_id, name, email });
const registrants = [
  reg(D1, "c-alison", "Alison Michels"), reg(D1, "c-garrick", "Garrick"), reg(D1, "c-emily", "Emily Mikulich"),
  reg(D1, "c-andrea1", "Andrea Arias"), reg(D1, "c-andrea2", "Andrea Roth"), reg(D1, "c-amy1", "Amy Arrington"), reg(D1, "c-amy2", "Amy Arrington"),
  reg(D1, "c-howard", "William Howard", "wh@x.com"), reg(NOV, "c-cj", "CJ Stuard", "cj@x.com"),
  reg(D3, "c-joe", "Joe Salem", "joe@x.com"), reg(D3, "c-obrien", "JENNIFER OBRIEN", "jo@x.com"), reg(D3, "c-elehue", "Elehue Pierce", "elehue@yahoo.com"),
  reg(D3, "c-lupita", "Lupita Razo", "lr@x.com"), reg(D3, "c-sob", "Christopher Sobczak", "cs@x.com"),
];
let n = 0;
const att = (session_at: Date, name: string | null, email: string | null = null): Attendee => ({ instance_uuid: `i-${+session_at}`, person_key: `p${n++}`, session_at, name, email });
const run = (attendees: Attendee[], byName: Map<string, Contact[]> = new Map(), byEmail: Map<string, Contact[]> = new Map()) =>
  Object.fromEntries(matchAttendees({ attendees, registrants, teamNames: new Set([nameKey("Jay Crew")!.key]), contactsByEmail: byEmail, contactsByName: byName })
    .map((m, i) => [attendees.filter((a) => !/jay crew|notetaker/i.test(a.name ?? ""))[i]!.name ?? "null", m.contact_id ? `${m.contact_id} (${m.how})` : m.why]));

test("exact names match, ignoring case, punctuation, spacing and a device Zoom appended", () => {
  const by = run([att(D1, "alison michels"), att(D3, "JoeSalem"), att(D3, "Jennifer O'Brien"), att(D1, "William Howard iPhone"),
    att(D3, "ChristopherSobczak"), att(D1, "Garrick"), att(D1, "CJ Stuard")]);
  assert.equal(by["alison michels"], "c-alison (name (this session))");
  assert.equal(by["JoeSalem"], "c-joe (name (this session))");
  assert.equal(by["Jennifer O'Brien"], "c-obrien (name (this session))");
  assert.equal(by["William Howard iPhone"], "c-howard (name (this session))");
  assert.equal(by["ChristopherSobczak"], "c-sob (name (this session))");
  assert.equal(by["Garrick"], "c-garrick (name (this session))");          // a one-word registrant, the same one word
  assert.equal(by["CJ Stuard"], "c-cj (name (another session))");          // registered for another date
});

test("never guessed: first names, initials, near spellings, extra words, two people with the name", () => {
  const by = run([att(D1, "Emily"), att(D1, "andrea"), att(D1, "Amy Arrington"), att(D3, "Lupita Razo Palma"), att(D1, "Mac’s iPhone (2)"),
    att(D1, null)]);
  assert.equal(by["Emily"], "first name only");
  assert.equal(by["andrea"], "first name only");
  assert.equal(by["Amy Arrington"], "more than one registrant with that name");
  assert.equal(by["Lupita Razo Palma"], "no registrant with that name");
  assert.equal(by["Mac’s iPhone (2)"], "no name");
  assert.equal(by["null"], "no name");
});

test("an email, from Zoom or as the display name, wins over the name", () => {
  const by = run([att(D3, "elehue@yahoo.com"), att(D3, "someone", "JOE@x.com "), att(D3, "Ann Lee", "ann@x.com")], new Map(),
    new Map([["ann@x.com", [{ contact_id: "c-ann", email: "ann@x.com" }]]]));
  assert.equal(by["elehue@yahoo.com"], "c-elehue (email)");
  assert.equal(by["someone"], "c-joe (email)");
  assert.equal(by["Ann Lee"], "c-ann (email)");
});

test("names no registrant has are looked up in GHL, and match only one contact with exactly that name", () => {
  const a = [att(D1, "Jeff Goldstrom"), att(D1, "Shawn Hill"), att(D1, "Emily")];
  const first = matchAttendees({ attendees: a, registrants, teamNames: new Set(), contactsByEmail: new Map(), contactsByName: new Map() });
  assert.deepEqual(namesToLookUp(first, a).sort(), ["jeffgoldstrom", "shawnhill"]);   // never a first name
  const by = run(a, new Map([["jeffgoldstrom", [{ contact_id: "c-jeff", email: "jeff@x.com" }]], ["shawnhill", [{ contact_id: "s1", email: null }, { contact_id: "s2", email: null }]]]));
  assert.equal(by["Jeff Goldstrom"], "c-jeff (name (GHL contact))");
  assert.equal(by["Shawn Hill"], "more than one GHL contact with that name");
});

test("the team and note-takers are not attendees", () => {
  const m = matchAttendees({ attendees: [att(D1, "Jay Crew"), att(D1, "Tiffany's Fathom Notetaker"), att(D1, "Alison Michels")], registrants,
    teamNames: new Set([nameKey("Jay Crew")!.key]), contactsByEmail: new Map(), contactsByName: new Map() });
  assert.deepEqual(m.map((x) => x.contact_id), ["c-alison"]);
});
