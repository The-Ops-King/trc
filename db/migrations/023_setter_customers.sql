-- 2026-12-08. Setter report, final audit: people who already bought (Leap buyers, customers: their GHL tags) and numbers GHL tagged
-- invalid were being worked and tagged as setter leads. The field sync now stores both from the contact's tags. Every stored row was
-- read without them, so they are dropped and read again (a cache of GHL; contacts known to be gone are kept) and the tag step waits
-- until each registrant has been read.
alter table trc.setter_contact_fields add column if not exists customer boolean not null default false;
delete from trc.setter_contact_fields where not gone;
