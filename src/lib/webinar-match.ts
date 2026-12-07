// Who each webinar attendee is (webinar-match-core.ts decides), kept in trc.webinar_attendee_contacts for every number that needs
// the person behind a Zoom name: attendee → buyer, attended / stayed per ad, the attended tags, "matched to a GHL contact". Run by
// every sync after the Zoom rebuild. Names no registrant has are looked up in GHL once a week each (trc.ghl_name_lookups).
import "server-only";
import type postgres from "postgres";
import * as ghl from "./ghl";
import { matchAttendees, nameKey, nameWords, namesToLookUp, type Attendee, type Contact, type Match } from "./webinar-match-core";
import { teamNames } from "./zoom-webhook";

const LOOKUP_AGAIN_MS = 7 * 86_400_000;
const LOOKUPS_PER_RUN = 40;

export async function refreshWebinarMatches(sql: postgres.Sql, creds: ghl.GhlCreds | null, deadline: number) {
  const attendees = await sql<Attendee[]>`
    select za.instance_uuid, za.person_key, zi.session_at, za.name, za.email
    from trc.zoom_instances zi join trc.zoom_attendees za on za.instance_uuid = zi.uuid
    where zi.kind = 'webinar' and zi.participants_fetched and zi.session_at is not null`;
  const registrants = await sql<Array<{ session_at: Date; contact_id: string; name: string | null; email: string | null }>>`
    select r.session_at, r.contact_id, coalesce(r.full_name, g.full_name) as name, lower(coalesce(r.email, g.email)) as email
    from trc.registrations r left join trc.ghl_contacts g on g.contact_id = r.contact_id
    where r.contact_id is not null and r.session_at is not null`;
  const team = await teamNames(sql);
  const emails = [...new Set(attendees.map((a) => a.email?.trim().toLowerCase() ?? (a.name?.includes("@") ? a.name.trim().toLowerCase() : null)).filter((e): e is string => !!e))];
  const contactsByEmail = new Map<string, Contact[]>();
  if (emails.length) for (const r of await sql<{ email: string; contact_id: string }[]>`
    select lower(email) as email, contact_id from trc.ghl_contacts where lower(email) in ${sql(emails)}`) {
    contactsByEmail.set(r.email, [...(contactsByEmail.get(r.email) ?? []), { contact_id: r.contact_id, email: r.email }]);
  }
  const lookups = async () => {
    const m = new Map<string, Contact[]>();
    for (const r of await sql<{ name_key: string; contact_ids: string[]; emails: string[]; looked_up_at: Date }[]>`select * from trc.ghl_name_lookups`) {
      m.set(r.name_key, r.contact_ids.map((id, i) => ({ contact_id: id, email: r.emails[i] || null })));
    }
    return m;
  };
  const run = async () => matchAttendees({ attendees, registrants, teamNames: team, contactsByEmail, contactsByName: await lookups() });
  let matches: Match[] = await run();

  // names no registrant has: GHL's contact search, exact name only, each name at most once a week
  let looked = 0, lookupError: string | undefined;
  if (creds) {
    const fresh = new Set((await sql<{ name_key: string }[]>`
      select name_key from trc.ghl_name_lookups where looked_up_at > ${new Date(Date.now() - LOOKUP_AGAIN_MS)}`).map((r) => r.name_key));
    const names = new Map(attendees.map((a) => [nameKey(a.name)?.key, nameWords(a.name).join(" ")]));
    for (const key of namesToLookUp(matches, attendees).filter((k) => !fresh.has(k)).slice(0, LOOKUPS_PER_RUN)) {
      if (Date.now() > deadline) break;
      try {
        const found = (await ghl.searchContacts(creds, names.get(key) ?? key)).filter((c) => nameKey(c.name)?.key === key);
        await sql`
          insert into trc.ghl_name_lookups (name_key, contact_ids, emails) values (${key}, ${found.map((c) => c.id)}, ${found.map((c) => c.email ?? "")})
          on conflict (name_key) do update set contact_ids = excluded.contact_ids, emails = excluded.emails, looked_up_at = now()`;
        looked++;
      } catch (err) { lookupError ??= err instanceof Error ? err.message.slice(0, 200) : String(err); }
    }
    if (looked) matches = await run();
  }

  await sql.begin(async (tx) => {
    await tx`delete from trc.webinar_attendee_contacts`;
    for (let i = 0; i < matches.length; i += 500) {
      await tx`insert into trc.webinar_attendee_contacts ${tx(matches.slice(i, i + 500).map((m) => ({ ...m })))}`;
    }
  });
  const how: Record<string, number> = {};
  for (const m of matches) how[m.how ?? `unmatched: ${m.why}`] = (how[m.how ?? `unmatched: ${m.why}`] ?? 0) + 1;
  return { attendees: matches.length, matched: matches.filter((m) => m.contact_id).length, how, lookedUp: looked, ...(lookupError ? { lookupError } : {}) };
}
