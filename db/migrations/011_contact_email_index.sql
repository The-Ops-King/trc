-- 2026-11-30: the card popups (src/lib/funnel-sql.ts) look up each buyer's name and contact by email in trc.ghl_contacts.
create index if not exists ghl_contacts_email_idx on trc.ghl_contacts (lower(email));
