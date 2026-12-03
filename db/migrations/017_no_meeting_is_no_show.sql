-- 2026-12-03 (Tyler: "no-show means they scheduled a call, and didn't show up to the call"). A welcome call with no evidence either
-- way was left out of the show rate. Since Nov 13, 9 of 35 calls had no Zoom meeting at all on their link and no Sales Call result:
-- the host never opened the room because nobody came. Leaving them out read 85% (22 of 26); they are no-shows.
--
-- A past welcome call is now a no-show when all of these hold:
--   - no GHL mark, no Sales Call result, and no Zoom meeting was ever matched to it (trc.zoom_instances.appointment_id). A meeting
--     where a prospect joined only briefly still says nothing (zoom_attended stays null), as before;
--   - its link is a Zoom link (a phone or other call can't be seen, so it stays unknown);
--   - it started after the Zoom webhook began reporting (first event 2026-11-11 17:10 UTC). Nov 2-11 calls stay unknown;
--   - 3 hours have passed since the booked start (CALL_MATCH_MS: a host can open the room that late) and Zoom has reported something
--     since then, so a stopped webhook can't turn every call into a no-show;
--   - the Sales Call for this slot doesn't say it was rescheduled (moved before the call is not a no-show: Stacy Skaggs, Dec 1).
create or replace view trc.onboarding_attribution as
select
  a.*,
  lower(a.email) as email_key,
  case
    when a.appointment_status = 'showed' then true
    when a.appointment_status = 'noshow' then false
    when sc.showed then true
    when sc.no_show then false
    when a.zoom_attended is not null then a.zoom_attended
    when sc.rescheduled then null
    when a.meeting_url ~* '^https?://([a-z0-9-]+\.)?zoom\.us/'
      and a.start_at >= timestamptz '2026-11-11 17:10:00+00'
      and a.start_at < now() - interval '3 hours'
      and not exists (select 1 from trc.zoom_instances i where i.appointment_id = a.id)
      and exists (select 1 from trc.zoom_events e where e.received_at > a.start_at + interval '3 hours')
      then false
  end as attended,
  r.session_at
from trc.appointments a
left join lateral (
  select session_at from trc.registrations r
  where lower(r.email) = lower(a.email) and r.session_at is not null and r.session_at <= a.start_at
  order by r.session_at desc limit 1
) r on true
left join lateral (
  select
    bool_or(s.outcome = 'showed' or s.disposition is not null) as showed,
    bool_or(s.outcome = 'no_show' and s.slot_at = a.start_at) as no_show,
    bool_or(s.outcome = 'rescheduled' and s.slot_at = a.start_at) as rescheduled
  from trc.sales_calls s
  where s.appointment_id = a.id
) sc on true
where a.kind = 'onboarding';

create index if not exists zoom_events_received_at on trc.zoom_events (received_at);
create index if not exists zoom_instances_appointment on trc.zoom_instances (appointment_id);
