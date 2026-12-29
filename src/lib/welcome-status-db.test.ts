// Which welcome calls the dashboard marks in GHL, on the in-memory store. The people are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openStore } from "./store.ts";
import { callsToMark, markFor, recordMark } from "./welcome-status-core.ts";

const HOUR = 3_600_000;
const now = Date.now();
const ago = (hours: number) => new Date(now - hours * HOUR);

test("a booking marked for one call is marked again for the call it was moved to, and never twice for the same call", async () => {
  const store = await openStore(null);
  const { sql } = store;
  try {
    const appt = (id: string, start: Date) => ({ id, calendar_id: "c", kind: "onboarding", contact_id: `k_${id}`, email: `${id}@x.com`, start_at: start, appointment_status: "confirmed" });
    await sql`insert into trc.appointments ${sql([
      appt("new", ago(5)),      // never marked
      appt("moved", ago(5)),    // marked for its call 5 days ago, then moved here and held again
      appt("undone", ago(5)),   // marked for this call, and a person set it back to confirmed
      appt("soon", ago(2)),     // too recent to mark
    ])}`;
    await sql`insert into trc.sales_calls ${sql(["new", "moved", "undone", "soon"].map((id) => ({
      id: `s_${id}`, external_id: `s_${id}`, appointment_id: id, contact_id: `k_${id}`, slot_at: id === "soon" ? ago(2) : ago(5), outcome: "showed", updated_at: ago(1),
    })))}`;
    await sql`insert into trc.welcome_status_writes (appointment_id, status, evidence, written_at) values
      ('moved', 'noshow', 'zoom', ${ago(117)}), ('undone', 'showed', 'sales_call', ${ago(2)})`;
    const due = async () => (await callsToMark(sql, ago(24 * 30), 3)).map((c) => [c.id, markFor(c)?.status]).sort();
    assert.deepEqual(await due(), [["moved", "showed"], ["new", "showed"]]);

    for (const id of ["moved", "new"]) await recordMark(sql, { appointment_id: id, status: "showed", evidence: "sales_call" });
    assert.deepEqual(await due(), []);   // each call once, even while GHL still reads confirmed
    const [w] = await sql<Array<{ status: string }>>`select status from trc.welcome_status_writes where appointment_id = 'moved'`;
    assert.equal(w?.status, "showed");

    // once GHL holds the new mark, it counts as this call's own: the view must not take it for the earlier call's
    await sql`update trc.appointments set appointment_status = 'showed' where id = 'moved'`;
    const [v] = await sql<Array<{ attended: boolean; attended_by: string }>>`select attended, attended_by from trc.welcome_calls where appointment_id = 'moved' and current_slot`;
    assert.deepEqual([v?.attended, v?.attended_by], [true, "ghl"]);
  } finally {
    await store.close();
  }
});
