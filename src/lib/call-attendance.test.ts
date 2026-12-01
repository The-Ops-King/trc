import { test } from "node:test";
import assert from "node:assert/strict";
import { callShowed, isBot, isProspect } from "./call-attendance.ts";
import { isTestOrTeam } from "./people.ts";
import { EXTRA_TEAM_EMAILS } from "./config.ts";

const team = new Set(["nick@tiffanyrosecoaching.com", ...EXTRA_TEAM_EMAILS]);
const isTeam = (e: string | null, n: string | null) => isTestOrTeam(e, n, team);
const tiffany = { name: "Tiffany Rose", email: "tiffrose1111@gmail.com", minutes: 53.87 };
const tiffBot = { name: "Tiffany's Fathom Notetaker", email: null, minutes: 53.53 };
const nickBot = { name: "Nick's Fathom Notetaker", email: null, minutes: 1.12 };

test("call attendance: note-taker bots are not people, whatever letters they are spelled with", () => {
  for (const n of ["Nick's Fathom Notetaker", "Joe's Notetaker (Otter.ai)", "read.ai meeting notes", "Fireflies.ai Notetaker Shanda Porter",
    "Brian's Loom Notetaker", "Al Li's Calendly Nоtеtаkеr" /* Cyrillic о, е, а */]) assert.equal(isBot(n), true, n);
  for (const n of ["Austin Seager", "Daneza Socarras", "Lindsey’s iPhone (2)", "Abbott", null]) assert.equal(isBot(n), false, String(n));
});

test("call attendance: Tiffany's own Zoom login is the team, not a prospect", () => {
  assert.equal(isProspect(tiffany, isTeam), false);
  assert.equal(isProspect({ name: "TRC Support Team", email: "tiffrose1111@gmail.com" }, isTeam), false);
  assert.equal(isProspect({ name: "Lisa Keese", email: null }, isTeam), true);
});

test("call attendance: only the host and her note-taker in the room is a no-show (was counted as showed: the 100% show rate)", () => {
  assert.equal(callShowed([{ attendees: [tiffany, tiffBot] }], isTeam), false);
  assert.equal(callShowed([{ attendees: [nickBot] }], isTeam), false);
  assert.equal(callShowed([{ attendees: [] }], isTeam), false);
});

test("call attendance: a prospect who stayed 5 minutes showed, in any of the booking's meetings", () => {
  assert.equal(callShowed([{ attendees: [tiffany, tiffBot, { name: "Angela", email: "angela@x.com", minutes: 66.07 }] }], isTeam), true);
  // the host reopened the room alone afterwards: still showed
  assert.equal(callShowed([{ attendees: [{ name: "Razia", email: null, minutes: 46.3 }] }, { attendees: [tiffany] }], isTeam), true);
  // minutes as Postgres numeric text
  assert.equal(callShowed([{ attendees: [{ name: "Matt", email: null, minutes: "57.97" }] }], isTeam), true);
});

test("call attendance: a prospect there briefly, or no meeting at all, says nothing (left out of the show rate)", () => {
  assert.equal(callShowed([{ attendees: [tiffany, { name: "Jin", email: null, minutes: 0 }] }], isTeam), null);
  assert.equal(callShowed([], isTeam), null);
});
