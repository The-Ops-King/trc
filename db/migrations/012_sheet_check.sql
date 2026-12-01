-- 2026-11-30 (Tyler, on Jay's "Webinar KPI Dashboard - Dec 2026 LATEST" sheet): "keep the api data, but check it against the sheet
-- and flag any inconsistencies". The dashboard's numbers stay API-sourced; these two tables hold the check (src/lib/sheet-check.ts).
--
--   sheet_daily:        every day row of the sheet's month tabs, as typed (blank or flag text = null, never 0). Read only.
--   sheet_check_flags:  one row per day and column where the sheet and the dashboard disagree, or the sheet is blank where the
--                       dashboard has a number. resolved_at is set when it no longer disagrees; posted_at when Slack was told.
create table trc.sheet_daily (
  date          date primary key,
  spend         numeric(12, 2),
  registered    int,
  session_regs  int,
  attend        int,
  booked        int,
  call_shows    int,
  purchases     int,
  upsells       int,
  cash          numeric(12, 2),
  contract      numeric(12, 2),
  synced_at     timestamptz not null default now()
);
alter table trc.sheet_daily enable row level security;

create table trc.sheet_check_flags (
  date           date not null,
  metric         text not null,
  kind           text not null check (kind in ('differs', 'sheet_blank')),
  dash           numeric(12, 2),
  sheet          numeric(12, 2),
  first_seen_at  timestamptz not null default now(),
  last_seen_at   timestamptz not null default now(),
  resolved_at    timestamptz,
  posted_at      timestamptz,
  primary key (date, metric)
);
alter table trc.sheet_check_flags enable row level security;
