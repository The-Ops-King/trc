-- 2026-12-01 (Tyler chose "Auto-fill from Zoom, hosts fix": the welcome call show rate reads GHL's appointment status, and the
-- dashboard fills that status in from the evidence it has). Every showed / no-show the dashboard wrote into GHL, once per booking:
-- a booking it has written is never written again, so a host who changes the status in GHL (even back to confirmed) is never
-- overruled. welcome-status.ts.
create table trc.welcome_status_writes (
  appointment_id text primary key,
  status         text not null check (status in ('showed', 'noshow')),
  evidence       text not null,           -- sales_call | zoom
  written_at     timestamptz not null default now()
);
alter table trc.welcome_status_writes enable row level security;
