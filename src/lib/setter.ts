// The setter report's data (setter-core.ts holds the rules): GHL's calls and texts, the registrants' contact fields, the segment tags.
import "server-only";
import type postgres from "postgres";
import * as ghl from "./ghl";
import { fieldDate, fieldText, CADENCE_DAYS, CUSTOMER_TAG, FIELDS, OPT_OUT, SEGMENT_TAG, SETTER_FROM, UNREACHABLE_TAG, desiredTags } from "./setter-core";
import { loadSetter } from "./setter-data";

export { loadSetter };

const DAY = 86_400_000;
/** Each page re-reads the last two hours: a call's status and length are filled in after it is first exported. */
const OVERLAP_MS = 2 * 3_600_000;

/** GHL's calls and texts since the last run (from SETTER_FROM the first time), one channel after the other. */
export async function syncMessages(sql: postgres.Sql, creds: ghl.GhlCreds, deadline: number): Promise<Record<string, unknown>> {
  const detail: Record<string, unknown> = {};
  for (const channel of ["Call", "SMS"] as const) {
    const source = `ghl_messages_${channel.toLowerCase()}`;
    const [cur] = await sql<{ cursor: { through?: string } }[]>`select cursor from trc.sync_state where source = ${source}`;
    const since = cur?.cursor?.through ? new Date(Date.parse(cur.cursor.through) - OVERLAP_MS) : SETTER_FROM;
    const until = new Date();
    let cursor: string | undefined, n = 0, latest = since, complete = true;
    for (let page = 0; page < 100; page++) {
      if (Date.now() > deadline) { complete = false; break; }
      const r = await ghl.exportMessages(creds, channel, since.toISOString(), until.toISOString(), cursor);
      const rows = (r.messages ?? []).filter((m) => m.contactId).map((m) => ({
        id: m.id,
        contact_id: m.contactId!,
        channel: channel === "Call" ? "call" : "sms",
        direction: m.direction ?? "outbound",
        source: m.source ?? null,
        user_id: m.userId || null,
        status: m.meta?.call?.status ?? m.status ?? null,
        duration_s: typeof m.meta?.call?.duration === "number" ? Math.round(m.meta.call.duration) : null,
        at: new Date(m.dateAdded),
        // the text is read only for this and not kept
        opt_out: channel === "SMS" && m.direction === "inbound" && OPT_OUT.test(m.body ?? ""),
      }));
      if (rows.length) {
        await sql`
          insert into trc.ghl_messages ${sql(rows)}
          on conflict (id) do update set status = excluded.status, duration_s = excluded.duration_s, user_id = excluded.user_id,
            contact_id = excluded.contact_id, source = excluded.source, opt_out = excluded.opt_out, synced_at = now()`;
        n += rows.length;
        for (const row of rows) if (row.at > latest) latest = row.at;
      }
      cursor = r.nextCursor ?? undefined;
      if (!cursor || !(r.messages ?? []).length) break;
      if (page === 99) complete = false;
    }
    // a run cut short resumes from the newest message it stored; a finished one from when it started
    const through = complete ? until : latest;
    await sql`
      insert into trc.sync_state (source, cursor, updated_at) values (${source}, ${sql.json({ through: through.toISOString() })}, now())
      on conflict (source) do update set cursor = excluded.cursor, updated_at = now()`;
    detail[channel] = { stored: n, complete, from: since.toISOString() };
  }
  return detail;
}

/** Registrants whose windows can still be open: their session (or, with none, their registration) in the last CADENCE_DAYS + 14 days. */
const fieldsFrom = () => new Date(Math.max(SETTER_FROM.getTime() - 14 * DAY, Date.now() - (CADENCE_DAYS + 14) * DAY));

/**
 * The contact fields (and DND) of every registrant whose windows can still be open: read once, then again when older than 3 hours.
 * Capped per run; the rest are read by the next.
 */
export async function syncSetterFields(sql: postgres.Sql, creds: ghl.GhlCreds, deadline: number, cap = 400): Promise<Record<string, unknown>> {
  const recent = fieldsFrom();
  const due = await sql<{ contact_id: string }[]>`
    select distinct r.contact_id from trc.registrations r
    left join trc.setter_contact_fields f on f.contact_id = r.contact_id
    where r.contact_id is not null and coalesce(r.session_at, r.created_at) >= ${recent}
      -- a contact read as gone is looked at again a day later (GHL can refuse a read for a while without the contact being deleted)
      and (f.contact_id is null or f.fetched_at < now() - (case when f.gone then interval '24 hours' else interval '3 hours' end))
    order by r.contact_id limit ${cap}`;
  let read = 0, gone = 0;
  for (const { contact_id } of due) {
    if (Date.now() > deadline) break;
    const f = await ghl.getContactFields(creds, contact_id);
    const unreachable = !!f && (f.unreachable || f.tags.some((t) => UNREACHABLE_TAG.test(t)));
    const customer = !!f && f.tags.some((t) => CUSTOMER_TAG.test(t.trim()));
    await sql`
      insert into trc.setter_contact_fields (contact_id, attendance, session_start, last_outcome, unreachable, customer, gone)
      values (${contact_id}, ${fieldText(f?.fields[FIELDS.attendance])}, ${fieldDate(f?.fields[FIELDS.sessionStart])}, ${fieldText(f?.fields[FIELDS.lastOutcome])},
        ${unreachable}, ${customer}, ${f === null})
      on conflict (contact_id) do update set attendance = excluded.attendance, session_start = excluded.session_start,
        last_outcome = excluded.last_outcome, unreachable = excluded.unreachable, customer = excluded.customer, gone = excluded.gone, fetched_at = now()`;
    if (f) read++; else gone++;
  }
  const [left] = await sql<{ n: number }[]>`
    select count(distinct r.contact_id)::int as n from trc.registrations r
    where r.contact_id is not null and coalesce(r.session_at, r.created_at) >= ${recent}
      and not exists (select 1 from trc.setter_contact_fields f where f.contact_id = r.contact_id)`;
  return { due: due.length, read, gone, neverRead: left?.n ?? 0 };
}

export type SetterTagPlan = {
  mode: "dry-run" | "live";
  aborted?: string;
  open: Record<string, number>;     // tag → leads that should carry it
  toAdd: Array<{ contactId: string; tag: string }>;
  toRemove: Array<{ contactId: string; tag: string }>;
  added?: number;
  removed?: number;
  failed?: Array<{ contactId: string; tag: string; error: string }>;
  gone?: string[];             // contacts GHL no longer has: nothing to tag, not a failure
  left?: number;
};

/**
 * The segment tags on GHL contacts (Daniel's smart lists and the dial cadence read them): on while a lead's segment window is open and
 * they have not booked, off after. Writes only when live (SETTER_TAGS=live). A tag is only removed from a registrant the dashboard
 * knows (from SETTER_FROM): anyone else carrying it was tagged by hand and is left alone.
 */
export async function reconcileSetterTags(sql: postgres.Sql, creds: ghl.GhlCreds, opts: { live: boolean; maxWrites?: number; deadline?: number }): Promise<SetterTagPlan> {
  const mode = opts.live ? "live" : "dry-run";
  const base: SetterTagPlan = { mode, open: {}, toAdd: [], toRemove: [] };
  const [st] = await sql<{ appts_done: boolean | null; fields_left: number }[]>`
    select (select (cursor->>'backfilled')::boolean from trc.sync_state where source = 'ghl_appointments') as appts_done,
           (select count(distinct r.contact_id)::int from trc.registrations r
             where r.contact_id is not null and coalesce(r.session_at, r.created_at) >= ${fieldsFrom()}
               and not exists (select 1 from trc.setter_contact_fields f where f.contact_id = r.contact_id)) as fields_left`;
  if (!st?.appts_done) return { ...base, aborted: "the calendars have not been read in full yet" };
  if (st.fields_left > 0) return { ...base, aborted: `${st.fields_left} registrants' contact fields not read yet` };
  const data = await loadSetter(sql);
  if (!data.inputs.registrations.length) return { ...base, aborted: "no registrations" };
  const blocking = data.gaps.filter((g) => g.includes("booked time"));
  if (blocking.length) return { ...base, aborted: blocking.join("; ") };

  const want = desiredTags(data.episodes, new Date());
  const known = new Set(data.inputs.registrations.map((r) => r.contactId).filter((id): id is string => !!id));
  const toAdd: SetterTagPlan["toAdd"] = [], toRemove: SetterTagPlan["toRemove"] = [];
  const open: Record<string, number> = {};
  for (const tag of Object.values(SEGMENT_TAG)) {
    const should = [...want].filter(([, tags]) => tags.has(tag)).map(([id]) => id);
    open[tag] = should.length;
    const have = new Set((await ghl.contactsWithTag(creds, tag)).filter((k) => k.tags.some((t) => t.toLowerCase() === tag)).map((k) => k.id));
    for (const id of should) if (!have.has(id)) toAdd.push({ contactId: id, tag });
    for (const id of have) if (known.has(id) && !want.get(id)?.has(tag)) toRemove.push({ contactId: id, tag });
  }
  const plan: SetterTagPlan = { ...base, open, toAdd, toRemove };
  if (!opts.live) return plan;

  // removals first: a lead who booked leaves Daniel's list before anything else
  const work = [...toRemove.map((w) => ({ ...w, add: false })), ...toAdd.map((w) => ({ ...w, add: true }))];
  const cap = opts.maxWrites ?? Infinity;
  let added = 0, removed = 0, done = 0;
  const failed: NonNullable<SetterTagPlan["failed"]> = [];
  const gone: string[] = [];
  for (const w of work) {
    if (done >= cap || (opts.deadline && Date.now() > opts.deadline)) break;
    done++;
    try {
      if (w.add) { await ghl.addTags(creds, w.contactId, [w.tag]); added++; }
      else { await ghl.removeTags(creds, w.contactId, [w.tag]); removed++; }
    } catch (err) {
      // deleted or merged in GHL since its fields were read: mark it gone so the next run leaves it out, not a failure
      if (await ghl.getContact(creds, w.contactId).then((k) => k === null, () => false)) {
        await sql`update trc.setter_contact_fields set gone = true, fetched_at = now() where contact_id = ${w.contactId}`;
        gone.push(w.contactId);
        continue;
      }
      failed.push({ contactId: w.contactId, tag: w.tag, error: err instanceof Error ? err.message.slice(0, 160) : String(err) });
    }
  }
  return { ...plan, added, removed, failed, gone, left: work.length - done };
}

export const summarizeSetterTags = (p: SetterTagPlan) => ({
  ...p, toAdd: p.toAdd.length, toRemove: p.toRemove.length, failed: p.failed?.length ?? 0, gone: p.gone?.length ?? 0,
  sampleAdd: p.toAdd.slice(0, 5), sampleRemove: p.toRemove.slice(0, 5), failures: (p.failed ?? []).slice(0, 5),
});
