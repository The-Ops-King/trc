// What each GHL calendar is, read from its name in GHL, never from a list of ids in code (Tyler, 2026-12-07: nothing about people
// is written in). A new closer's welcome call calendar ("Leap Welcome Call - Daniel") counts the day it is made; a list of ids
// missed Daniel's and the DM calendar's bookings for a week.
import type { CalendarKind } from "./config";

/** Name rules, first match wins. Every other calendar is 'other' (still a booking for partials, but no welcome call number). */
export const CALENDAR_KIND_RULES: ReadonlyArray<readonly [RegExp, CalendarKind]> = [
  [/leap welcome call/i, "onboarding"], // Leap Welcome Calls, Reschedule Leap Welcome Calls, Leap Welcome Call - <closer>, DM Leap Welcome Call
  [/ignite 1-on-1|game changer/i, "sales"],
];

export function calendarKind(name: string): CalendarKind | "other" {
  for (const [re, kind] of CALENDAR_KIND_RULES) if (re.test(name)) return kind;
  return "other";
}
