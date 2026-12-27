-- 2026-12-27 (dashboard accuracy audit, approved by Tyler): a welcome call counts on the day it happened. GHL keeps one appointment per
-- booking and moves its time when the prospect rebooks, so trc.onboarding_attribution, one row per appointment at its current time, put a
-- call held on Dec 21 and rebooked to Dec 29 on Dec 29: missing from the 21st and "attended" before it happened. The Sales Calls keep one
-- record per slot, so this view has one row per call: every booking at its current time, plus each earlier slot of it that was held.
-- trc.onboarding_attribution is unchanged (the setter report asks a different question of it: did this booking ever lead to a call).
--
-- What says a call happened on a slot, in this order: GHL's own mark, the slot's Sales Call, the Zoom meeting at that slot (a prospect
-- stayed 5 minutes; only the team and bots = nobody came), no Zoom meeting opened at all (017). The sales tab reads the same evidence
-- per slot (sales-tracker.ts classify).
create view trc.welcome_calls as
with booked as (
  select appointment_id, slot_at, bool_and(left_empty) as left_empty   -- moved away from with nothing filed: a meeting is that slot's last
  from (
    select appointment_id, slot_at, coalesce(outcome, '') = 'rescheduled' and disposition is null and recording_url is null as left_empty from trc.sales_calls where slot_at is not null
    union all select id, start_at, false from trc.appointments where kind = 'onboarding'
  ) b group by appointment_id, slot_at
),
-- each Zoom meeting belongs to the nearest slot of its booking, within 3 hours (CALL_MATCH_MS). The rebuild stores only prospects as
-- attendees (zoom-webhook.ts), so who is there is the prospect. True = held, false = nobody came, null = they came only briefly
zoom as (
  select i.appointment_id, n.slot_at,
         case when bool_or(coalesce(p.minutes, 0) >= 5) then true when not bool_or(p.minutes is not null) then false end as showed
  from trc.zoom_instances i
  cross join lateral (
    select k.slot_at from booked k where k.appointment_id = i.appointment_id order by i.start_at not between k.slot_at - interval '3 hours' and k.slot_at + interval '3 hours', k.left_empty, abs(extract(epoch from i.start_at - k.slot_at)) limit 1
  ) n
  left join lateral (select max(za.minutes) as minutes from trc.zoom_attendees za where za.instance_uuid = i.uuid) p on true
  where i.kind = 'onboarding' and i.start_at between n.slot_at - interval '3 hours' and n.slot_at + interval '3 hours'
  group by i.appointment_id, n.slot_at
),
rec as (
  select s.appointment_id, s.slot_at, s.disposition is not null or s.recording_url is not null as filed,
         -- a result last saved hours before the slot isn't about the slot. A cancellation is: those come ahead of time
         case when s.updated_at < s.slot_at - interval '3 hours' and s.outcome is distinct from 'cancelled' then null else s.outcome end as outcome,
         s.outcome = 'showed' or s.disposition is not null as says_showed,
         -- a moved booking's new record can be filed with the old call's recording and result, and then says nothing about its own slot:
         coalesce(s.updated_at < s.slot_at - interval '3 hours', false)                                      -- it was filed before the slot
         or s.recording_url is not null and (
           coalesce(s.slot_at > min(s.slot_at) filter (where coalesce(s.outcome, '') not in ('no_show', 'cancelled'))
             over (partition by s.appointment_id, s.recording_url), false)                                   -- an earlier slot has the recording
           or exists (select 1 from trc.sales_calls e                                                        -- an earlier slot was held and has
             where e.appointment_id = s.appointment_id and e.slot_at < s.slot_at - interval '30 minutes'     -- no recording, so this may be it
               and e.recording_url is null and coalesce(e.outcome, '') not in ('no_show', 'cancelled')
               and (e.disposition is not null or e.outcome = 'showed'))
         ) as carried
  from trc.sales_calls s
  where s.slot_at is not null
),
slot as (
  select r.appointment_id, r.slot_at,
         bool_or(not r.carried and (r.filed or coalesce(r.outcome, '') = 'showed')) and not bool_or(coalesce(r.outcome, '') in ('no_show', 'cancelled')) as filed_held,
         bool_or(coalesce(r.outcome, '') = 'no_show') as no_show,
         bool_or(coalesce(r.outcome, '') in ('no_show', 'cancelled')) as filed_not_held,
         bool_or(coalesce(r.outcome, '') = 'rescheduled') as rescheduled,
         bool_or(coalesce(r.says_showed, false)) as says_showed
  from rec r
  where r.slot_at <= now()
  group by r.appointment_id, r.slot_at
),
-- the slots a call was held on
held as (
  select s.appointment_id, s.slot_at, case when s.filed_held then 'sales_call' else 'zoom' end as held_by
  from slot s left join zoom z on z.appointment_id = s.appointment_id and z.slot_at = s.slot_at
  where s.filed_held or (z.showed and not s.filed_not_held)
)
-- each booking at its current time
select
  x.id, x.id as appointment_id, x.contact_id, x.email_key, x.start_at, x.host_user_id, x.appointment_status, x.session_at, true as current_slot,
  -- a cancelled booking is no call, unless its Sales Call says the call took place (closed and paid, then cancelled in GHL)
  coalesce(x.appointment_status, '') = 'cancelled' and not coalesce(s.filed_held, false) as cancelled,
  case ev.attended_by when 'ghl' then x.appointment_status = 'showed' when 'sales_call' then s.filed_held when 'zoom' then z.showed when 'no_meeting' then false end as attended,
  ev.attended_by
from trc.onboarding_attribution x
left join lateral (
  select bool_or(s.filed_held) as filed_held, bool_or(s.no_show) as no_show, bool_or(s.rescheduled) as rescheduled, bool_or(s.says_showed) as says_showed from slot s
  where s.appointment_id = x.id and s.slot_at between x.start_at - interval '30 minutes' and x.start_at + interval '30 minutes'
) s on true
left join lateral (
  select count(z.slot_at) > 0 as met,
         -- a booking with Zoom's verdict and no meeting on file: it stands, as it did before this view, unless the booking had another slot it may be about
         case when exists (select 1 from trc.zoom_instances i where i.appointment_id = x.id) then bool_or(z.showed)
              when not exists (select 1 from trc.sales_calls o where o.appointment_id = x.id and o.slot_at not between x.start_at - interval '30 minutes' and x.start_at + interval '30 minutes')
              then x.zoom_attended end as showed
  from zoom z
  where z.appointment_id = x.id and z.slot_at between x.start_at - interval '30 minutes' and x.start_at + interval '30 minutes'
) z on true
-- a status this dashboard wrote before the booking's current time was about the time it had then
left join lateral (
  select true as stale from trc.welcome_status_writes w where w.appointment_id = x.id and w.status = x.appointment_status and w.written_at < x.start_at
) w on true
cross join lateral (
  select case
    when x.start_at > now() then null                       -- not yet: nobody has attended or missed it
    -- GHL's mark wins, unless this dashboard wrote it from a Sales Call for another slot (what happened before this migration)
    when x.appointment_status in ('showed', 'noshow') and w.stale is null and not (x.appointment_status = 'showed' and not coalesce(s.filed_held, false) and exists (
      select 1 from trc.welcome_status_writes w where w.appointment_id = x.id and w.status = 'showed' and w.evidence = 'sales_call'
    )) then 'ghl'
    when s.filed_held or s.no_show then 'sales_call'
    -- nobody came to this slot's meeting, but the prospect was in another of the booking's meetings within 3 hours: which slot that was for
    -- isn't certain, so it is left for a person
    when z.showed or (not z.showed and not exists (
      select 1 from trc.zoom_instances i join trc.zoom_attendees za on za.instance_uuid = i.uuid and za.minutes >= 5
      where i.appointment_id = x.id and i.start_at between x.start_at - interval '3 hours' and x.start_at + interval '3 hours'
    )) then 'zoom'
    when s.rescheduled then null
    -- 017's rule, for this slot: a past Zoom call nobody opened a meeting for, once Zoom has reported since. Not when its Sales Call says
    -- they showed, though that may be an earlier call's result: the two disagree, so a person decides
    when not z.met and not coalesce(s.says_showed, false)
      and (x.zoom_attended is null or exists (select 1 from trc.zoom_instances i where i.appointment_id = x.id))   -- a verdict with no meeting on file: one was opened
      and not exists (select 1 from trc.zoom_instances i where i.appointment_id = x.id and i.start_at between x.start_at - interval '3 hours' and x.start_at + interval '3 hours')
      and x.meeting_url ~* '^https?://([a-z0-9-]+\.)?zoom\.us/'
      and x.start_at >= timestamptz '2026-11-11 17:10:00+00'
      and x.start_at < now() - interval '3 hours'
      and exists (select 1 from trc.zoom_events e where e.received_at > x.start_at + interval '3 hours')
      then 'no_meeting'
  end as attended_by
) ev
union all
-- the earlier slots it was moved from, when the call was held there first
select
  x.id || '@' || to_char(s.slot_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI'), x.id, x.contact_id, x.email_key, s.slot_at, x.host_user_id, x.appointment_status,
  r.session_at, false, false, true, s.held_by
from held s
join trc.onboarding_attribution x on x.id = s.appointment_id
left join lateral (
  select r.session_at from trc.registrations r
  where lower(r.email) = x.email_key and r.session_at is not null and r.session_at <= s.slot_at
  order by r.session_at desc limit 1
) r on true
where s.slot_at not between x.start_at - interval '30 minutes' and x.start_at + interval '30 minutes'
  -- a slot nudged by a few minutes is the same call: the first of them stands for it
  and not exists (select 1 from held e where e.appointment_id = s.appointment_id and e.slot_at < s.slot_at and e.slot_at >= s.slot_at - interval '30 minutes');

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
person as (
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
-- a payment with no email goes by its contact, else it stands alone: no email says nothing about whose it is
known as (
  select p.*, coalesce(p.email_key, 'contact:' || p.person, 'payment:' || p.id) as payer from person p
),
grouped as (
  select k.*,
         -- all of a person's payments go under one email: one they registered for a webinar with if there is one, else their first
         first_value(k.payer) over (partition by coalesce(k.person, k.payer) order by k.registered desc, k.payer like 'contact:%', k.paid_at, k.id) as person_key,
         -- a payment the engine recorded as a deposit, from someone a closer closed. A $97 sale to the same person is not a deposit
         k.source = 'whop' and k.product_group = 'other' and k.record_type = 'deposit' and exists (
           select 1 from trc.sales_calls s where s.contact_id = k.person and s.disposition in ('closed_won', 'deposit')) as is_deposit,
         min(k.product_group) filter (where trc.is_high_ticket(k.product_group)) over (partition by coalesce(k.person, k.payer)) as ht_first,
         max(k.product_group) filter (where trc.is_high_ticket(k.product_group)) over (partition by coalesce(k.person, k.payer)) as ht_last,
         max(k.paid_at) filter (where trc.is_high_ticket(k.product_group)) over (partition by coalesce(k.person, k.payer)) as ht_paid_last
  from known k
)
select
  id, status, substatus, email, whop_user_id, product_id, product_title, plan_id, method,
  case when is_deposit and coalesce(ht_paid_last <= paid_at, true) then 'whop_balance_due' else billing_reason end as billing_reason,   -- the rest is still owed until they pay again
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
