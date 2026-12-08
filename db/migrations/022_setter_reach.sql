-- 2026-12-08. Setter report audit fixes. A lead with DND on (or no phone) can't be called or texted, so they are neither judged in the
-- setter's rates nor tagged onto their lists; GHL's contact says so and the field sync stores it. An inbound text that only opts out
-- ("STOP") is not a response: the message sync marks it from the text (the text itself is not kept).
alter table trc.setter_contact_fields add column if not exists unreachable boolean not null default false;
alter table trc.ghl_messages add column if not exists opt_out boolean not null default false;
-- Every stored row predates the DND read (all read as reachable). Drop them (a cache of GHL, re-read by the next syncs; deleted contacts
-- are kept) so the tag step waits until each registrant has been read again rather than tagging a DND lead for a few hours.
delete from trc.setter_contact_fields where not gone;
-- Texts already stored were read before opt-outs were marked: read them all again from the start (the export is idempotent by id).
delete from trc.sync_state where source = 'ghl_messages_sms';
