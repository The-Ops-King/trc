// Business configuration. Change mappings here, not in the sync code.
// Product-group and payment-type rules live in SQL (db/migrations), since the
// database is where they are applied.

/** Earliest date the sync backfills. Whop sales start 2026-08-07. */
export const BACKFILL_START = "2026-08-01";

/** How far back the calendars are read: a partial has never booked a call, ever, so bookings before the webinar funnel count. */
export const APPOINTMENTS_FROM = "2024-01-01";

/**
 * Team addresses that are not GHL users of the location, so the GHL team sync cannot know them. Added to trc.team at every sync and
 * kept out of every number like the GHL users. Tiffany joins Zoom as tiffrose1111@gmail.com (her GHL user is another address): left
 * out, every welcome call she opened counted as showed (2026-12-01, the 100% show rate). Lower case.
 */
export const EXTRA_TEAM_EMAILS: ReadonlyArray<string> = ["tiffrose1111@gmail.com"];

/**
 * Names the team joins the webinar under that differ from their GHL user's name (the webinar room gives Zoom no email, so a team
 * member there is only known by name). Jay is "Jason Crew" in GHL and "Jay Crew" on Zoom (12/1 webinar).
 */
export const EXTRA_TEAM_NAMES: ReadonlyArray<string> = ["Jay Crew"];

/**
 * Who hosts calls, by GHL user id, for the dashboard's host toggle (Tyler, 2026-11-16: Nick's numbers on their own, Tiffany's on
 * hers, or both). A booking with no host (made before the round robin assigned anyone) counts under "All" only.
 */
export const CALL_HOSTS: ReadonlyArray<{ key: string; name: string; ghlUserId: string }> = [
  { key: "nick", name: "Nick", ghlUserId: "H8UbUee6hajfvonGAHOS" },
  { key: "tiffany", name: "Tiffany", ghlUserId: "mnOeNUNPmTiuwZSH890N" },
];

/** GHL forms whose submissions are webinar registrations. */
export const REGISTRATION_FORMS = [
  { id: "tXDzMqHo7Yfrh2fzdMIC", name: "The Standout System Webinar Form - (Offer 2 Dates)" },
  { id: "amRAI9KukjVkJjXxPoUV", name: "The Standout System Webinar Form - (Offer 2 Dates) - September Updated" },
] as const;

/**
 * GHL custom fields that hold the chosen webinar session, e.g.
 * "October 1st @ 11AM PT | 2PM ET". The first one present on a submission wins.
 */
export const SESSION_FIELD_IDS = [
  "WQPQ27c16I2yfLP94wiC", // "Radio 1398y" (September Updated form)
  "YKk3N46eHnnCfIsgGZ7n", // "Choose Webinar Date" (original form)
] as const;

export type CalendarKind = "onboarding" | "sales";

/** GHL calendars to sync and what each one is. */
export const CALENDARS: ReadonlyArray<{ id: string; name: string; kind: CalendarKind }> = [
  { id: "7ZrKZZSaU9VvDxZ5X1h6", name: "Leap Welcome Calls", kind: "onboarding" },
  { id: "3gEXPQqCm2HLzC3FikYL", name: "Reschedule Leap Welcome Calls", kind: "onboarding" },
  // Nick's own welcome call calendar; left out by mistake until 2026-11-30 (db/migrations/010)
  { id: "klCwMLcf8vWsWTMOJyL6", name: "Leap Welcome Call - Nick", kind: "onboarding" },
  { id: "8kPJriAVj2KqMyWqamjZ", name: "Ignite 1-on-1 Meeting", kind: "sales" },
  { id: "fPSfnzEuQACl09MVcy3I", name: "Game Changer Call", kind: "sales" },
];

/**
 * Whop payments left out of every metric, with the reason.
 * Keep this list short and explicit.
 */
export const EXCLUDED_WHOP_PAYMENT_IDS: ReadonlyArray<{ id: string; reason: string }> = [
  { id: "pay_tivmsXmWjpAFxC", reason: "$25 Ignite charge on an archived plan (2026-08-07), looks like a checkout test" },
];

/**
 * The team's tracker: Jay's "Webinar KPI Dashboard - Dec 2026 LATEST", a native Google Sheet typed in by hand, read every sync and
 * never written to. Link-shared, so no key. Jay made it on 2026-11-28 and renamed the .xlsx the dashboard read before
 * (1k5905vPyc-0l3WAyf5p3Ps2M8CdTphE5, "Webinar KPI Dashboard Main - Oct 2026 OLDER"), so the team types into this one now.
 *
 * Tyler, 2026-11-30: the dashboard owns every number an API gives; the sheet owns only what is typed. So the sheet feeds the
 * dashboard only where no API exists (the $97 sales; attendance and ad spend on days Zoom or Meta lack), and everything else on it is
 * checked against the dashboard every day (sheet-check.ts), never copied in.
 */
export const TRACKER_SHEET_ID = "1ffdVK8vLqMna7MN4F2kxH7Ede3cPkArQOuywTDmQTZU";

/** The $97 front-end price (the sheet's own Config LEAP_PRICE): a webinar day's $97 cash is its purchases times this. */
export const LEAP_PRICE = 97;

/** First Pacific day the daily sheet check compares (sheet-check.ts). Earlier months were never reconciled and would only add noise. */
export const SHEET_CHECK_FROM = "2026-11-01";

/**
 * Zoom rooms the webinar runs in. Tiffany runs every webinar in her Personal Meeting Room (Tyler, 2026-11-12: "if it says her
 * personal room that's the webinar"), and the GHL custom value "Standout Webinar - Zoom Link" points there. Only these rooms (and
 * Zoom Webinars) count as a webinar session; any other meeting can only be an onboarding call.
 */
export const WEBINAR_ZOOM_IDS: ReadonlyArray<string> = ["9839354646"];

/**
 * First moment Zoom attendance counts from: when the Zoom webhook began reporting (2026-11-11 17:10 UTC, the first event). Zoom's
 * reports (sync.ts syncZoom) go back further, but sessions before this have always used the tracker sheet's show-ups; reading Zoom
 * for them would change numbers already reported. The welcome-call no-show rule (migration 017) starts at the same moment.
 */
export const ZOOM_FROM = "2026-11-11T17:10:00Z";

/** Minutes after webinar start that count as "stayed until the pitch". */
export const PITCH_MINUTE = 45;

/** Display timezone for dates on the dashboard. */
export const DISPLAY_TZ = "America/Los_Angeles";

/**
 * The sales tracker tab (Tyler, 2026-11-20). Its calls are the GHL "TRC Sales Call" records the engine writes, for the closers
 * listed here. Tiffany was left out at first ("Tiffany's calls don't get a sales call record, or maybe they get a record, but are
 * excluded from the rest"); since Nick came off the roster she takes the calls, so she is counted too (Tyler, 2026-11-29: "We need
 * to update the dashboard to include her"). The page's closer toggle shows both, or one of them, by these keys (CALL_HOSTS). `calendars` are the calendars Nick is on ("any calendar
 * that Nick is on is a sales call"), written in rather than read from GHL's team list so that taking Nick off a calendar later does
 * not take his past calls out of the numbers. A Sales Call whose appointment is on another calendar is listed on the data check.
 */
export const SALES_TRACKER = {
  object: "custom_objects.trc_sales_call",
  closers: ["nick", "tiffany"] as ReadonlyArray<string>,
  /** Whop product name → Sales Call package key, read in order (the bundles before their parts); the engine's eod.package_from_product says the same. */
  packageFromProduct: [
    [/4M Mastermind \+ 6 Month Ignite/i, "4m_6mo_ignite"],
    [/Ignite MLO Academy \+ 4M/i, "ignite_mlo_4m"],
    [/ignite/i, "ignite"],
    [/\b4M\b|mastermind/i, "4m"],
    [/leap/i, "leap"],
  ] as ReadonlyArray<readonly [RegExp, string]>,
  calendars: [
    { id: "7ZrKZZSaU9VvDxZ5X1h6", name: "Leap Welcome Calls" },
    { id: "klCwMLcf8vWsWTMOJyL6", name: "Leap Welcome Call - Nick" },
  ] as ReadonlyArray<{ id: string; name: string }>,
} as const;
