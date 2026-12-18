-- 2026-12-18 (James's December audit, Tyler's card): Tiffany also sells through her own Stripe (payment links: Michelle Lester $9,497,
-- Vicky Porter $9,997, Abby Jerin $12,000, OJ Linney $9,997 = the $41,491 the dash was missing). Neither Whop nor Shopify sees those,
-- so they were counted nowhere. The engine now records each one as a GHL Payment record with processor `stripe` (by hand until a
-- Stripe feed exists), and this view reads them exactly as it reads Shopify's: a second source next to Shop Pay, `source = 'stripe'`,
-- `method = 'stripe'`. Refunds and the high-ticket test are per processor, so a Stripe refund never comes off a Shop Pay sale.
-- Only the view changes; same columns, same order.

create or replace view trc.paid_payments as
with whop as (
  select p.*,
         -- the product's largest paid payment: a product with any payment of $1,000 or more is high ticket, its installments too
         max(p.total_usd - p.refunded_usd) over (partition by coalesce(p.product_id, p.product_title, p.id)) as product_max
  from trc.whop_payments p
  where p.status = 'paid'
    and not p.excluded
    and p.total_usd - p.refunded_usd > 0
)
select
  w.id, w.status, w.substatus, w.email, w.whop_user_id, w.product_id, w.product_title, w.plan_id, w.method, w.billing_reason,
  w.created_at, w.paid_at, w.total_usd, w.refunded_usd, w.financing_installments, w.excluded, w.synced_at,
  lower(w.email) as email_key,
  w.total_usd - w.refunded_usd as net_usd,
  case
    when trc.product_group(w.product_title) <> 'other' then trc.product_group(w.product_title)
    when w.product_max >= trc.high_ticket_min() then 'high_ticket'
    else 'other'
  end as product_group,
  'whop'::text as source
from whop w
union all
select
  'ghl_payment:' || sp.id                               as id,
  'paid'::text                                          as status,
  null::text                                            as substatus,
  sp.email                                              as email,
  null::text                                            as whop_user_id,
  null::text                                            as product_id,
  sp.package                                            as product_title,
  null::text                                            as plan_id,
  case when sp.processor = 'stripe' then 'stripe'
       when sp.payment_terms ~* 'install|affirm' then 'shop_pay_installments' else 'shop_pay' end as method,
  -- a deposit or an installment: the rest is still owed, so it is a payment plan, never paid in full
  case when sp.type in ('deposit', 'installment') then case when sp.processor = 'stripe' then 'stripe_balance_due' else 'shop_pay_balance_due' end end as billing_reason,
  sp.occurred_at                                        as created_at,
  sp.occurred_at                                        as paid_at,
  sp.amount                                             as total_usd,
  sp.refunded::numeric(12, 2)                           as refunded_usd,
  null::int                                             as financing_installments,
  false                                                 as excluded,
  sp.synced_at                                          as synced_at,
  coalesce(lower(sp.email), 'contact:' || sp.contact_id, 'ghl_payment:' || sp.id) as email_key,
  (sp.amount - sp.refunded)::numeric(12, 2)             as net_usd,
  case
    when trc.package_group(sp.package) in ('ignite', 'mastermind') then trc.package_group(sp.package)
    when sp.buyer_max >= trc.high_ticket_min() or sp.closed then 'high_ticket'
    else 'other'
  end                                                   as product_group,
  case when sp.processor = 'stripe' then 'stripe' else 'shop_pay' end::text as source
from (
  select gp.*, g.email, sc.package, sc.payment_terms, sc.closed,
         max(gp.amount) over (partition by gp.processor, coalesce(gp.contact_id, gp.id)) as buyer_max,
         -- the buyer's refunds, taken off their newest payments first
         least(gp.amount, greatest(0, coalesce(rf.total, 0)
           - coalesce(sum(gp.amount) over (partition by gp.processor, coalesce(gp.contact_id, gp.id) order by gp.occurred_at desc, gp.id desc
                                           rows between unbounded preceding and 1 preceding), 0))) as refunded
  from trc.ghl_payments gp
  left join trc.ghl_contacts g on g.contact_id = gp.contact_id
  left join lateral (
    select sum(abs(r.amount)) as total from trc.ghl_payments r
    where r.contact_id = gp.contact_id and r.processor = gp.processor and not r.excluded
      and (r.type in ('refund', 'chargeback') or r.amount < 0) and coalesce(r.status, '') not in ('failed', 'pending')
  ) rf on true
  -- the buyer's closed Sales Call at or before the payment (else their latest) names the package and whether it was Shop Pay
  -- Installments; it no longer makes a payment
  left join lateral (
    select s.package, s.payment_terms, true as closed from trc.sales_calls s
    where s.contact_id = gp.contact_id and s.disposition in ('closed_won', 'deposit')
    order by (s.slot_at <= gp.occurred_at) desc nulls last, s.slot_at desc nulls last limit 1
  ) sc on true
  where gp.processor in ('shopify', 'stripe')
    and not gp.excluded
    and gp.status = 'succeeded'
    and coalesce(gp.type, '') not in ('refund', 'chargeback')
    and gp.amount > 0
    and gp.occurred_at is not null
) sp
where sp.amount - sp.refunded > 0;

-- A Stripe deposit or installment leaves a balance due, as a Shop Pay one does (009's rule read only 'shop_pay_balance_due').
create or replace view trc.purchases as
select
  email_key,
  product_group,
  min(paid_at) as first_paid_at,
  max(paid_at) as last_paid_at,
  count(*) as payment_count,
  sum(net_usd) as cash_usd,
  case
    when bool_or(trc.is_third_party_financing(method)) then 'third_party_financing'
    when max(paid_at) - min(paid_at) <= interval '7 days'
         and not bool_or(coalesce(billing_reason, '') like 'subscription%')
         and not bool_or(coalesce(billing_reason, '') in ('shop_pay_balance_due', 'stripe_balance_due')) then 'pif'
    else 'payment_plan'
  end as payment_type
from trc.paid_payments
group by email_key, product_group;
