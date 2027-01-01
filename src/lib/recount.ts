// The nightly accuracy check (Tyler, 2026-12-28: "Do the daily check and update the dash and how the dash calculates if something is
// off"). Runs at the end of the sync's "recount" run, which has just read every source whole and replaced what was stored: this counts the
// page's 30-day numbers a second way from those rows (recount-core.ts), compares them with what the page itself loads, and keeps the result
// in trc.accuracy_runs for the header badge and /accuracy. It never changes a number.
import "server-only";
import type postgres from "postgres";
import { BACKFILL_START, EXTRA_TEAM_EMAILS, WEBINAR_ZOOM_IDS } from "./config";
import { campaignSpend, type MetaCreds } from "./meta";
import { laDay, loadDashboard } from "./metrics";
import { countPartials } from "./partials.ts";
import { laWallTimeToUtc } from "./session";
import { listCharges } from "./stripe";
import { teamNames } from "./zoom-webhook";
import {
  attendanceCheck, callsCheck, cant, cashCheck, drift, driftLines, registrantsCheck, spendCheck, stripeCheck,
  type Call, type Check, type Close, type Filed, type GhlPayment, type Reg, type Stamp, type Whop, type ZoomEvent,
} from "./recount-core";

const DAY = 86_400_000;
type Stamps = Record<"registrations" | "appointments" | "whop" | "meta" | "zoom", Map<string, Stamp>>;

/** What is stored now, row by row, to tell afterwards what the full read of each source corrected. */
export async function stamps(sql: postgres.Sql): Promise<Stamps> {
  const read = async (q: postgres.PendingQuery<Array<{ id: string; mark: string; at: Date | null; name: string }>>) =>
    new Map((await q).map((r) => [r.id, { mark: r.mark, at: r.at ? +r.at : null, name: r.name }]));
  return {
    registrations: await read(sql`select submission_id as id, coalesce(session_label, 'no date') as mark, created_at as at, coalesce(full_name, email, submission_id) as name from trc.registrations`),
    appointments: await read(sql`select a.id, coalesce(a.appointment_status, 'no status') || ' ' || to_char(a.start_at at time zone 'America/Los_Angeles', 'Mon DD HH24:MI') as mark, a.start_at as at,
      coalesce(g.full_name, a.email, a.id) as name from trc.appointments a left join trc.ghl_contacts g on g.contact_id = a.contact_id where a.start_at >= ${BACKFILL_START}::date`),
    whop: await read(sql`select id, status || ' $' || (total_usd - refunded_usd) as mark, created_at as at, coalesce(email, id) as name from trc.whop_payments`),
    meta: await read(sql`select to_char(date, 'YYYY-MM-DD') as id, '$' || sum(spend_usd) as mark, date::timestamptz as at, to_char(date, 'YYYY-MM-DD') as name from trc.meta_daily group by date`),
    zoom: await read(sql`select instance_uuid || '|' || event || '|' || participant_key || '|' || at as id, '' as mark, received_at as at, coalesce(name, participant_key) as name from trc.zoom_events`),
  };
}

type Step = { ok: boolean; skipped?: string; error?: string; detail?: Record<string, unknown> };
/** Why the full read a check rests on can't be trusted, or null when it finished. */
const unread = (steps: Record<string, Step>, names: string[]): string | null => {
  for (const n of names) {
    const s = steps[n];
    if (!s) return `${n} did not run`;
    if (s.skipped) return `${n}: ${s.skipped}`;
    if (!s.ok) return `${n} failed: ${s.error}`;
    if (s.detail?.complete === false) return `${n} ran out of time before it had read everything`;
  }
  return null;
};

export async function runRecount(sql: postgres.Sql, o: { before: Stamps; steps: Record<string, Step>; meta: MetaCreds | null; stripe: { key: string } | null; startedAt: number }): Promise<Record<string, unknown>> {
  const now = new Date(), today = laDay(now);
  const start = (ymd: string) => { const [y, m, d] = ymd.split("-").map(Number) as [number, number, number]; return laWallTimeToUtc(y, m - 1, d, 0, 0); };
  const shift = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
  // the page as it opens: the last 30 Pacific days, today included
  const fromYmd = shift(today, -29), from = start(fromYmd), to = now;
  const monday = shift(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7));
  const page = await loadDashboard(from, to, start(shift(fromYmd, -30)), new Date(+now + 14 * DAY), { lastMon: start(shift(monday, -7)), thisMon: start(monday), nextMon: start(shift(monday, 7)) });

  const after = await stamps(sql);
  // the hourly sync reads this far back anyway (sync.ts), and rows younger than two hours may simply not have been read yet
  const fixed = (k: keyof Stamps, what: string, rereadDays: number) => driftLines(what, drift(o.before[k], after[k], o.startedAt - 2 * 3_600_000, o.startedAt - rereadDays * DAY));
  const checks: Check[] = [];
  const run = async (key: string, label: string, needs: string[], fn: () => Promise<Check>) => {
    const why = unread(o.steps, needs);
    try { checks.push(why ? cant(key, label, why) : await fn()); }
    catch (err) { checks.push(cant(key, label, `The check itself failed: ${err instanceof Error ? err.message : String(err)}`)); }
  };

  await run("registrants", "Registrants against the GHL form", ["ghl_registrations", "ghl_appointments", "purge_test_and_team"], async () => {
    const regs = await sql<Reg[]>`select submission_id as id, contact_id, full_name as name, email, phone, created_at, session_at from trc.registrations`;
    const bookings = await sql<Array<Pick<Reg, "contact_id" | "name" | "email" | "phone">>>`
      select a.contact_id, g.full_name as name, coalesce(a.email, g.email) as email, g.phone from trc.appointments a left join trc.ghl_contacts g on g.contact_id = a.contact_id`;
    const gone = new Set((o.steps.ghl_registrations?.detail?.gone as string[] | undefined) ?? []);
    return registrantsCheck({
      regs, bookings, from, to, fixed: fixed("registrations", "registrations", 2),
      gone: regs.filter((r) => gone.has(r.id) && r.created_at >= from).map((r) => `${r.name ?? r.email ?? r.id} (${laDay(r.created_at)})`),
      page: { period: countPartials(page.funnelPeople.people, from, to, page.funnelPeople.adDays, laDay).registrants, sessions: page.sessions },
    });
  });

  await run("attendance", "Webinar attendance against Zoom's joins", ["zoom_ghl", "zoom_webhook_rebuild", "webinar_matches", "ghl_registrations"], async () => {
    const events = await sql<Array<ZoomEvent & { zoom_id: string }>>`
      select instance_uuid as uuid, zoom_type, zoom_id, topic, participant_key as key, email, name, event, at from trc.zoom_events
      where at >= ${from} and (zoom_type = 'webinar' or zoom_id in ${sql(WEBINAR_ZOOM_IDS)})`;
    const inst = await sql<Array<{ uuid: string; session_at: Date }>>`select uuid, session_at from trc.zoom_instances where kind = 'webinar' and session_at is not null`;
    const who = await sql<Array<{ instance_uuid: string; person_key: string; contact_id: string }>>`select instance_uuid, person_key, contact_id from trc.webinar_attendee_contacts where contact_id is not null`;
    const team = new Set([...(await sql<Array<{ email: string }>>`select email from trc.team`).map((r) => r.email.toLowerCase()), ...EXTRA_TEAM_EMAILS]);
    const c = attendanceCheck({
      sessions: page.sessions, events, now, team, teamNames: await teamNames(sql),
      sessionOf: new Map(inst.map((i) => [i.uuid, +i.session_at])), contactOf: new Map(who.map((w) => [`${w.instance_uuid}|${w.person_key}`, w.contact_id])),
      webinarRooms: new Set(events.map((e) => e.uuid)),
    });
    const late = fixed("zoom", "Zoom joins and leaves", 0);
    return { ...c, fixed: late };
  });

  await run("spend", "Ad spend against Meta's campaign totals", ["meta_ads"], async () => {
    const stored = await sql<Array<{ d: string; spend: number }>>`select to_char(date, 'YYYY-MM-DD') as d, sum(spend_usd)::float8 as spend from trc.meta_daily group by date`;
    return spendCheck({
      meta: await campaignSpend(o.meta!, fromYmd, shift(today, -1)), stored: new Map(stored.map((r) => [r.d, r.spend])),
      from: fromYmd, to: today, today, pageTotal: Number(page.totals.ad_spend), fixed: fixed("meta", "days of ad spend", 7),
    });
  });

  await run("cash", "High-ticket cash against Whop, Shop Pay and Stripe", ["whop_payments", "ghl_payments", "ghl_sales_calls"], async () => {
    const whop = await sql<Whop[]>`select id, status, substatus, method, email, product_title, paid_at, created_at, (total_usd - refunded_usd)::float8 as net, excluded from trc.whop_payments`;
    const ghl = await sql<GhlPayment[]>`select id, transaction_id, processor, type, status, amount::float8 as amount, occurred_at, contact_id, excluded from trc.ghl_payments`;
    const closes = await sql<Close[]>`
      select s.contact_id, g.full_name as name, s.slot_at, s.disposition from trc.sales_calls s left join trc.ghl_contacts g on g.contact_id = s.contact_id where s.disposition = 'closed_won'`;
    const paid = await sql<Array<{ contact_id: string }>>`select distinct contact_id from trc.paid_payments where contact_id is not null and trc.is_high_ticket(product_group)`;
    return cashCheck({
      whop, ghl, closes, from, to, now, fixed: fixed("whop", "Whop payments", 60), paidContacts: new Set(paid.map((p) => p.contact_id)),
      page: { total: page.funnel.ht_cash, payments: page.funnel.rows.payments.map((p) => ({ id: p.id, net_usd: Number(p.net_usd), paid_at: p.paid_at })) },
    });
  });

  await run("stripe", "Stripe's charges against the payments in GHL", ["ghl_payments"], async () => {
    if (!o.stripe) throw new Error("the Stripe key (TRC_STRIPE_KEY) isn't set here");
    const ghl = await sql<GhlPayment[]>`select transaction_id, status from trc.ghl_payments where processor = 'stripe'`;
    return stripeCheck({ charges: await listCharges(o.stripe.key, from), ghl, from, to, now });
  });

  await run("calls", "Welcome calls against the Sales Calls", ["ghl_appointments", "ghl_sales_calls", "zoom_ghl"], async () => {
    const calls = await sql<Call[]>`
      select w.appointment_id, g.full_name as name, w.start_at, w.attended, w.attended_by, w.cancelled from trc.welcome_calls w left join trc.ghl_contacts g on g.contact_id = w.contact_id`;
    const filed = await sql<Filed[]>`select appointment_id, slot_at, outcome from trc.sales_calls`;
    const booked = await sql<Array<{ id: string; name: string | null; start_at: Date }>>`
      select a.id, g.full_name as name, a.start_at from trc.appointments a left join trc.ghl_contacts g on g.contact_id = a.contact_id
      where a.kind = 'onboarding' and a.start_at >= ${from} and a.start_at < ${to}`;
    return callsCheck({ calls, filed, booked, from, to, now, fixed: fixed("appointments", "bookings", 45) });
  });

  await sql`insert into trc.accuracy_runs (checks) values (${sql.json(checks as unknown as postgres.JSONValue)})`;
  await sql`delete from trc.accuracy_runs where id not in (select id from trc.accuracy_runs order by id desc limit 14)`;
  for (const c of checks) if (c.status !== "match") console.warn(`[accuracy] ${c.label}: ${c.status}: ${c.items.length ? c.items.join(" | ").slice(0, 900) : c.detail}`);
  return Object.fromEntries(checks.map((c) => [c.key, c.status]));
}

export type AccuracyRun = { at: Date; checks: Check[] };
/** The newest check first; none until the first nightly run. */
export async function accuracyRuns(sql: postgres.Sql, limit = 1): Promise<AccuracyRun[]> {
  return sql<AccuracyRun[]>`select at, checks from trc.accuracy_runs order by id desc limit ${limit}`;
}
