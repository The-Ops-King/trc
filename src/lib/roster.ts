// Reads the closer roster (roster-core.ts) from the synced Sales Calls and their bookings.
import "server-only";
import type postgres from "postgres";
import { db, serial } from "./db";
import { rosterFrom, type Closer, type RosterRow } from "./roster-core";

/** The roster from one store's tables. Callers that already run inside serial (db.ts) use this one. */
export async function rosterIn(sql: postgres.Sql): Promise<Closer[]> {
  const rows = await sql<RosterRow[]>`
    select sc.closer, a.host_user_id, count(*)::int as n
    from trc.sales_calls sc left join trc.appointments a on a.id = sc.appointment_id
    where sc.closer is not null
    group by sc.closer, a.host_user_id`;
  return rosterFrom(rows);
}

/** The roster, through serial like every other page query (the one connection, db.ts). */
export function loadRoster(): Promise<Closer[]> {
  return serial(() => rosterIn(db()));
}
