// What the "Their words" tab reads. The grouping rules are in call-words.ts.
import "server-only";
import { db, serial } from "./db";
import { lastDataSyncAt } from "./sync-health";
import { EXTRA_TEAM_EMAILS } from "./config";
import { isTestOrTeam } from "./people";
import type { WordsRow } from "./call-words";

/** Every Sales Call with a slot, its person's name, test and team bookings left out (the same rule as the rest of the dashboard). */
export function loadCallWords() {
  return serial(async () => {
    const sql = db();
    const rows = await sql<Array<WordsRow & { email: string | null }>>`
      select s.id, s.contact_id, g.full_name as name, g.email, s.slot_at, s.closer, s.outcome, s.disposition, s.objection,
             s.objection_words, s.want_most, s.recording_url
      from trc.sales_calls s left join trc.ghl_contacts g on g.contact_id = s.contact_id
      where s.slot_at is not null`;
    const team = await sql<{ email: string }[]>`select email from trc.team`;
    const teamSet = new Set([...team.map((t) => t.email), ...EXTRA_TEAM_EMAILS]);
    const lastOk = await lastDataSyncAt(sql);
    return { rows: rows.filter((r) => !isTestOrTeam(r.email, r.name, teamSet)), lastOk };
  });
}
