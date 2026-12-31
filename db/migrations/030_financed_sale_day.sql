-- 2026-12-31 (Tyler's card "Which day should the TRC dash count a financed Whop sale?": "Day it was accepted"). A lender (ClarityPay,
-- Splitit...) accepts a sale one day and Whop collects it hours later, often the next day. The engine counts it when it is accepted
-- (D416, his "full close when pending"), so Slack and GHL said Dec 30 for Royal Forcell's $9,997 and this page said Dec 31. A financed
-- Whop payment now counts from the moment on its GHL Payment record, while it is still clearing too, and comes off if it fails.
-- Every other payment keeps its own date. 026's view (renamed _base in 028) with only the Whop half changed; same columns, same order.

create or replace view trc.paid_payments_base as
with landed as (
  select p.*,
         gp.occurred_at as recorded_at,
         -- accepted by the lender, not collected yet, and counted by the engine: GHL's record turns failed if the lender says no
         p.status <> 'paid' and 'pending' in (p.status, coalesce(p.substatus, '')) and gp.occurred_at is not null as clearing
  from trc.whop_payments p
  left join lateral (
    select g.occurred_at from trc.ghl_payments g
    where trc.is_third_party_financing(p.method) and g.transaction_id = p.id and g.processor = 'whop' and g.status = 'succeeded'
      and coalesce(g.type, '') not in ('refund', 'chargeback') and g.amount > 0 and not g.excluded
    order by g.occurred_at nulls last, g.id limit 1
  ) gp on true
),
whop as (
  select p.*,
         -- the day it was accepted: never before its checkout began, never after Whop says it was paid
         least(greatest(p.recorded_at, p.created_at), p.paid_at) as counted_at,
         -- the product's largest paid payment: a product with any payment of $1,000 or more is high ticket, its installments too
         max(p.total_usd - p.refunded_usd) over (partition by coalesce(p.product_id, p.product_title, p.id)) as product_max
  from landed p
  where (p.status = 'paid' or p.clearing)
    and not p.excluded
    and p.total_usd - p.refunded_usd > 0
)
select
  w.id, w.status, w.substatus, w.email, w.whop_user_id, w.product_id, w.product_title, w.plan_id, w.method, w.billing_reason,
  w.created_at, case when w.recorded_at is null then w.paid_at else w.counted_at end as paid_at, w.total_usd, w.refunded_usd, w.financing_installments, w.excluded, w.synced_at,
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
