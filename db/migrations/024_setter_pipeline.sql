-- 2026-12-09. Setter pipeline, script versions and the Setter cadence (James's ask; Tyler: "finish the thing ... with the segments and
-- the auto moving"). The field sync now also keeps, per registrant: Next Call Due (the engine's Setter cadence sets it when a call is
-- due; the tab shows overdue calls from it), Setter Session At (ours, so it is written only when it changes) and the contact's script
-- version tags. Rows read before this have none of them; they fill in as each contact is re-read (every 3 hours), and nothing acts on
-- a missing value except to write Setter Session At once more (the same value) or skip a script tag until the row is read.
alter table trc.setter_contact_fields add column if not exists next_call_due text;
alter table trc.setter_contact_fields add column if not exists setter_session_at text;
-- Entry Reason: whose cycle Next Call Due belongs to (the tab lists only the Setter cadence's due calls, not the Leap cycle's)
alter table trc.setter_contact_fields add column if not exists entry_reason text;
-- the contact's name, for the pipeline card
alter table trc.setter_contact_fields add column if not exists full_name text;
alter table trc.setter_contact_fields add column if not exists script_tags text[] not null default '{}';
-- a row read before this migration doesn't know the contact's script tags: re-read it before a script tag is added to it
alter table trc.setter_contact_fields add column if not exists tags_read boolean not null default false;
