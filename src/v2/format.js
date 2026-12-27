const MON = { month: 'short', day: 'numeric', timeZone: 'UTC' };
export const dayText = (d, year) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', year ? { ...MON, year: 'numeric' } : MON) : 'No date');
export const rangeText = (r) => (r.from === r.to ? dayText(r.from, true) : `${dayText(r.from, r.from.slice(0, 4) !== r.to.slice(0, 4))} to ${dayText(r.to, true)}`);
export const usd = (n) => `${n < 0 ? '-' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
/** For chart axes: $5K, $12.5K. */
export const usdShort = (n) => `${n < 0 ? '-' : ''}$${Math.abs(n) >= 1000 ? `${Number((Math.abs(n) / 1000).toFixed(1))}K` : Math.abs(n)}`;

/** A metric as words. Nothing to show is "No data", never 0. */
export function show(m) {
  if (!m || m.value === null || m.value === undefined) return 'No data';
  if (m.kind === 'pct') return `${m.value > 0 && m.value < 0.1 ? (m.value * 100).toFixed(1) : Math.round(m.value * 100)}%`;
  if (m.kind === 'money') return usd(m.value) + (m.plus ? '+' : '');
  if (m.kind === 'ratio') return `${m.value.toFixed(m.value >= 10 ? 0 : 1)}x`;
  if (m.kind === 'days') return `${Number(m.value.toFixed(1))} ${m.value === 1 ? 'day' : 'days'}`;
  return m.value.toLocaleString('en-US');
}

export const of = (m) => `${m.num.toLocaleString('en-US')} of ${m.den.toLocaleString('en-US')}`;

/** What sits under the number: its fraction, what's missing, and the small-sample note. */
export function under(m) {
  const out = [];
  if (m.none) return `${m.none}.`;
  if (m.kind === 'pct' && m.den) out.push(`${of(m)}.`);
  if (m.small) out.push('Statistically insignificant.');
  if (m.partial) out.push(`${m.partial}.`);
  if (m.over) out.push('Some of these closes came from calls before these dates.');
  return out.join(' ');
}

export const STATUS = { showed: 'Showed', noshow: 'No-show', cancelled: 'Cancelled', rescheduled: 'Rescheduled', unlogged: 'Not logged', upcoming: 'Upcoming' };
export const RESULT = { follow_up: 'Follow up', lost: 'Lost', closed_won: 'Closed', dq: 'Not a fit', no_offer: 'No offer made', deposit: 'Deposit' };
export const TYPE = { welcome: 'Leap Welcome Call', event: '3-day event' };
export const word = (map, k) => map[k] || (k ? String(k).replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : '');
