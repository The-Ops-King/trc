-- 2026-12-27 (dashboard accuracy audit, approved by Tyler): a welcome call counts on the day it happened. GHL keeps one appointment per
-- booking and moves its time when the prospect rebooks, so trc.onboarding_attribution, one row per appointment at its current time, put a
-- call held on Dec 21 and rebooked to Dec 29 on Dec 29: missing from the 21st and "attended" before it happened. The Sales Calls keep one
-- record per slot, so this view has one row per call: every booking at its current time, plus each earlier slot of it that was held.
-- trc.onboarding_attribution is unchanged (the setter report asks a different question of it: did this booking ever lead to a call).
create view trc.welcome_calls as
with rec as (
  select s.appointment_id, s.slot_at, s.disposition is not null or s.recording_url is not null as filed,
         -- a result last saved hours before the slot isn't about the slot. A cancellation is: those come ahead of time
         case when s.updated_at < s.slot_at - interval '3 hours' and s.outcome is distinct from 'cancelled' then null else s.outcome end as outcome,
         -- a moved booking's new record can be filed with the old call's recording and result, and then says nothing about its own slot:
         coalesce(s.updated_at < s.slot_at - interval '3 hours', false)                                      -- it was filed before the slot
         or s.recording_url is not null and (
           s.slot_at > min(s.slot_at) filter (where coalesce(s.outcome, '') not in ('no_show', 'cancelled'))
             over (partition by s.appointment_id, s.recording_url)                                           -- an earlier slot has the recording
           or exists (select 1 from trc.sales_calls e                                                        -- an earlier slot was held and has
             where e.appointment_id = s.appointment_id and e.slot_at < s.slot_at - interval '30 minutes'     -- no recording, so this may be its
               and e.recording_url is null and coalesce(e.outcome, '') not in ('no_show', 'cancelled')       -- own, unless Zoom saw a meeting
               and (e.disposition is not null or e.outcome = 'showed'))                                      -- at this slot
             and not exists (select 1 from trc.zoom_instances i
               where i.appointment_id = s.appointment_id and i.start_at between s.slot_at - interval '1 hour' and s.slot_at + interval '1 hour')
         ) as carried
  from trc.sales_calls s
  where s.slot_at is not null
),
slot as (
  select appointment_id, slot_at,
         bool_or(not carried and (filed or coalesce(outcome, '') = 'showed')) and not bool_or(coalesce(outcome, '') in ('no_show', 'cancelled')) as held,
         bool_or(coalesce(outcome, '') = 'no_show') as no_show
  from rec
  where slot_at <= now()
  group by appointment_id, slot_at
)
-- each booking at its current time
select
  x.id, x.id as appointment_id, x.contact_id, x.email_key, x.start_at, x.host_user_id, x.appointment_status, x.session_at, true as current_slot,
  -- a cancelled booking is no call, unless its Sales Call says the call took place (closed and paid, then cancelled in GHL)
  coalesce(x.appointment_status, '') = 'cancelled' and not coalesce(s.held, false) as cancelled,
  case ev.attended_by when 'ghl' then x.appointment_status = 'showed' when 'sales_call' then s.held when 'zoom' then x.zoom_attended when 'no_meeting' then false end as attended,
  ev.attended_by
from trc.onboarding_attribution x
left join lateral (
  select bool_or(s.held) as held, bool_or(s.no_show) as no_show from slot s
  where s.appointment_id = x.id and s.slot_at between x.start_at - interval '30 minutes' and x.start_at + interval '30 minutes'
) s on true
-- a status this dashboard wrote before the booking's current time was about the time it had then
left join lateral (
  select true as stale from trc.welcome_status_writes w where w.appointment_id = x.id and w.status = x.appointment_status and w.written_at < x.start_at
) w on true
cross join lateral (
  select case
    when x.start_at > now() then null                       -- not yet: nobody has attended or missed it
    -- GHL's mark wins, unless this dashboard wrote it from a Sales Call for another slot (what happened before this migration)
    when x.appointment_status in ('showed', 'noshow') and w.stale is null and not (x.appointment_status = 'showed' and not coalesce(s.held, false) and exists (
      select 1 from trc.welcome_status_writes w where w.appointment_id = x.id and w.status = 'showed' and w.evidence = 'sales_call'
    )) then 'ghl'
    when s.held or s.no_show then 'sales_call'
    -- Zoom's mark is on the booking, whichever of its slots the meeting was for: read it only when every meeting was for this one, near it
    -- and not nearer another slot of the booking
    when x.zoom_attended is not null and not exists (
      select 1 from trc.zoom_instances i where i.appointment_id = x.id and (
        i.start_at not between x.start_at - interval '3 hours' and x.start_at + interval '3 hours'
        or exists (select 1 from trc.sales_calls o where o.appointment_id = x.id and o.slot_at not between x.start_at - interval '30 minutes' and x.start_at + interval '30 minutes'
          and abs(extract(epoch from i.start_at - o.slot_at)) < abs(extract(epoch from i.start_at - x.start_at))))
    ) then 'zoom'
    when x.attended_by = 'no_meeting' then 'no_meeting'
  end as attended_by
) ev
union all
-- the earlier slots it was moved from, when the call was held there first
select
  x.id || '@' || to_char(s.slot_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI'), x.id, x.contact_id, x.email_key, s.slot_at, x.host_user_id, x.appointment_status,
  r.session_at, false, false, true, 'sales_call'
from slot s
join trc.onboarding_attribution x on x.id = s.appointment_id
left join lateral (
  select r.session_at from trc.registrations r
  where lower(r.email) = x.email_key and r.session_at is not null and r.session_at <= s.slot_at
  order by r.session_at desc limit 1
) r on true
where s.held and s.slot_at not between x.start_at - interval '30 minutes' and x.start_at + interval '30 minutes'
  -- a slot nudged by a few minutes is the same call: the first of them stands for it
  and not exists (select 1 from slot e where e.appointment_id = s.appointment_id and e.held and e.slot_at < s.slot_at and e.slot_at >= s.slot_at - interval '30 minutes');

-- One buyer is one person, whichever email they pay with, and a deposit on a high-ticket sale is high ticket.
-- The engine links each payment to a GHL contact (its GHL Payment record; on Whop the record's transaction id is the payment's id).
-- Until now payments were grouped by the email typed at checkout, so a buyer who paid with two emails was two people and neither may have
-- matched their call; and a $500 deposit sold as its own Whop product was under the $1,000 line, so it was counted nowhere.
alter view trc.paid_payments rename to paid_payments_base;   -- 026's rules, one row per payment, by checkout email

create view trc.paid_payments as
with linked as (
  select b.*, gp.contact_id as own_contact, gp.type as record_type
  from trc.paid_payments_base b
  left join lateral (
    select g.contact_id, g.type from trc.ghl_payments g
    where (b.source = 'whop' and g.transaction_id = b.id) or (b.source <> 'whop' and b.id = 'ghl_payment:' || g.id)
    order by g.contact_id is null, g.id limit 1
  ) gp on true
),
known as (
  select l.*,
         -- the payment's own link, else another payment's with the same email, else their registration, else a contact with the email
         coalesce(
           l.own_contact,
           case when l.email_key is not null then max(l.own_contact) over (partition by l.email_key) end,
           (select r.contact_id from trc.registrations r where lower(r.email) = l.email_key and r.contact_id is not null order by r.created_at desc limit 1),
           (select g.contact_id from trc.ghl_contacts g where lower(g.email) = l.email_key limit 1)
         ) as person,
         exists (select 1 from trc.registrations r where lower(r.email) = l.email_key and r.session_at is not null) as registered
  from linked l
),
grouped as (
  select k.*,
         -- all of a person's payments go under one email: one they registered for a webinar with if there is one, else their first
         first_value(k.email_key) over (partition by coalesce(k.person, k.email_key, k.id) order by k.registered desc, k.email_key like 'contact:%', k.paid_at, k.id) as person_key,
         -- a payment the engine recorded as a deposit, from someone a closer closed. A $97 sale to the same person is not a deposit
         k.source = 'whop' and k.product_group = 'other' and k.record_type = 'deposit' and exists (
           select 1 from trc.sales_calls s where s.contact_id = k.person and s.disposition in ('closed_won', 'deposit')) as is_deposit,
         min(k.product_group) filter (where trc.is_high_ticket(k.product_group)) over (partition by coalesce(k.person, k.email_key, k.id)) as ht_first,
         max(k.product_group) filter (where trc.is_high_ticket(k.product_group)) over (partition by coalesce(k.person, k.email_key, k.id)) as ht_last
  from known k
)
select
  id, status, substatus, email, whop_user_id, product_id, product_title, plan_id, method,
  case when is_deposit then 'whop_balance_due' else billing_reason end as billing_reason,   -- the rest is still owed
  created_at, paid_at, total_usd, refunded_usd, financing_installments, excluded, synced_at,
  person_key as email_key, net_usd,
  -- the deposit belongs to the offer they bought, when they bought one
  case when is_deposit then case when ht_first = ht_last then ht_first else 'high_ticket' end else product_group end as product_group,
  source, person as contact_id
from grouped;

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
         and not bool_or(coalesce(billing_reason, '') in ('shop_pay_balance_due', 'stripe_balance_due', 'whop_balance_due')) then 'pif'
    else 'payment_plan'
  end as payment_type,
  max(contact_id) as contact_id
from trc.paid_payments
group by email_key, product_group;

drop view trc.purchase_attribution;   -- made again to carry contact_id, and to find the webinar under any of the buyer's emails
create view trc.purchase_attribution as
select pu.*, r.session_at
from trc.purchases pu
left join (select email_key, array_agg(distinct lower(email)) as emails from trc.paid_payments where email is not null group by email_key) pe on pe.email_key = pu.email_key
left join lateral (
  select session_at from trc.registrations r
  where r.session_at is not null and r.session_at <= pu.first_paid_at
    and (lower(r.email) = pu.email_key or lower(r.email) = any(pe.emails) or r.contact_id = pu.contact_id)
  order by r.session_at desc limit 1
) r on true;
