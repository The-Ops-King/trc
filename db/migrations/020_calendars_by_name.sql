-- 2026-12-07 (Tyler: "Closers should never be hard coded"). What each GHL calendar is used to come from a list of calendar ids in
-- src/lib/config.ts, so "Leap Welcome Call - Daniel" (5MeZEY27oEjbwfR7yEnL, made 2026-12-01) and "DM Leap Welcome Call"
-- (HdZdadBIlJMd34Q8ZxtY) were 'other': their bookings were in no welcome call number and not on the sales tracker. The sync now
-- reads every calendar's name from GHL and decides its kind from the name (src/lib/calendar-kind.ts), keeps them here, and moves
-- the bookings already stored when a calendar's kind changes.
create table if not exists trc.calendars (
  id        text primary key,
  name      text not null,
  kind      text not null check (kind in ('onboarding', 'sales', 'other')),
  synced_at timestamptz not null default now()
);

-- Until the next sync reads the names from GHL: the calendars already seen, with the kind their bookings have, and the two this fixes.
insert into trc.calendars (id, name, kind)
select calendar_id, calendar_id, min(kind) from trc.appointments group by calendar_id
on conflict (id) do nothing;
update trc.calendars set kind = 'onboarding' where id in ('5MeZEY27oEjbwfR7yEnL', 'HdZdadBIlJMd34Q8ZxtY');
update trc.appointments set kind = 'onboarding' where calendar_id in ('5MeZEY27oEjbwfR7yEnL', 'HdZdadBIlJMd34Q8ZxtY');

-- Zoom meetings found unmatched before may be these calls: forget them so the next rebuild matches them again (as 016 did).
delete from trc.zoom_unmatched;
