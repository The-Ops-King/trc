-- 2026-12-07. Who each webinar attendee is. The webinar runs in Tiffany's Personal Meeting Room, so Zoom gives a display name and no
-- email, and every number joined to attendees by email (attendee → buyer, attended / stayed per ad) found nobody. Each attendee is now
-- matched once (webinar-match.ts: an email, or an exact name, to exactly one contact), kept here, and read by those numbers, the
-- attended tags and the "matched to a GHL contact" count. Unmatched attendees still count as attendees.
create table trc.webinar_attendee_contacts (
  instance_uuid text not null,
  person_key    text not null,
  session_at    timestamptz not null,
  contact_id    text,            -- null: not matched (why says why)
  email_key     text,            -- the matched contact's email, lower case, for joining to purchases
  how           text,            -- email | name (this session) | name (another session) | name (GHL contact)
  why           text,
  primary key (instance_uuid, person_key)
);
alter table trc.webinar_attendee_contacts enable row level security;

-- GHL contacts looked up by an attendee's exact full name (contact search), so each name is asked once a week, not every hour
create table trc.ghl_name_lookups (
  name_key     text primary key,  -- squashed name: lower case letters only
  contact_ids  text[] not null,
  emails       text[] not null,
  looked_up_at timestamptz not null default now()
);
alter table trc.ghl_name_lookups enable row level security;

-- One person per webinar session: an attendee matched to a contact is that contact however many Zoom names they joined under
-- ("JoeSalem" and "joe salem"); an unmatched one is their Zoom name. Team names are left out by the rebuild (zoom-webhook.ts).
create or replace view trc.webinar_people as
select zi.session_at,
       coalesce(w.contact_id, 'zoom:' || za.person_key) as person,
       (array_agg(w.contact_id) filter (where w.contact_id is not null))[1] as contact_id,
       coalesce((array_agg(w.email_key) filter (where w.email_key is not null))[1], (array_agg(lower(za.email)) filter (where za.email is not null))[1]) as email_key,
       max(za.last_leave_at - zi.start_at) as reach   -- how far into the webinar they were last there (stayed to pitch: >= PITCH_MINUTE)
from trc.zoom_instances zi
join trc.zoom_attendees za on za.instance_uuid = zi.uuid
left join trc.webinar_attendee_contacts w on w.instance_uuid = za.instance_uuid and w.person_key = za.person_key
where zi.kind = 'webinar' and zi.participants_fetched
group by zi.session_at, coalesce(w.contact_id, 'zoom:' || za.person_key);
