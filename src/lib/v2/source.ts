// Reads what /v2 counts from the store. Select only. Takes the connection as an argument, so the tests can run it.
import type postgres from "postgres";
import { rosterFrom, type RosterRow } from "../roster-core.ts";
import { BACKFILL_START, EXTRA_TEAM_EMAILS, PITCH_MINUTE } from "../config.ts";
import { WRITE_BACK_STEPS, type RunDetail } from "../sync-health-core.ts";
import type { Raw, RawAppt, RawAttendee, RawCall, RawContact, RawGhlPayment, RawReg, RawWhop, RawZoomCall } from "./model.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sql = postgres.Sql<any>;
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** One query after another: the store has one connection, which runs one query at a time (db.ts). */
export async function readAll(sql: Sql): Promise<Raw> {
  const calls = await sql<RawCall[]>`
    select id, appointment_id, contact_id, slot_at, closer, outcome, disposition, call_type, cash_collected, contract_value, recording_url, duration_min, created_at, updated_at
    from trc.sales_calls`;
  const appts = await sql<RawAppt[]>`
    select a.id, a.contact_id, a.email, a.start_at, a.booked_at, a.appointment_status, a.host_user_id, a.kind = 'onboarding' as welcome from trc.appointments a`;
  const contacts = await sql<RawContact[]>`select contact_id, full_name, email, phone from trc.ghl_contacts`;
  const gone = await sql<{ contact_id: string }[]>`select contact_id from trc.setter_contact_fields where gone`;
  const regs = await sql<RawReg[]>`
    select submission_id as id, contact_id, full_name, email, phone, created_at, session_at, utm_source, utm_campaign from trc.registrations`;
  const whop = await sql<RawWhop[]>`
    select id, status, email, product_id, product_title, created_at, paid_at, total_usd as total, refunded_usd as refunded, excluded from trc.whop_payments`;
  const ghlPayments = await sql<RawGhlPayment[]>`
    select id, transaction_id, processor, type, status, amount, occurred_at, contact_id, excluded from trc.ghl_payments`;
  const tickets = await sql<Raw["tickets"]>`select contact_id, paid_at from trc.event_orders where contact_id is not null`;
  const zoomCalls = await sql<Array<Omit<RawZoomCall, "who"> & { who: RawZoomCall["who"] | null }>>`
    select zi.appointment_id, zi.start_at, json_agg(json_build_object('name', za.name, 'email', za.email, 'minutes', za.minutes)) filter (where za.person_key is not null) as who
    from trc.zoom_instances zi left join trc.zoom_attendees za on za.instance_uuid = zi.uuid
    where zi.kind = 'onboarding' and zi.appointment_id is not null group by zi.uuid, zi.appointment_id, zi.start_at`;
  const attendees = await sql<RawAttendee[]>`
    select w.session_at, w.person, w.contact_id, coalesce(w.reach >= make_interval(mins => ${PITCH_MINUTE}), false) as stayed,
      (select max(za.name) from trc.zoom_attendees za join trc.zoom_instances zi on zi.uuid = za.instance_uuid
        where zi.session_at = w.session_at and 'zoom:' || za.person_key = w.person) as name
    from trc.webinar_people w order by w.session_at, w.person`;
  const sheet = await sql<Raw["sheet"]>`
    select to_char(date, 'YYYY-MM-DD') as day, show_ups, lm_purchases as sales, lm_cash as cash from trc.sheet_webinar_day`;
  const spend = await sql<Raw["spend"]>`
    select to_char(date, 'YYYY-MM-DD') as day, campaign_id, campaign_name as campaign, spend_usd as spend, landing_page_views as views from trc.meta_daily`;
  const [older] = await sql<{ n: number }[]>`select count(*)::int as n from trc.sheet_ad_daily where date < ${BACKFILL_START}::date and spend_usd > 0`;
  const team = await sql<{ email: string }[]>`select email from trc.team`;
  const roster = await sql<RosterRow[]>`
    select sc.closer, a.host_user_id, count(*)::int as n from trc.sales_calls sc left join trc.appointments a on a.id = sc.appointment_id
    where sc.closer is not null group by sc.closer, a.host_user_id`;
  return {
    calls: calls.map((c) => ({ ...c, cash_collected: n(c.cash_collected), contract_value: n(c.contract_value), duration_min: n(c.duration_min) })),
    appts: [...appts], contacts: [...contacts], gone: gone.map((g) => g.contact_id), regs: [...regs],
    whop: whop.map((w) => ({ ...w, total: Number(w.total), refunded: Number(w.refunded ?? 0) })),
    ghlPayments: ghlPayments.map((p) => ({ ...p, amount: Number(p.amount) })), tickets: [...tickets],
    zoomCalls: zoomCalls.map((z) => ({ ...z, who: z.who ?? [] })), attendees: [...attendees],
    sheet: sheet.map((s) => ({ day: s.day, show_ups: n(s.show_ups), sales: n(s.sales), cash: n(s.cash) })),
    spend: spend.map((s) => ({ ...s, spend: Number(s.spend), views: n(s.views) })), olderSpendDays: older?.n ?? 0,
    team: [...team.map((t) => t.email.toLowerCase()), ...EXTRA_TEAM_EMAILS], roster: rosterFrom(roster),
  };
}

// What the newest sync couldn't read, in plain words. The numbers stay as they were at the last full read.
export async function problemsIn(sql: Sql): Promise<string[]> {
  const [run] = await sql<Array<{ detail: RunDetail | null }>>`select detail from trc.sync_runs where finished_at is not null and trigger <> 'payments' order by id desc limit 1`;
  return Object.entries(run?.detail ?? {}).filter(([k, v]) => !v.ok && !WRITE_BACK_STEPS.includes(k)).map(([k]) => k.replace(/_/g, " "));
}
