-- 2026-12-08. The setter report (James's ask, Tyler: "build what is assigned to me"). Daniel works three segments of webinar leads on a
-- 10-day cadence: pre-webinar registrants, webinar no-shows, and attendees who didn't book within an hour of the webinar. Nothing is
-- logged by hand: his calls and texts are GHL's own message history (synced here), bookings are GHL's calendars, and the webinar
-- outcome is Jim's v6 GHL fields or the dashboard's Zoom match. setter-core.ts holds the rules.

-- when the booking was made (GHL's dateAdded), so "booked within an hour of the webinar" and "booked after a setter touch" can be told
-- apart from the slot itself. Filled by the next calendar sync for every booking it re-reads (45 days back).
alter table trc.appointments add column if not exists booked_at timestamptz;

-- the GHL user id of each team member, so a call or text is credited to a person (Daniel) and a workflow's text is not
alter table trc.team add column if not exists user_id text;

-- Calls and texts from GHL's conversation export, from SETTER_FROM on. Outbound with a user id = a person on the team sent it; outbound
-- without one = a workflow. Inbound = the lead texting or calling back.
create table if not exists trc.ghl_messages (
  id          text primary key,
  contact_id  text,
  channel     text not null check (channel in ('call', 'sms')),
  direction   text not null,            -- inbound | outbound
  source      text,                     -- app | mobile | workflow | …
  user_id     text,
  status      text,                     -- call: completed | no-answer | busy | voicemail …; sms: delivered | failed …
  duration_s  int,                      -- calls only
  at          timestamptz not null,
  synced_at   timestamptz not null default now()
);
create index if not exists ghl_messages_contact_idx on trc.ghl_messages (contact_id, at);
alter table trc.ghl_messages enable row level security;

-- The contact fields the setter report reads, per registrant: Jim's v6 webinar outcome, and Last Outcome (the engine's dial cadence
-- field Daniel sets after a conversation). Re-read while the lead's cadence is open.
create table if not exists trc.setter_contact_fields (
  contact_id     text primary key,
  attendance     text,                  -- webinar_attendance_status: Attended | No-Show | Pending | Unverified
  session_start  timestamptz,           -- webinar_session_start: which session that outcome is for
  last_outcome   text,                  -- Last Outcome: No Answer, Voicemail, … Connected Callback Set, Booked
  gone           boolean not null default false,
  fetched_at     timestamptz not null default now()
);
alter table trc.setter_contact_fields enable row level security;
