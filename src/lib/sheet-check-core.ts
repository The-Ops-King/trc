// The daily check of the dashboard against Jay's KPI sheet. Pure: no database, no network (tested in sheet-check-core.test.ts).
//
// Tyler, 2026-11-30: the dashboard owns every number an API gives; the sheet is typed by hand. "Keep the api data, but check it
// against the sheet and flag any inconsistencies." So nothing here changes a dashboard number: it compares, day by day, each sheet
// column that has an API-sourced twin on the dashboard, and lists where they disagree or where the sheet has not been filled in.

import type { SheetDay } from "./sheet.ts";

export type Metric = Exclude<keyof SheetDay, "date" | "purchases">;

/** The dashboard's number for each compared column on one Pacific day. null = the dashboard has no API figure for that day. */
export type DashDay = { date: string } & Record<Metric, number | null>;

/**
 * Each compared column: the sheet's header, what the dashboard counts, and how far apart two numbers may be before they are flagged.
 * $97 purchases are not compared: the dashboard has no API for them and shows the sheet's own number.
 */
export const METRICS: ReadonlyArray<{ key: Metric; label: string; dash: string; money: boolean; tolerance: (dash: number) => number }> = [
  { key: "spend", label: "Ad Spend", dash: "Meta spend that day", money: true, tolerance: (d) => Math.max(5, d * 0.01) },
  { key: "registered", label: "Registered GHL", dash: "people who signed up that day (test and team sign-ups and deleted contacts left out)", money: false, tolerance: () => 0 },
  { key: "sessionRegs", label: "Session Regs", dash: "people registered for that day's webinar", money: false, tolerance: () => 0 },
  { key: "attend", label: "Attend", dash: "Zoom's unique attendees of that day's webinar", money: false, tolerance: () => 0 },
  { key: "booked", label: "Booked (GHL)", dash: "welcome calls that day, not cancelled", money: false, tolerance: () => 0 },
  { key: "callShows", label: "Call Show Ups", dash: "welcome calls that day marked showed in GHL, or seen on Zoom", money: false, tolerance: () => 0 },
  { key: "upsells", label: "Upsells", dash: "high-ticket sales first paid that day (Whop, and Shop Pay from Sales Calls)", money: false, tolerance: () => 0 },
  { key: "cash", label: "Cash Collected", dash: "high-ticket cash paid that day", money: true, tolerance: () => 1 },
  { key: "contract", label: "Contract", dash: "contract value on Sales Calls closed that day", money: true, tolerance: () => 1 },
];

export type FlagKind = "differs" | "sheet_blank";
export type Flag = { date: string; metric: Metric; kind: FlagKind; dash: number | null; sheet: number | null };

/** A day the sheet is expected to be filled in by: the team types each day in the next day, so a blank counts from the day after. */
export const BLANK_AFTER_DAYS = 2;

const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Where the sheet and the dashboard disagree, for days `from` through the day before `today` (Pacific dates, YYYY-MM-DD).
 *  - differs:     both have a number and they are further apart than the metric's tolerance. A sheet number on a day the dashboard
 *                 counted none (a sale, a booking) is a difference too: the dashboard's count is 0, not unknown.
 *  - sheet_blank: the dashboard has a number above 0 and the sheet's cell is blank, BLANK_AFTER_DAYS or more days later.
 * A day the dashboard has no API figure for (no Meta row, no Zoom report) is not compared: the dashboard shows the sheet's number.
 */
export function compareDays(sheet: SheetDay[], dash: DashDay[], from: string, today: string): Flag[] {
  const sheetBy = new Map(sheet.map((d) => [d.date, d]));
  const blankBefore = addDays(today, -BLANK_AFTER_DAYS + 1);
  const flags: Flag[] = [];
  for (const d of [...dash].sort((a, b) => a.date.localeCompare(b.date))) {
    if (d.date < from || d.date >= today) continue;
    const s = sheetBy.get(d.date);
    for (const m of METRICS) {
      const dv = d[m.key];
      const sv = s ? s[m.key] : null;
      if (dv === null) continue;
      if (sv === null) {
        if (dv > 0 && d.date < blankBefore) flags.push({ date: d.date, metric: m.key, kind: "sheet_blank", dash: dv, sheet: null });
        continue;
      }
      if (Math.abs(dv - sv) > m.tolerance(dv)) flags.push({ date: d.date, metric: m.key, kind: "differs", dash: dv, sheet: sv });
    }
  }
  return flags;
}

export const flagKey = (f: Pick<Flag, "date" | "metric">) => `${f.date}|${f.metric}`;

const label = (m: Metric) => METRICS.find((x) => x.key === m)!.label;
const isMoney = (m: Metric) => METRICS.find((x) => x.key === m)!.money;
const fmtNum = (m: Metric, v: number) =>
  isMoney(m) ? v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2, minimumFractionDigits: 0 }) : v.toLocaleString("en-US");
export const shortDay = (ymd: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(new Date(`${ymd}T12:00:00Z`));

/** One line for a flag: "Tue, Nov 24 · Registered GHL: dash 32, sheet 36" or "... : sheet blank, dash 32". */
export function flagLine(f: Flag): string {
  const head = `${shortDay(f.date)} · ${label(f.metric)}`;
  return f.kind === "sheet_blank"
    ? `${head}: sheet blank, dash ${fmtNum(f.metric, f.dash!)}`
    : `${head}: dash ${fmtNum(f.metric, f.dash!)}, sheet ${fmtNum(f.metric, f.sheet!)}`;
}

/** Blank cells, one line per column: "Ad Spend: 11 days (Nov 20 – Nov 30)". Listing each blank day would bury the differences. */
export function blankLines(blanks: Flag[]): string[] {
  const by = new Map<Metric, string[]>();
  for (const f of blanks) by.set(f.metric, [...(by.get(f.metric) ?? []), f.date]);
  return METRICS.filter((m) => by.has(m.key)).map((m) => {
    const days = by.get(m.key)!.sort();
    const span = days.length === 1 ? shortDay(days[0]!) : `${shortDay(days[0]!)} to ${shortDay(days.at(-1)!)}`;
    return `${m.label}: ${days.length} day${days.length === 1 ? "" : "s"} (${span})`;
  });
}

/** Most lines of new differences in one Slack post; the rest are on the page. */
export const MAX_POST_LINES = 15;

/**
 * The daily Slack post. `fresh`: flags not posted before. `fixed`: flags that were posted and are gone now (the sheet or the
 * dashboard changed). `open`: every flag now. Posted every day, so a quiet day still says the two match.
 */
export function digest(fresh: Flag[], fixed: Flag[], open: Flag[], pageUrl: string): string {
  const openDiffs = open.filter((f) => f.kind === "differs");
  const openBlanks = open.filter((f) => f.kind === "sheet_blank");
  const freshDiffs = fresh.filter((f) => f.kind === "differs");
  const lines: string[] = [];
  lines.push(open.length
    ? `*TRC dashboard vs the KPI sheet:* ${openDiffs.length} difference${openDiffs.length === 1 ? "" : "s"} open, ${freshDiffs.length} new since the last check${fixed.length ? `, ${fixed.length} fixed` : ""}.`
    : `*TRC dashboard vs the KPI sheet:* they match${fixed.length ? ` (${fixed.length} fixed since the last check)` : ""}.`);
  if (freshDiffs.length) {
    lines.push("", "*New differences*");
    for (const f of freshDiffs.slice(0, MAX_POST_LINES)) lines.push(`• ${flagLine(f)}`);
    if (freshDiffs.length > MAX_POST_LINES) lines.push(`• …and ${freshDiffs.length - MAX_POST_LINES} more`);
  }
  if (openBlanks.length) {
    lines.push("", "*Not filled in on the sheet* (the dashboard has a number)");
    for (const l of blankLines(openBlanks)) lines.push(`• ${l}`);
  }
  if (fixed.length && fixed.length <= MAX_POST_LINES) {
    lines.push("", "*Fixed*");
    for (const f of fixed) lines.push(`• ${flagLine(f)}`);
  }
  lines.push("", `<${pageUrl}|Every open difference, and what each side counts>`);
  return lines.join("\n");
}
