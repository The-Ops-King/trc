/**
 * The sales tracker's period picker (Tyler, 2026-12-18: "MTD and last 30 days"): one Monday-to-Sunday week, this month to date,
 * the last 30 days, or all time. Pure date math on Pacific calendar days (YYYY-MM-DD), so it can be tested without a clock.
 */
export type Period = { kind: "week"; monday: string } | { kind: "month" } | { kind: "last30" } | { kind: "all" };

const DAY = 86_400_000;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

export const shiftDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const mondayOf = (ymd: string) => shiftDays(ymd, -((new Date(`${ymd}T12:00:00Z`).getUTCDay() + 6) % 7));

/** The period a URL asks for. `?period=month|30`, `?all=1` and `?week=YYYY-MM-DD` (any day of that week); no parameter = this week. */
export function parsePeriod(sp: { period?: string; all?: string; week?: string }, today: string): Period {
  if (sp.period === "month") return { kind: "month" };
  if (sp.period === "30") return { kind: "last30" };
  if (sp.all === "1") return { kind: "all" };
  const wk = sp.week && YMD.test(sp.week) && !Number.isNaN(Date.parse(`${sp.week}T12:00:00Z`)) ? sp.week : today;
  return { kind: "week", monday: mondayOf(wk) };
}

/**
 * The days a period covers: `from` is its first day, `until` the day after its last (both Pacific, YYYY-MM-DD), or null for all time.
 * A week runs to its Sunday, so the rest of this week's calls show as upcoming. Month to date and the last 30 days end today:
 * the month starts on the 1st, the last 30 days are today and the 29 days before it.
 */
export function periodDays(p: Period, today: string): { from: string; until: string } | null {
  switch (p.kind) {
    case "all": return null;
    case "week": return { from: p.monday, until: shiftDays(p.monday, 7) };
    case "month": return { from: `${today.slice(0, 8)}01`, until: shiftDays(today, 1) };
    case "last30": return { from: shiftDays(today, -29), until: shiftDays(today, 1) };
  }
}

/** The URL parameters for a period (this week is the default, so it has none). */
export function periodParams(p: Period, today: string): Record<string, string> {
  switch (p.kind) {
    case "all": return { all: "1" };
    case "month": return { period: "month" };
    case "last30": return { period: "30" };
    case "week": return p.monday === mondayOf(today) ? {} : { week: p.monday };
  }
}
