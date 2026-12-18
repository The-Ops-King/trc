-- 2026-12-18 (Tyler, from James's December audit): split LEAP welcome calls from 3-day event calls. A call is an event call when its
-- person bought a 3-day event ticket before booking it (config.ts SALES_TRACKER.eventOrderSource). The tickets are GHL funnel orders;
-- the sync keeps the paid ones from event funnels here, read whole and replaced whole.
create table trc.event_orders (
  id           text primary key,       -- the GHL order id
  contact_id   text,                   -- GHL contact id
  email        text,
  source_id    text,                   -- the funnel
  source_name  text,
  amount       numeric(12, 2),
  paid_at      timestamptz not null,   -- the order's createdAt
  synced_at    timestamptz not null default now()
);
create index event_orders_contact_idx on trc.event_orders (contact_id);
alter table trc.event_orders enable row level security;
