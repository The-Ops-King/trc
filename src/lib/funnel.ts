// The welcome-call and high-ticket numbers on the webinar tab, and the people behind them (Tyler, 2026-11-30: "If I click on ...
// 'Welcome Calls Attended,' I want to see who those are"). Every card number here is counted from the same rows its popup lists,
// so a popup always adds up to its card: one set of rows (funnel-sql.ts), counted here, listed on the page. Pure functions only,
// so the tests can run them without a database.

/** A Leap Welcome call (or reschedule) in the window, not cancelled, of the toggled host's (trc.welcome_calls). */
export type WelcomeCall = {
  id: string;
  email_key: string | null;      // null: no email on the booking or its contact; such a call is counted nowhere (count distinct skips it)
  contact_id: string | null;
  name: string | null;
  start_at: Date;
  attended: boolean | null;      // GHL's showed / no-show mark, else the Sales Call, else Zoom; null = unknown
  host_user_id: string | null;
  /** The first high-ticket purchase paid on or after this call, by anyone's call (informational: which calls closed). */
  bought_group: string | null;
  bought_at: Date | null;
  bought_cash: number | null;
};

/** A high-ticket purchase (one buyer × one offer) whose first payment is in the window (trc.purchases). */
export type HtPurchase = {
  email_key: string;
  contact_id: string | null;
  name: string | null;
  product_group: string;
  first_paid_at: Date;
  cash_usd: number;              // every payment on it so far, not only the window's
  payment_type: string;
  shop_pay: boolean;
  stripe: boolean;               // paid through Tiffany's own Stripe (migration 026)
  /** The last welcome call the buyer showed to before paying (of the toggled host's); null = none, so not "from calls". */
  call_at: Date | null;
  call_host_user_id: string | null;
};

/** One high-ticket payment in the window, net of refunds (trc.paid_payments: Whop, plus Shop Pay from the Sales Calls). */
export type HtPayment = {
  id: string;
  email_key: string;
  contact_id: string | null;
  name: string | null;
  product_group: string;
  paid_at: Date;
  net_usd: number;
  source: string;                // whop | shop_pay | stripe
  method: string | null;
  payment_type: string | null;   // the purchase's: pif, third_party_financing, payment_plan
  /** Who closed it: the Shop Pay Sales Call's closer, else the host of the last welcome call they showed to before paying. */
  closer: string | null;         // a Sales Call closer key (daniel, nick, tiffany) or a GHL user id
  call_at: Date | null;
};

export type FunnelRows = { calls: WelcomeCall[]; purchases: HtPurchase[]; payments: HtPayment[] };

export type PeriodFunnel = {
  onb_booked: number;
  onb_attended: number;
  onb_unknown: number;
  ht_buyers: number;
  ht_after_onb_attended: number;
  ht_cash: number;
  ht_purchases: number;
  ht_pif: number;
  ht_financing: number;
  ht_plan: number;
};

const distinct = (keys: Array<string | null>) => new Set(keys.filter((k): k is string => k !== null)).size;
const cents = (n: number) => Math.round(n * 100) / 100;

/**
 * People none of whose calls has a result. The show rate leaves these out, so someone who showed and then rebooked (their new call has no
 * result yet) must not be one of them: they would be left out of the people it divides by and still be counted as showed.
 */
function peopleWithNoResult(calls: WelcomeCall[]): number {
  const known = new Set(calls.filter((c) => c.attended !== null).map((c) => c.email_key));
  return distinct(calls.map((c) => c.email_key).filter((k) => !known.has(k)));
}

/** Every number of the section from its rows. */
export function funnelFromRows({ calls, purchases, payments }: FunnelRows): PeriodFunnel {
  return {
    onb_booked: distinct(calls.map((c) => c.email_key)),
    onb_attended: attendedPeople(calls).length,
    onb_unknown: peopleWithNoResult(calls),
    ht_buyers: distinct(purchases.map((p) => p.email_key)),
    ht_after_onb_attended: buyersFromCalls(purchases).length,
    ht_cash: cents(payments.reduce((a, p) => a + p.net_usd, 0)),
    ht_purchases: purchases.length,
    ht_pif: purchases.filter((p) => p.payment_type === "pif").length,
    ht_financing: purchases.filter((p) => p.payment_type === "third_party_financing").length,
    ht_plan: purchases.filter((p) => p.payment_type === "payment_plan").length,
  };
}

/** A person who showed to a welcome call in the window: one row each, however many calls. */
export type AttendedPerson = {
  email_key: string;
  contact_id: string | null;
  name: string | null;
  calls: WelcomeCall[];          // the calls they showed to in the window, earliest first
  bought: { group: string; at: Date; cash: number } | null;   // high ticket bought on or after the first of those calls
};

export function attendedPeople(calls: WelcomeCall[]): AttendedPerson[] {
  const by = new Map<string, WelcomeCall[]>();
  for (const c of calls) {
    if (c.attended !== true || c.email_key === null) continue;
    by.set(c.email_key, [...(by.get(c.email_key) ?? []), c]);
  }
  return [...by.entries()].map(([email_key, cs]) => {
    const sorted = cs.slice().sort((a, b) => +a.start_at - +b.start_at);
    const first = sorted[0]!;
    const named = sorted.find((c) => c.name) ?? first;
    return {
      email_key, contact_id: sorted.find((c) => c.contact_id)?.contact_id ?? null, name: named.name, calls: sorted,
      bought: first.bought_group && first.bought_at ? { group: first.bought_group, at: first.bought_at, cash: first.bought_cash ?? 0 } : null,
    };
  }).sort((a, b) => +b.calls.at(-1)!.start_at - +a.calls.at(-1)!.start_at);
}

/** A high-ticket buyer in the window who showed to a welcome call before paying: one row each, however many offers. */
export type CallBuyer = {
  email_key: string;
  contact_id: string | null;
  name: string | null;
  purchases: HtPurchase[];       // only the ones that followed a call, earliest first
  cash: number;
  call_at: Date;                 // the call before their first purchase
  call_host_user_id: string | null;
};

export function buyersFromCalls(purchases: HtPurchase[]): CallBuyer[] {
  const by = new Map<string, HtPurchase[]>();
  for (const p of purchases) if (p.call_at) by.set(p.email_key, [...(by.get(p.email_key) ?? []), p]);
  return [...by.entries()].map(([email_key, ps]) => {
    const sorted = ps.slice().sort((a, b) => +a.first_paid_at - +b.first_paid_at);
    const first = sorted[0]!;
    return {
      email_key, contact_id: sorted.find((p) => p.contact_id)?.contact_id ?? null, name: sorted.find((p) => p.name)?.name ?? null,
      purchases: sorted, cash: cents(sorted.reduce((a, p) => a + p.cash_usd, 0)), call_at: first.call_at!, call_host_user_id: first.call_host_user_id,
    };
  }).sort((a, b) => +b.purchases[0]!.first_paid_at - +a.purchases[0]!.first_paid_at);
}

/** The people behind high-ticket cash (Tyler, 2026-12-07: names under the number): one row per buyer, summed from the same
 *  payments the card is, largest first, so the rows always add up to the card. */
export type CashPerson = { email_key: string; contact_id: string | null; name: string | null; cash: number };

export function cashByPerson(payments: HtPayment[]): CashPerson[] {
  const by = new Map<string, CashPerson>();
  for (const p of payments) {
    const cur = by.get(p.email_key) ?? { email_key: p.email_key, contact_id: null, name: null, cash: 0 };
    cur.cash = cents(cur.cash + p.net_usd);
    cur.contact_id ??= p.contact_id;
    cur.name ??= p.name;
    by.set(p.email_key, cur);
  }
  return [...by.values()].filter((p) => p.cash !== 0).sort((a, b) => b.cash - a.cash || (a.name ?? a.email_key).localeCompare(b.name ?? b.email_key));
}
