import { test } from "node:test";
import assert from "node:assert/strict";
import { desiredTags, matchAttendees } from "./webinar-tags-core.ts";

const S = new Date("2026-12-01T17:00:00Z"), OTHER = new Date("2026-11-23T17:00:00Z");
const regs = [
  { session_at: S, contact_id: "c-stacy", name: "Stacy Skaggs", email: "sskaggs@primelending.com" },
  { session_at: S, contact_id: "c-gloria", name: "Gloria  Estillore", email: null },
  { session_at: S, contact_id: "c-amy1", name: "Amy Arrington", email: null },
  { session_at: S, contact_id: "c-amy2", name: "Amy Arrington", email: null },
  { session_at: OTHER, contact_id: "c-paul", name: "Paul Cho", email: null },
];
const att = (name: string | null, stayed = false, session_at = S, email: string | null = null) => ({ session_at, name, email, stayed });

test("webinar tags: only an exact full name of one registrant of that session is matched", () => {
  const m = matchAttendees([
    att("Stacy Skaggs", true), att("gloria estillore"), att("andrea"), att("Mac’s iPhone (2)"), att("Amy Arrington"),
    att("Paul Cho"), att("Jay Crew"), att("Tiffany's Fathom Notetaker"), att(null),
  ], regs, new Set(["jay crew"]));
  const by = Object.fromEntries(m.map((x) => [x.name ?? "null", x.contact_id ?? x.why]));
  assert.equal(by["Stacy Skaggs"], "c-stacy");
  assert.equal(by["gloria estillore"], "c-gloria");                              // case and spacing don't matter
  assert.equal(by["andrea"], "no full name");
  assert.equal(by["Mac’s iPhone (2)"], "no registrant with that name");
  assert.equal(by["Amy Arrington"], "more than one registrant with that name");   // never guessed
  assert.equal(by["Paul Cho"], "no registrant with that name");                  // registered for another session
  assert.equal(by["null"], "no full name");
  assert.ok(!("Jay Crew" in by) && !("Tiffany's Fathom Notetaker" in by));         // team and bots are not attendees
  const d = desiredTags(m);
  assert.deepEqual([...d.attended].sort(), ["c-gloria", "c-stacy"]);
  assert.deepEqual([...d.stayed], ["c-stacy"]);
});

test("webinar tags: an email from Zoom matches exactly, whatever the display name", () => {
  const byEmail = new Map([["paul@x.com", new Set(["c-paul"])], ["two@x.com", new Set(["a", "b"])]]);
  const m = matchAttendees([
    att("sskaggs", false, S, "SSkaggs@PrimeLending.com "),          // that session's registrant, by email
    att("Mac's iPhone", false, S, "paul@x.com"),                    // any contact with the email
    att("Someone", false, S, "two@x.com"),                          // two contacts: not guessed
  ], regs, new Set(), byEmail);
  assert.deepEqual(m.map((x) => x.contact_id ?? x.why), ["c-stacy", "c-paul", "more than one contact with that email"]);
});
