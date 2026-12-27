/**
 * Every date rule /v2 has: named periods, stepping, what to compare with, and chart buckets. Pure functions on YYYY-MM-DD days,
 * which are always Pacific days here. Weeks start on Monday.
 */
const D = 864e5;
const ms = (d) => Date.parse(`${d}T12:00:00Z`);
const iso = (n) => new Date(n).toISOString().slice(0, 10);
export const addDays = (d, n) => iso(ms(d) + n * D);
export const isDay = (d) => /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(ms(d)) && iso(ms(d)) === d;
export const spanOf = (r) => Math.round((ms(r.to) - ms(r.from)) / D) + 1;
const addMonths = (d, n) => {
  const [y, m, day] = d.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return iso(Date.UTC(y, m - 1 + n, Math.min(day, last), 12));
};
const startOf = (unit, d) => {
  if (unit === 'week') return addDays(d, -((new Date(ms(d)).getUTCDay() + 6) % 7)); // Monday
  if (unit === 'month') return `${d.slice(0, 7)}-01`;
  if (unit === 'quarter') return `${d.slice(0, 5)}${String(Math.floor((Number(d.slice(5, 7)) - 1) / 3) * 3 + 1).padStart(2, '0')}-01`;
  if (unit === 'year') return `${d.slice(0, 4)}-01-01`;
  return d;
};
const move = (unit, d, n) => (unit === 'day' ? addDays(d, n) : unit === 'week' ? addDays(d, 7 * n) : addMonths(d, (unit === 'month' ? 1 : unit === 'quarter' ? 3 : 12) * n));
const back = (unit, d) => move(unit, d, -1);
const UNITS = ['day', 'week', 'month', 'quarter', 'year'];
const unitOf = (from, to) => UNITS.find((u) => startOf(u, from) === from && addDays(move(u, from, 1), -1) === to);

/** Dates typed into a link or the picker: real days only, not before calls were tracked, and a year ahead at most. */
function custom(a, b, days, today, start) {
  if (![a, b].every(isDay)) return null;
  let [from, to] = a <= b ? [a, b] : [b, a];
  const far = addDays(today, 366);
  if (to > far) to = far;
  if (start && to >= start && from < start) from = start;
  if (from > to) from = to;
  if (spanOf({ from, to }) > 3660) from = addDays(to, -3659);
  // a whole calendar month is compared with the month before it, however it was picked
  const [a1, b1] = a <= b ? [a, b] : [b, a], unit = !days && to === b1 && unitOf(a1, b1);
  // the dates asked for are kept, so the arrows still step by the full length when tracking started partway in
  return { from, to, whole: { from: a1, to }, ...(unit && { unit, open: to === today }) };
}

/** key: this-day|week|month|quarter|year, last-7|30|60|90|180, last-week|month|quarter|year, next-7|week|month, all, or from_to.
 * from_to_days means it was reached by stepping a number of days, so it isn't a calendar month even when the dates match one. */
export function rangeOf(key, today, start) {
  const [kind, u] = String(key).split('-');
  if (key === 'all') return { from: start, to: today, all: true };
  if (/^\d{4}-\d\d-\d\d_\d{4}-\d\d-\d\d(_days)?$/.test(key)) { const [a, b, days] = key.split('_'); return custom(a, b, !!days, today, start) || rangeOf('last-30', today, start); }
  if (kind === 'this' && UNITS.includes(u)) return { from: startOf(u, today), to: today, unit: u, open: true };
  if (kind === 'last' && ['7', '30', '60', '90', '180'].includes(u)) return { from: addDays(today, 1 - Number(u)), to: today };
  if (kind === 'last' && ['week', 'month', 'quarter', 'year'].includes(u)) { const s = startOf(u, today); return { from: back(u, s), to: addDays(s, -1), unit: u }; }
  if (key === 'next-7') return { from: today, to: addDays(today, 6) };
  if (kind === 'next' && ['week', 'month'].includes(u)) { const s = startOf(u, today), n = u === 'week' ? addDays(s, 7) : addMonths(s, 1); return { from: n, to: addDays(u === 'week' ? addDays(n, 7) : addMonths(n, 1), -1), unit: u }; }
  return rangeOf('last-30', today, start);
}

/**
 * The period one step earlier (-1) or later (1) as a key for rangeOf, or null when there's nothing there to show.
 * Weeks, months and so on move by the calendar; anything else moves by its own length. lastDay is the last day with a call on it.
 */
export function stepOf(range, dir, today, trackedFrom, lastDay = today) {
  if (range.all) return null;
  const { unit } = range, r = range.whole || range, n = spanOf(r) * dir;
  const from = unit ? move(unit, r.from, dir) : addDays(r.from, n);
  const to = unit ? addDays(move(unit, from, 1), -1) : addDays(r.to, n);
  if (dir < 0 ? trackedFrom && to < trackedFrom : from > today && from > lastDay) return null;
  if (unit && from <= today && today <= to) return `this-${unit}`;
  const named = unit ? [`last-${unit}`, `next-${unit}`] : ['last-7', 'last-30', 'last-60', 'last-90', 'last-180', 'next-7'];
  const same = (k) => { const x = rangeOf(k, today, trackedFrom); return x.from === from && x.to === to; };
  return named.find(same) || `${from}_${to}${!unit && unitOf(from, to) ? '_days' : ''}`;
}

/**
 * The period to compare with, or null when there's nothing fair to compare. Dates still to come aren't compared with finished ones.
 * weekdays: same number of days, starting on the same weekday, the closest such dates to the usual period that don't overlap.
 * @param {any} range @param {string | null} trackedFrom @param {string | null} [today] @param {boolean} [weekdays]
 */
export function beforeOf(range, trackedFrom, today = null, weekdays = false) {
  if (range.all || !range.from || !range.to || (today && range.to > today)) return null;
  let r;
  if (range.unit && range.open) r = { from: back(range.unit, range.from), to: back(range.unit, range.to) };
  else if (range.unit) r = { from: back(range.unit, range.from), to: addDays(range.from, -1) };
  else { const n = spanOf(range); r = { from: addDays(range.from, -n), to: addDays(range.from, -1) }; }
  if (weekdays) {
    const n = spanOf(range), gap = Math.max(Math.round((ms(range.from) - ms(r.from)) / D / 7), Math.ceil(n / 7)) * 7;
    r = { from: addDays(range.from, -gap), to: addDays(range.to, -gap) };
  }
  return trackedFrom && r.from < trackedFrom ? null : r;
}

/** Up to 7 days daily, up to 90 weekly, longer monthly, unless a size is asked for. The last bucket is marked when it's still running. */
export function buckets(range, today, size) {
  const n = spanOf(range), unit = size || (n <= 7 ? 'day' : n <= 90 ? 'week' : 'month');
  const out = [];
  for (let s = startOf(unit, range.from); s <= range.to;) {
    const next = unit === 'month' ? addMonths(s, 1) : addDays(s, unit === 'week' ? 7 : 1);
    const end = addDays(next, -1);
    out.push({ from: s < range.from ? range.from : s, to: end > range.to ? range.to : end, running: today >= s && today <= end && unit !== 'day' });
    s = next;
  }
  return { unit, list: out };
}
