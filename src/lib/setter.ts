// The setter report's data (setter-core.ts holds the rules): GHL's calls and texts, the registrants' contact fields, the segment tags.
import "server-only";
import type postgres from "postgres";
import * as ghl from "./ghl";
import { fieldDate, fieldText, CADENCE_DAYS, CUSTOMER_TAG, FIELDS, OPT_OUT, SEGMENT_TAG, SETTER_FROM, UNREACHABLE_TAG, desiredTags, attendance, type Segment } from "./setter-core";
import { PIPELINE_ID, STAGE_ID, cardWrites, currentScripts, desiredCards, scriptTagsToAdd } from "./setter-pipeline";
import { dueSetterContacts, loadSetter } from "./setter-data";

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

/** A GHL date field (Next Call Due) as yyyy-MM-dd: GHL gives "2026-12-09", an ISO time, or epoch ms. */
function dueDay(v: unknown): string | null {
  const t = fieldText(v);
  if (!t) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const d = fieldDate(v);
  return d ? d.toISOString().slice(0, 10) : null;
}

/** Registrants whose windows can still be open: their session (or, with none, their registration) in the last CADENCE_DAYS + 14 days. */
const fieldsFrom = () => new Date(Math.max(SETTER_FROM.getTime() - 14 * DAY, Date.now() - (CADENCE_DAYS + 14) * DAY));

/**
 * The contact fields (and DND) of every registrant whose windows can still be open: read once, then again when older than 3 hours.
 * Capped per run; the rest are read by the next.
 */
export async function syncSetterFields(sql: postgres.Sql, creds: ghl.GhlCreds, deadline: number, cap = 400): Promise<Record<string, unknown>> {
  const recent = fieldsFrom();
  const due = await dueSetterContacts(sql, recent, cap);
  let read = 0, gone = 0;
  for (const { contact_id } of due) {
    if (Date.now() > deadline) break;
    const f = await ghl.getContactFields(creds, contact_id);
    const unreachable = !!f && (f.unreachable || f.tags.some((t) => UNREACHABLE_TAG.test(t)));
    const customer = !!f && f.tags.some((t) => CUSTOMER_TAG.test(t.trim()));
    const scriptTags = (f?.tags ?? []).map((t) => t.trim().toLowerCase()).filter((t) => t.startsWith("script-"));
    await sql`
      insert into trc.setter_contact_fields (contact_id, attendance, session_start, last_outcome, unreachable, customer, gone,
        next_call_due, setter_session_at, script_tags, tags_read, full_name, entry_reason)
      values (${contact_id}, ${fieldText(f?.fields[FIELDS.attendance])}, ${fieldDate(f?.fields[FIELDS.sessionStart])}, ${fieldText(f?.fields[FIELDS.lastOutcome])},
        ${unreachable}, ${customer}, ${f === null}, ${dueDay(f?.fields[FIELDS.nextCallDue])}, ${fieldText(f?.fields[FIELDS.setterSessionAt])}, ${scriptTags}, true, ${f?.name ?? null}, ${fieldText(f?.fields[FIELDS.entryReason])})
      on conflict (contact_id) do update set attendance = excluded.attendance, session_start = excluded.session_start,
        last_outcome = excluded.last_outcome, unreachable = excluded.unreachable, customer = excluded.customer, gone = excluded.gone,
        next_call_due = excluded.next_call_due, entry_reason = excluded.entry_reason, setter_session_at = excluded.setter_session_at, script_tags = excluded.script_tags,
        tags_read = true, full_name = excluded.full_name, fetched_at = now()`;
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
  /** Script version tags to add (script-<segment>-<version>), and the versions current in GHL's custom values. */
  scriptAdds?: Array<{ contactId: string; tag: string }>;
  scripts?: Partial<Record<Segment, string>>;
  /** Setter Session At to write (pre-webinar leads: their session, before their tag goes on). */
  sessionWrites?: Array<{ contactId: string; value: string }>;
  /** Script tags write only with SETTER_SCRIPTS=live, Setter Session At only with SETTER_SESSION=live (both also need SETTER_TAGS=live). */
  scriptsMode?: "dry-run" | "live";
  sessionMode?: "dry-run" | "live";
};

/**
 * The segment tags on GHL contacts (Daniel's smart lists and the dial cadence read them): on while a lead's segment window is open and
 * they have not booked, off after. Writes only when live (SETTER_TAGS=live). A tag is only removed from a registrant the dashboard
 * knows (from SETTER_FROM): anyone else carrying it was tagged by hand and is left alone.
 */
export async function reconcileSetterTags(sql: postgres.Sql, creds: ghl.GhlCreds, opts: { live: boolean; scriptsLive?: boolean; sessionLive?: boolean; maxWrites?: number; deadline?: number }): Promise<SetterTagPlan> {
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
  // the session a pre-webinar lead signed up for, on the contact before the tag (the engine's Setter cadence calls the morning of it)
  const sessionWrites: NonNullable<SetterTagPlan["sessionWrites"]> = [];
  const nowS = new Date();
  for (const e of data.episodes) {
    // only the window open now: someone registered for two sessions has two pre-webinar windows, and the later one's turn comes
    if (e.segment !== "pre_webinar" || !e.contactId || !want.get(e.contactId)?.has(SEGMENT_TAG.pre_webinar) || e.enteredAt > nowS || nowS >= e.endsAt) continue;
    const value = e.sessionAt.toISOString();
    if (data.inputs.fields.get(e.contactId)?.setterSessionAt !== value) sessionWrites.push({ contactId: e.contactId, value });
  }
  // the script version each open lead is worked with: the one current when their window opened (GHL custom values, James's to change)
  const scripts = currentScripts(await ghl.listCustomValues(creds));
  // a row read before the script tags were kept doesn't know them yet: wait for its re-read rather than tag a second version
  const readTags = await sql<{ contact_id: string }[]>`select contact_id from trc.setter_contact_fields where tags_read`;
  const tagsKnown = new Set(readTags.map((r) => r.contact_id));
  const now = new Date();
  const openWindows = data.episodes.filter((e): e is typeof e & { contactId: string } =>
    !!e.contactId && tagsKnown.has(e.contactId) && !!want.get(e.contactId)?.has(SEGMENT_TAG[e.segment]) && e.enteredAt <= now && now < e.endsAt);
  const scriptAdds = scriptTagsToAdd(openWindows, (id) => data.inputs.fields.get(id)?.scriptTags, scripts, now);
  const plan: SetterTagPlan = { ...base, open, toAdd, toRemove, scriptAdds, scripts, sessionWrites,
    scriptsMode: opts.scriptsLive ? "live" : "dry-run", sessionMode: opts.sessionLive ? "live" : "dry-run" };
  if (!opts.live) return plan;

  const cap = opts.maxWrites ?? Infinity;
  let added = 0, removed = 0, done = 0;
  const failed: NonNullable<SetterTagPlan["failed"]> = [];
  const gone: string[] = [];
  const out = () => done >= cap || (opts.deadline !== undefined && Date.now() > opts.deadline);
  // Setter Session At (SETTER_SESSION=live): the engine reads it for the morning-of call, so it goes on before the pre-webinar tag.
  // Its own try: a failed field write never holds back the segment tag Daniel's lists already use.
  const sessionOf = new Map(opts.sessionLive ? sessionWrites.map((w) => [w.contactId, w.value]) : []);
  const writeSession = async (contactId: string, value: string) => {
    done++;
    try {
      await ghl.setContactFields(creds, contactId, { [FIELDS.setterSessionAt]: value });
      await sql`update trc.setter_contact_fields set setter_session_at = ${value} where contact_id = ${contactId}`;
    } catch (err) {
      failed.push({ contactId, tag: "Setter Session At", error: err instanceof Error ? err.message.slice(0, 160) : String(err) });
    }
  };
  // removals first: a lead who booked leaves Daniel's list before anything else; script tags (SETTER_SCRIPTS=live) last
  const work = [...toRemove.map((w) => ({ ...w, add: false })), ...toAdd.map((w) => ({ ...w, add: true })),
    ...(opts.scriptsLive ? scriptAdds : []).map((w) => ({ ...w, add: true }))];
  let workDone = 0;
  for (const w of work) {
    const withSession = w.add && w.tag === SEGMENT_TAG.pre_webinar && sessionOf.has(w.contactId);
    if (out() || (withSession && done + 2 > cap)) break;
    workDone++;
    if (withSession) {
      await writeSession(w.contactId, sessionOf.get(w.contactId)!);
      sessionOf.delete(w.contactId);
    }
    done++;
    try {
      if (w.add) {
        await ghl.addTags(creds, w.contactId, [w.tag]);
        if (w.tag.startsWith("script-")) await sql`update trc.setter_contact_fields set script_tags = array_append(script_tags, ${w.tag}) where contact_id = ${w.contactId}`;
        added++;
      }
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
  // pre-webinar leads already tagged whose Setter Session At is missing or changed (they re-registered for another session)
  for (const [contactId, value] of [...sessionOf]) {
    if (out()) break;
    await writeSession(contactId, value);
    sessionOf.delete(contactId);
  }
  return { ...plan, added, removed, failed, gone, left: work.length - workDone + sessionOf.size };
}

export const summarizeSetterTags = (p: SetterTagPlan) => ({
  ...p, toAdd: p.toAdd.length, toRemove: p.toRemove.length, failed: p.failed?.length ?? 0, gone: p.gone?.length ?? 0,
  scriptAdds: p.scriptAdds?.length ?? 0, sessionWrites: p.sessionWrites?.length ?? 0, sampleScript: (p.scriptAdds ?? []).slice(0, 5),
  sampleAdd: p.toAdd.slice(0, 5), sampleRemove: p.toRemove.slice(0, 5), failures: (p.failed ?? []).slice(0, 5),
});

export type SetterPipelinePlan = {
  mode: "dry-run" | "live";
  aborted?: string;
  /** Cards per stage, as they should be. */
  stages: Record<string, number>;
  writes: Array<{ contactId: string; stage: string; status: string; value: number; name: string; from: string | null; why: string }>;
  written?: number;
  failed?: Array<{ contactId: string; error: string }>;
  left?: number;
};

/**
 * James's setter pipeline in GHL ("TRC – Setter Outreach"): one card per lead the team has touched, moved to where GHL's own records
 * say they are (setter-pipeline.ts). Writes only when live (SETTER_PIPELINE=live); otherwise a dry run listing every card it would
 * create or move. Only this pipeline's cards are ever written, and none is ever deleted. A card moved by hand is moved back on the
 * next run: the pipeline shows what happened, not what someone dragged.
 */
export async function reconcileSetterPipeline(sql: postgres.Sql, creds: ghl.GhlCreds, opts: { live: boolean; maxWrites?: number; deadline?: number }): Promise<SetterPipelinePlan> {
  const mode = opts.live ? "live" : "dry-run";
  const base: SetterPipelinePlan = { mode, stages: {}, writes: [] };
  const data = await loadSetter(sql);
  if (!data.inputs.registrations.length) return { ...base, aborted: "no registrations" };
  const blocking = data.gaps.filter((g) => g.includes("booked time") || g.includes("calls and texts"));
  if (blocking.length) return { ...base, aborted: blocking.join("; ") };
  const now = new Date();
  const want = desiredCards(data.episodes, { now, messages: data.messages, team: data.team, fields: data.inputs.fields, credited: data.credited,
    showedFor: (e) => attendance(e, e.sessionAt, data.inputs) === "attended" });
  const stages: Record<string, number> = {};
  for (const c of want.values()) stages[c.stage] = (stages[c.stage] ?? 0) + 1;
  const have = await ghl.pipelineOpportunities(creds, PIPELINE_ID);
  const stageName = new Map(Object.entries(STAGE_ID).map(([k, v]) => [v, k]));
  const todo = cardWrites(want, have, data.names);
  const writes = todo.map((w) => ({ contactId: w.contactId, stage: w.card.stage, status: w.card.status, value: w.card.value, name: w.name,
    from: w.current ? `${stageName.get(w.current.stageId) ?? w.current.stageId}/${w.current.status}` : null, why: w.card.why }));
  const plan: SetterPipelinePlan = { ...base, stages, writes };
  if (!opts.live) return plan;
  let written = 0, done = 0;
  const failed: NonNullable<SetterPipelinePlan["failed"]> = [];
  for (const w of todo) {
    if (done >= (opts.maxWrites ?? Infinity) || (opts.deadline && Date.now() > opts.deadline)) break;
    done++;
    try {
      await ghl.upsertOpportunity(creds, { pipelineId: PIPELINE_ID, contactId: w.contactId, stageId: STAGE_ID[w.card.stage], status: w.card.status, value: w.card.value, name: w.name });
      written++;
    } catch (err) {
      failed.push({ contactId: w.contactId, error: err instanceof Error ? err.message.slice(0, 160) : String(err) });
    }
  }
  return { ...plan, written, failed, left: todo.length - done };
}

export const summarizeSetterPipeline = (p: SetterPipelinePlan) => ({
  ...p, writes: p.writes.length, failed: p.failed?.length ?? 0, sample: p.writes.slice(0, 8), failures: (p.failed ?? []).slice(0, 5),
});
