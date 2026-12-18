// The rows behind the welcome-call and high-ticket cards (see funnel.ts, which counts them). Takes the connection as an argument
// and has no "server-only" import, so the reconciliation test can run these exact queries against a test database.
import type postgres from "postgres";
import type { FunnelRows, HtPayment, HtPurchase, WelcomeCall } from "./funnel.ts";

// any: callers pass connections configured with their own custom types (db.ts parses numeric as number).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sql = postgres.Sql<any>;

/**
 * `inner` selects rows with contact_id and email_key; this adds the person's name: their GHL contact's, else a contact with the
 * same email, else the name on their latest webinar registration.
 */
const named = (sql: Sql, inner: postgres.PendingQuery<postgres.Row[]>) => sql`
  select y.*,
         coalesce(
           (select g.full_name from trc.ghl_contacts g where g.contact_id = y.contact_id and g.full_name is not null),
           (select g.full_name from trc.ghl_contacts g where lower(g.email) = y.email_key and g.full_name is not null limit 1),
           (select r.full_name from trc.registrations r where lower(r.email) = y.email_key and r.full_name is not null order by r.created_at desc limit 1)
         ) as name
  from (${inner}) y`;

/**
 * A buyer's GHL contact: the contact the engine linked their Whop payment to (its GHL Payment record; a buyer can pay Whop with an
 * email their GHL contact doesn't have, Chris Ailes 12/11), else their registration, else a contact with their email, else the
 * contact on their Shop Pay Payment record.
 */
const contactOf = (sql: Sql) => sql`
  coalesce(
    (select gp.contact_id from trc.paid_payments p join trc.ghl_payments gp on gp.transaction_id = p.id
      where p.email_key = x.email_key and p.source = 'whop' and gp.contact_id is not null order by p.paid_at desc limit 1),
    (select r.contact_id from trc.registrations r where lower(r.email) = x.email_key and r.contact_id is not null order by r.created_at desc limit 1),
    (select g.contact_id from trc.ghl_contacts g where lower(g.email) = x.email_key limit 1),
    (select sc.contact_id from trc.paid_payments p join trc.ghl_payments sc on p.id = 'ghl_payment:' || sc.id
      where p.email_key = x.email_key and p.source <> 'whop' and sc.contact_id is not null limit 1))`;

/** Welcome calls in [from, to), not cancelled, of `host` (a GHL user id; null = everyone's), each with what was bought after it. */
export function welcomeCalls(sql: Sql, from: Date, to: Date, host: string | null): Promise<WelcomeCall[]> {
  return named(sql, sql`
    select x.id, x.email_key, x.contact_id, x.start_at, x.attended, x.host_user_id,
           b.product_group as bought_group, b.first_paid_at as bought_at, b.cash_usd as bought_cash
    from trc.onboarding_attribution x
    left join lateral (
      select p.product_group, p.first_paid_at, p.cash_usd from trc.purchases p
      where p.email_key = x.email_key and trc.is_high_ticket(p.product_group) and p.first_paid_at >= x.start_at
      order by p.first_paid_at limit 1
    ) b on true
    where x.start_at >= ${from} and x.start_at < ${to} and coalesce(x.appointment_status, '') <> 'cancelled'
      and (${host}::text is null or x.host_user_id = ${host})`) as unknown as Promise<WelcomeCall[]>;
}

/**
 * High-ticket purchases whose first payment is in [from, to), every buyer, each with the last welcome call of `host`'s the buyer
 * showed to before paying (a call before the window counts: it's the purchase that has to be in the window).
 */
export function htPurchases(sql: Sql, from: Date, to: Date, host: string | null): Promise<HtPurchase[]> {
  return named(sql, sql`
    select x.email_key, ${contactOf(sql)} as contact_id, x.product_group, x.first_paid_at, x.cash_usd, x.payment_type,
           exists (select 1 from trc.paid_payments p where p.email_key = x.email_key and p.product_group = x.product_group and p.source = 'shop_pay') as shop_pay,
           exists (select 1 from trc.paid_payments p where p.email_key = x.email_key and p.product_group = x.product_group and p.source = 'stripe') as stripe,
           c.start_at as call_at, c.host_user_id as call_host_user_id
    from trc.purchases x
    left join lateral (
      select o.start_at, o.host_user_id from trc.onboarding_attribution o
      where o.email_key = x.email_key and o.start_at <= x.first_paid_at and o.attended
        and (${host}::text is null or o.host_user_id = ${host})
      order by o.start_at desc limit 1
    ) c on true
    where trc.is_high_ticket(x.product_group) and x.first_paid_at >= ${from} and x.first_paid_at < ${to}`) as unknown as Promise<HtPurchase[]>;
}

/**
 * High-ticket payments in [from, to), net of refunds, everyone's (the cash card does not follow the host toggle). The closer is the
 * Shop Pay Sales Call's, else the host of the last welcome call the buyer showed to before paying.
 */
export function htPayments(sql: Sql, from: Date, to: Date): Promise<HtPayment[]> {
  return named(sql, sql`
    select x.id, x.email_key, coalesce(sc.contact_id, ${contactOf(sql)}) as contact_id, x.product_group, x.paid_at, x.net_usd,
           x.source, x.method, pu.payment_type, coalesce(sc.closer, c.host_user_id) as closer, c.start_at as call_at
    from trc.paid_payments x
    -- a Shop Pay payment's buyer (GHL's Payment record) and the closer of their closed Sales Call at or before it (else the latest)
    left join lateral (
      select gp.contact_id, s.closer from trc.ghl_payments gp
      left join lateral (
        select s.closer from trc.sales_calls s
        where s.contact_id = gp.contact_id and s.disposition in ('closed_won', 'deposit')
        order by (s.slot_at <= gp.occurred_at) desc nulls last, s.slot_at desc nulls last limit 1
      ) s on true
      where x.source <> 'whop' and x.id = 'ghl_payment:' || gp.id
    ) sc on true
    left join trc.purchases pu on pu.email_key = x.email_key and pu.product_group = x.product_group
    left join lateral (
      select o.start_at, o.host_user_id from trc.onboarding_attribution o
      where o.email_key = x.email_key and o.start_at <= x.paid_at and o.attended
      order by o.start_at desc limit 1
    ) c on true
    where trc.is_high_ticket(x.product_group) and x.paid_at >= ${from} and x.paid_at < ${to}`) as unknown as Promise<HtPayment[]>;
}

/** All three, one query after another (the pooler does not answer stacked queries; see loadDashboard). */
export async function funnelRows(sql: Sql, from: Date, to: Date, host: string | null): Promise<FunnelRows> {
  const calls = await welcomeCalls(sql, from, to, host);
  const purchases = await htPurchases(sql, from, to, host);
  const payments = await htPayments(sql, from, to);
  return { calls, purchases, payments };
}
