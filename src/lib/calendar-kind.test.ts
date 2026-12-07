import { test } from "node:test";
import assert from "node:assert/strict";
import { calendarKind } from "./calendar-kind.ts";

test("welcome call calendars are onboarding by name, whoever's they are", () => {
  for (const n of ["Leap Welcome Calls", "Reschedule Leap Welcome Calls", "Leap Welcome Call - Nick", "Leap Welcome Call - Daniel", "DM Leap Welcome Call", "Leap Welcome Calls - 2", "leap welcome call - someone new"])
    assert.equal(calendarKind(n), "onboarding", n);
});

test("sales calendars and the rest", () => {
  assert.equal(calendarKind("Ignite 1-on-1 Meeting"), "sales");
  assert.equal(calendarKind("Game Changer Call"), "sales");
  assert.equal(calendarKind("1:1 Call with Tiffany"), "other");
  assert.equal(calendarKind("Tiffany's Calendar"), "other");
});
