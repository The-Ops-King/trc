-- 2026-12-03. Which evidence decided `attended` (ghl | sales_call | zoom | no_meeting), as a new last column of the view, so the
-- dashboard's GHL showed / no-show marks (welcome-status.ts) read the same rule as the show rate instead of a copy of it. Tyler is
-- building James's no-show automation in GHL off the appointment's No Show status; without this, the calls nobody opened a Zoom
-- meeting for (most no-shows, migration 017) would never be marked there. The rule is unchanged from 017, now written once: `ev`
-- picks the evidence, and `attended` reads what that evidence says.
create or replace view trc.onboarding_attribution as
select
  a.*,
  lower(a.email) as email_key,
  case ev.attended_by
    when 'ghl' then a.appointment_status = 'showed'
    when 'sales_call' then coalesce(sc.showed, false)
    when 'zoom' then a.zoom_attended
    when 'no_meeting' then false
  end as attended,
  r.session_at,
  ev.attended_by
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
cross join lateral (
  select case
    when a.appointment_status in ('showed', 'noshow') then 'ghl'
    when sc.showed or sc.no_show then 'sales_call'
    when a.zoom_attended is not null then 'zoom'
    when sc.rescheduled then null
    -- 017: a past Zoom call nobody opened a meeting for, after the webhook began, once Zoom has reported since
    when a.meeting_url ~* '^https?://([a-z0-9-]+\.)?zoom\.us/'
      and a.start_at >= timestamptz '2026-11-11 17:10:00+00'
      and a.start_at < now() - interval '3 hours'
      and not exists (select 1 from trc.zoom_instances i where i.appointment_id = a.id)
      and exists (select 1 from trc.zoom_events e where e.received_at > a.start_at + interval '3 hours')
      then 'no_meeting'
  end as attended_by
) ev
where a.kind = 'onboarding';
