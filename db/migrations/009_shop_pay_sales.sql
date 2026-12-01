-- 2026-11-29 (Tyler): Tiffany's high-ticket sales close through Shop Pay, which the dashboard has no access to yet ("we're using the
-- slack messages. we don't have shop pay access yet. just use the confirmed sales and put them in the dash"). Her confirmed closes are
-- filed on GHL's TRC Sales Call records (closer tiffany, disposition closed_won, Cash Collected, Payment Terms "Shop Pay"), which
-- trc.sales_calls already holds. Those become payments here, beside Whop's, so every number built on trc.paid_payments (cash,
-- high-ticket buyers and purchases, payment type, webinar attribution, LTV) counts them.
--
-- A Sales Call counts as a Shop Pay payment when: its disposition is closed_won or deposit, Cash Collected is above zero, and its
-- Payment Terms say Shop Pay. Payment Terms is what keeps a Whop close (Nick's) from being counted twice: those are already in Whop.
-- Paid on the call's slot, for its Cash Collected. When Shopify is connected, its orders replace this branch.

-- The Sales Call's Package as a product group, the same groups as trc.product_group. A close with no package is high ticket (a
-- closer sells nothing else) but which one is not known, so it gets its own group rather than a guess.
create function trc.package_group(package text) returns text
language sql immutable as $$
  select case
    when package is null or package = '' then 'high_ticket'
    when package ~* '4m|mastermind' then 'mastermind'
    when package ~* 'ignite' then 'ignite'
    else 'other'
  end
$$;

-- High ticket = Ignite, Mastermind, or a closer's sale whose package is not filed. One rule, used by every query.
create function trc.is_high_ticket(product_group text) returns boolean
language sql immutable as $$
  select coalesce(product_group, '') in ('ignite', 'mastermind', 'high_ticket')
$$;

-- Shop Pay Installments is consumer financing (the merchant is paid up front, the buyer pays the lender).
create or replace function trc.is_third_party_financing(method text) returns boolean
language sql immutable as $$
  select coalesce(method, '') = any (array['sezzle', 'klarna', 'afterpay_clearpay', 'splitit', 'claritypay', 'affirm', 'shop_pay_installments'])
$$;

-- Same columns, same order (views built on it stay as they are), plus where each payment comes from.
create or replace view trc.paid_payments as
select
  p.*,
  lower(p.email) as email_key,
  p.total_usd - p.refunded_usd as net_usd,
  trc.product_group(p.product_title) as product_group,
  'whop'::text as source
from trc.whop_payments p
where p.status = 'paid'
  and not p.excluded
  and p.total_usd - p.refunded_usd > 0
union all
select
  'sales_call:' || sc.id                                as id,
  'paid'::text                                          as status,
  null::text                                            as substatus,
  coalesce(g.email, a.email)                            as email,
  null::text                                            as whop_user_id,
  null::text                                            as product_id,
  sc.package                                            as product_title,
  null::text                                            as plan_id,
  case when sc.payment_terms ~* 'install|affirm' then 'shop_pay_installments' else 'shop_pay' end as method,
  -- less collected than sold: the rest is still owed, so it is a payment plan, never paid in full
  case when sc.contract_value > sc.cash_collected then 'shop_pay_balance_due' end as billing_reason,
  coalesce(sc.created_at, sc.slot_at)                   as created_at,
  sc.slot_at                                            as paid_at,
  sc.cash_collected                                     as total_usd,
  0::numeric(12, 2)                                     as refunded_usd,
  null::int                                             as financing_installments,
  false                                                 as excluded,
  sc.synced_at                                          as synced_at,
  coalesce(lower(coalesce(g.email, a.email)), 'contact:' || sc.contact_id, 'sales_call:' || sc.id) as email_key,
  sc.cash_collected                                     as net_usd,
  trc.package_group(sc.package)                         as product_group,
  'shop_pay'::text                                      as source
from trc.sales_calls sc
left join trc.ghl_contacts g on g.contact_id = sc.contact_id
left join trc.appointments a on a.id = sc.appointment_id
where sc.disposition in ('closed_won', 'deposit')
  and sc.cash_collected > 0
  and sc.slot_at is not null
  and sc.payment_terms ~* 'shop\s*pay';

-- Unchanged, except that a Shop Pay sale with a balance still owed is a payment plan.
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
         and not bool_or(coalesce(billing_reason, '') = 'shop_pay_balance_due') then 'pif'
    else 'payment_plan'
  end as payment_type
from trc.paid_payments
group by email_key, product_group;
