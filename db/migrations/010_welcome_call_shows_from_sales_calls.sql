-- 2026-11-30 (Tyler: "I also only see 2 high ticket buyers from calls"). Two things kept closed calls out of "High-ticket buyers
-- from calls" and the welcome call show rate:
--
-- 1. "Leap Welcome Call - Nick" (klCwMLcf8vWsWTMOJyL6) is a welcome call calendar (the sales tracker already reads it) but was never
--    marked as one, so its bookings were 'other' and no welcome call number saw them (Brett Knapp's and Lisa Keese's calls).
--    src/lib/config.ts now lists it; the bookings already stored are moved here, since the sync only re-reads 45 days.
--
-- 2. A welcome call counted as showed only when someone marked it in GHL (TRC never does) or Zoom matched it. TRC's record of what
--    happened on a call is the Sales Call the engine writes (see 008), so it now decides too: GHL's own mark first, then the Sales
--    Call, then Zoom. A Sales Call says showed when its outcome is showed or it has a disposition (a disposition means the call
--    happened); it says no-show when the record for the booking's current slot is filed no_show. A record for an earlier slot that
--    was moved says nothing about this one.
update trc.appointments set kind = 'onboarding' where calendar_id = 'klCwMLcf8vWsWTMOJyL6';

create or replace view trc.onboarding_attribution as
select
  a.*,
  lower(a.email) as email_key,
  case
    when a.appointment_status = 'showed' then true
    when a.appointment_status = 'noshow' then false
    when sc.showed then true
    when sc.no_show then false
    else a.zoom_attended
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
    bool_or(s.outcome = 'no_show' and s.slot_at = a.start_at) as no_show
  from trc.sales_calls s
  where s.appointment_id = a.id
) sc on true
where a.kind = 'onboarding';
