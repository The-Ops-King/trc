-- 2026-12-28 (Tyler: "Do the daily check and update the dash and how the dash calculates if something is off"). Every night the sync reads
-- every source again from the start, replaces what is stored, and counts the page's main numbers a second way (src/lib/recount.ts).
-- One row per check run; the page and /accuracy show the newest.
create table trc.accuracy_runs (
  id       bigserial primary key,
  at       timestamptz not null default now(),
  checks   jsonb not null          -- recount-core.ts Check[]
);
alter table trc.accuracy_runs enable row level security;
