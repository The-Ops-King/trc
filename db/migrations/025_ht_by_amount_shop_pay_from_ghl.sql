-- 2026-12-11 (Tyler, from Jay's "the high ticket buyers is not updated in real time"). Two causes, both fixed here:
--
-- 1. High ticket was decided by the Whop product's title: only "Ignite", "Mastermind" or "4M" counted, so a high-ticket sale under any
--    other product name (Chris Ailes's $8,888 "Clarity Investment with Coaching", Whop's "9997 **" and "3500") was "other" and never
--    showed. High ticket is now decided by amount: a Whop product is high ticket when any paid payment of it is $1,000 or more (so the
--    smaller installments of that product count too). Ignite / Mastermind by title still name which one.
--
-- 2. Shop Pay sales were read from the closer's GHL Sales Call (Payment Terms "Shop Pay"), so a sale showed only once a Sales Call was
--    filed, and a Sales Call filed as Shop Pay for a sale paid on Whop counted twice (Lupita Palma: Whop $7,777 plus a "Shop Pay" Sales
--    Call). They are now read from GHL's Payment records (custom_objects.trc_payment), the record the engine writes for every payment it
--    receives from Shopify (and the one every engine report reads cash from). Whop stays read from Whop itself, so only the Payment
--    records whose processor is not Whop are read here. The Sales Call now only names the package (Ignite / Mastermind) and whether it
--    was Shop Pay Installments. Only processor shopify is read (a relay under another name, Zapier or Commas, could be a Whop payment).
--    A Shop Pay buyer is high ticket when any of their Shopify payments is $1,000 or more, or a closer closed them (a closed Sales
--    Call), so a deposit or installment under $1,000 counts with the rest. A refund (its own record, negative amount) comes off the
--    buyer's newest payments first, as Whop's refunded amount does; a payment refunded in full no longer counts.

create table trc.ghl_payments (
  id              text primary key,            -- the GHL record id
  transaction_id  text,                        -- the processor's payment id (Shopify order id, or sales_call:<id> for the 11/23-12/2 history)
  processor       text,                        -- whop, shopify, commas, zapier
  type            text,                        -- deposit, installment, balance, paid_in_full, refund, chargeback
  status          text,                        -- succeeded, failed, refunded, disputed, pending
  amount          numeric(12, 2),
  occurred_at     timestamptz,
  contact_id      text,                        -- GHL contact id
  excluded        boolean not null default false,  -- a test or team buyer (people.ts isTestOrTeam), as Whop's
  synced_at       timestamptz not null default now()
);
create index ghl_payments_contact_idx on trc.ghl_payments (contact_id);
alter table trc.ghl_payments enable row level security;

-- The group of a high-ticket sale with no Ignite / Mastermind in its name.
create or replace function trc.is_high_ticket(product_group text) returns boolean
language sql immutable as $$
  select coalesce(product_group, '') in ('ignite', 'mastermind', 'high_ticket')
$$;

-- $1,000 or more is high ticket (the $97 LEAP, the $7 / $34 event tickets and the like are not).
create function trc.high_ticket_min() returns numeric language sql immutable as $$ select 1000::numeric $$;

-- Same columns, same order as before (views built on it stay as they are).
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
  case when sp.payment_terms ~* 'install|affirm' then 'shop_pay_installments' else 'shop_pay' end as method,
  -- a deposit or an installment: the rest is still owed, so it is a payment plan, never paid in full
  case when sp.type in ('deposit', 'installment') then 'shop_pay_balance_due' end as billing_reason,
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
  'shop_pay'::text                                      as source
from (
  select gp.*, g.email, sc.package, sc.payment_terms, sc.closed,
         max(gp.amount) over (partition by coalesce(gp.contact_id, gp.id)) as buyer_max,
         -- the buyer's refunds, taken off their newest payments first
         least(gp.amount, greatest(0, coalesce(rf.total, 0)
           - coalesce(sum(gp.amount) over (partition by coalesce(gp.contact_id, gp.id) order by gp.occurred_at desc, gp.id desc
                                           rows between unbounded preceding and 1 preceding), 0))) as refunded
  from trc.ghl_payments gp
  left join trc.ghl_contacts g on g.contact_id = gp.contact_id
  left join lateral (
    select sum(abs(r.amount)) as total from trc.ghl_payments r
    where r.contact_id = gp.contact_id and r.processor = 'shopify' and not r.excluded
      and (r.type in ('refund', 'chargeback') or r.amount < 0) and coalesce(r.status, '') not in ('failed', 'pending')
  ) rf on true
  -- the buyer's closed Sales Call at or before the payment (else their latest) names the package and whether it was Shop Pay
  -- Installments; it no longer makes a payment
  left join lateral (
    select s.package, s.payment_terms, true as closed from trc.sales_calls s
    where s.contact_id = gp.contact_id and s.disposition in ('closed_won', 'deposit')
    order by (s.slot_at <= gp.occurred_at) desc nulls last, s.slot_at desc nulls last limit 1
  ) sc on true
  where gp.processor = 'shopify'
    and not gp.excluded
    and gp.status = 'succeeded'
    and coalesce(gp.type, '') not in ('refund', 'chargeback')
    and gp.amount > 0
    and gp.occurred_at is not null
) sp
where sp.amount - sp.refunded > 0;
