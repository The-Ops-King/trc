import "server-only";
import { db, serial } from "./db";
import { lastDataSyncAt, lastPaymentsSyncAt } from "./sync-health";
import { rebuildDirty } from "./zoom-webhook";
import { daily, highTicketBuyers, loadFunnelPeople, loadTargets, ltvCac, resultsByAd } from "./dash";
import { registrantsBySession, type FunnelPerson } from "./partials.ts";

import { PITCH_MINUTE } from "./config";
import { earlierWebinarsNeeded, lastWebinarDates } from "./webinar-compare.ts";
import { funnelFromRows, type FunnelRows, type PeriodFunnel } from "./funnel.ts";
import { funnelRows, sameBuyer } from "./funnel-sql.ts";
export { PITCH_MINUTE };

export type SessionRow = {
  session_at: Date;
  label: string | null;
  registrants: number;
  ad_spend: number | null;          // allocated (see note in sessionMetrics)
  landing_page_views: number | null;
  reg_rows: number;                 // the session's sign-ups (rows)...
  covered_rows: number;             // ...of which on days with ad data; fewer means its spend is incomplete
  attendees: number | null;        // Zoom when it has the session, else the tracker sheet's show-ups; null when neither
  attendance_source: "zoom" | "tracker" | null;
  stayed_to_pitch: number | null;   // Zoom only
  attendees_matched: number | null; // Zoom attendees matched to a GHL contact (webinar-match.ts); the rest still count as attendees
  lm_purchases: number | null;      // $97 lead-magnet sales on the webinar (tracker sheet)
  lm_cash: number | null;
  buyers: number;
  cash: number;
  attendee_buyers: number | null;
  onb_booked: number;
  onb_past: number;                 // booked calls whose time has passed
  onb_attended: number;
  onb_unknown: number;
  ht_buyers: number;
  ht_cash: number;
  ht_after_onb_booked: number;
  ht_after_onb_attended: number;
  ht_purchases: number;
  ht_pif: number;
  ht_financing: number;
  ht_plan: number;
};

/**
 * One row per webinar session in [from, to].
 *
 * Attribution: a purchase or onboarding call belongs to the most recent session
 * the person registered for before it happened (see the views in 001_init.sql).
 *
 * Ad spend per session: each day's Meta spend is split across sessions in
 * proportion to that day's registrations for each session. Period totals in
 * periodTotals() use the unallocated numbers.
 */
/** `host`: only calls that GHL user hosted (the dashboard's host toggle); null = everyone's. */
export async function sessionMetrics(from: Date, to: Date, host: string | null = null): Promise<SessionRow[]> {
  const sql = db();
  return sql<SessionRow[]>`
    with s as (
      select session_at, min(session_label) as label, count(distinct lower(email))::int as registrants
      from trc.registrations
      where session_at >= ${from} and session_at < ${to} and email is not null
      group by session_at
    ),
    reg_day as (
      select (created_at at time zone 'America/Los_Angeles')::date as d, session_at, count(*)::numeric as n
      from trc.registrations where session_at is not null group by 1, 2
    ),
    day_tot as (select d, sum(n) as tot from reg_day group by d),
    meta_day as (
      -- one source per day: Meta when connected for that day, else the tracker sheet (trc.ad_daily)
      select date as d, sum(spend_usd) as spend, sum(landing_page_views)::numeric as lpv from trc.ad_daily group by date
    ),
    sheet_day as (select date as d, show_ups, lm_purchases, lm_cash from trc.sheet_webinar_day),
    alloc as (
      select rd.session_at, sum(md.spend * rd.n / dt.tot) as spend, sum(md.lpv * rd.n / dt.tot) as lpv
      from reg_day rd join day_tot dt using (d) join meta_day md using (d)
      group by rd.session_at
    ),
    -- how many of the session's sign-ups fell on days that have ad data: below all of them, its cost per registrant is too low
    coverage as (
      select rd.session_at, sum(rd.n)::int as reg_rows,
             coalesce(sum(rd.n) filter (where exists (select 1 from meta_day md where md.d = rd.d)), 0)::int as covered_rows
      from reg_day rd group by rd.session_at
    ),
    -- people, not Zoom names: someone matched to a contact counts once however many names they joined under (webinar_people)
    web as (
      select session_at,
             count(*)::int as attendees,
             count(*) filter (where reach >= make_interval(mins => ${PITCH_MINUTE}))::int as stayed,
             count(contact_id)::int as matched
      from trc.webinar_people
      group by session_at
    ),
    pa as (select * from trc.purchase_attribution where session_at is not null),
    -- high-ticket only (Tyler, 2026-12-07: "only count high ticket purchases in the dash for the cash and contract"); the $97 sales
    -- have their own column
    buy as (
      select session_at, count(distinct email_key)::int as buyers, sum(cash_usd) as cash from pa where trc.is_high_ticket(pa.product_group) group by session_at
    ),
    -- attendees matched to a contact (webinar-match.ts) who bought; the webinar room gives Zoom no emails, so this is by the match
    att_buy as (
      select pa.session_at, count(distinct pa.email_key)::int as n
      from pa join trc.webinar_people wp on wp.session_at = pa.session_at and (wp.email_key = pa.email_key or wp.contact_id = pa.contact_id)
      where trc.is_high_ticket(pa.product_group)   -- the same buyers as "Buyers from webinar"
      group by pa.session_at
    ),
    onb as (
      select session_at,
             count(distinct email_key) filter (where not cancelled)::int as booked,
             count(distinct email_key) filter (
               where start_at < now() and not cancelled
             )::int as past,
             -- a cancelled booking is out of every welcome call number, as in the period cards (funnel-sql.ts): counting its
             -- attendance here showed 5 attended of 4 booked for Nov 19
             count(distinct email_key) filter (where attended and not cancelled)::int as attended,
             -- people none of whose calls has a result: not someone who showed and then rebooked (funnel.ts peopleWithNoResult)
             (count(distinct email_key) filter (where start_at < now() and not cancelled)
               - count(distinct email_key) filter (where attended is not null and not cancelled))::int as unknown
      from trc.welcome_calls where session_at is not null and (${host}::text is null or host_user_id = ${host})
      group by session_at
    ),
    ht as (
      select pa.session_at,
             count(distinct pa.email_key)::int as buyers,
             sum(pa.cash_usd) as cash,
             count(*)::int as purchases,
             count(*) filter (where pa.payment_type = 'pif')::int as pif,
             count(*) filter (where pa.payment_type = 'third_party_financing')::int as financing,
             count(*) filter (where pa.payment_type = 'payment_plan')::int as plan,
             count(distinct pa.email_key) filter (where exists (
               select 1 from trc.welcome_calls o
               where ${sameBuyer(sql, "o", "pa")} and o.start_at <= pa.first_paid_at
                 and not o.cancelled and (${host}::text is null or o.host_user_id = ${host})
             ))::int as after_onb_booked,
             count(distinct pa.email_key) filter (where exists (
               select 1 from trc.welcome_calls o
               where ${sameBuyer(sql, "o", "pa")} and o.start_at <= pa.first_paid_at and o.attended and not o.cancelled and (${host}::text is null or o.host_user_id = ${host})
             ))::int as after_onb_attended
      from pa where trc.is_high_ticket(pa.product_group)
      group by pa.session_at
    )
    select
      s.session_at, s.label, s.registrants,
      alloc.spend as ad_spend, alloc.lpv as landing_page_views,
      coalesce(coverage.reg_rows, 0) as reg_rows, coalesce(coverage.covered_rows, 0) as covered_rows,
      coalesce(web.attendees, sd.show_ups) as attendees,
      case when web.session_at is not null then 'zoom' when sd.show_ups is not null then 'tracker' end as attendance_source,
      web.stayed as stayed_to_pitch, web.matched as attendees_matched,
      sd.lm_purchases, sd.lm_cash,
      coalesce(buy.buyers, 0) as buyers, coalesce(buy.cash, 0) as cash,
      case when web.session_at is null then null else coalesce(att_buy.n, 0) end as attendee_buyers,
      coalesce(onb.booked, 0) as onb_booked, coalesce(onb.past, 0) as onb_past, coalesce(onb.attended, 0) as onb_attended, coalesce(onb.unknown, 0) as onb_unknown,
      coalesce(ht.buyers, 0) as ht_buyers, coalesce(ht.cash, 0) as ht_cash,
      coalesce(ht.after_onb_booked, 0) as ht_after_onb_booked, coalesce(ht.after_onb_attended, 0) as ht_after_onb_attended,
      coalesce(ht.purchases, 0) as ht_purchases, coalesce(ht.pif, 0) as ht_pif,
      coalesce(ht.financing, 0) as ht_financing, coalesce(ht.plan, 0) as ht_plan
    from s
    left join alloc using (session_at)
    left join coverage using (session_at)
    left join web using (session_at)
    left join buy using (session_at)
    left join att_buy using (session_at)
    left join onb using (session_at)
    left join ht using (session_at)
    left join sheet_day sd on sd.d = (s.session_at at time zone 'America/Los_Angeles')::date
    order by s.session_at desc`;
}

export type PeriodTotals = {
  ad_spend: number;
  landing_page_views: number;       // Meta only
  link_clicks: number;              // Meta or the tracker sheet
  impressions: number;
  outbound_clicks: number;
  registrants_on_ad_days: number;   // registrants on days that have ad data (the registration rate's numerator)
  ad_source: "meta" | "sheet" | "mixed" | null;
  ad_last_day: string | null;       // the last day with spend in the window
  ad_last_any: string | null;       // the last day with spend at all (shows when the sheet stopped updating)
  registrants: number;
  cash_all: number;
  cash_webinar: number;
  by_group: Array<{ product_group: string; payment_type: string; purchases: number; cash: number }>;
  failed: { attempts: number; people: number; attempted_usd: number; recovered_people: number };
};

/** Totals for [from, to] by event date (spend date, registration date, payment date). */
export async function periodTotals(from: Date, to: Date): Promise<PeriodTotals> {
  const sql = db();
  const [base] = await sql<Array<Omit<PeriodTotals, "by_group" | "failed">>>`
    select
      (select coalesce(sum(spend_usd), 0) from trc.ad_daily where date between ${laDay(from)}::date and ${lastDay(to)}::date) as ad_spend,
      (select coalesce(sum(landing_page_views), 0)::int from trc.ad_daily where date between ${laDay(from)}::date and ${lastDay(to)}::date) as landing_page_views,
      (select coalesce(sum(link_clicks), 0)::int from trc.ad_daily where date between ${laDay(from)}::date and ${lastDay(to)}::date) as link_clicks,
      (select coalesce(sum(impressions), 0)::float8 from trc.ad_daily where date between ${laDay(from)}::date and ${lastDay(to)}::date) as impressions,
      (select coalesce(sum(outbound_clicks), 0)::float8 from trc.ad_daily where date between ${laDay(from)}::date and ${lastDay(to)}::date) as outbound_clicks,
      (select case when count(distinct source) > 1 then 'mixed' else max(source) end from trc.ad_daily
        where date between ${laDay(from)}::date and ${lastDay(to)}::date) as ad_source,
      (select to_char(max(date), 'YYYY-MM-DD') from trc.ad_daily
        where date between ${laDay(from)}::date and ${lastDay(to)}::date and spend_usd > 0) as ad_last_day,
      (select to_char(max(date), 'YYYY-MM-DD') from trc.ad_daily where spend_usd > 0) as ad_last_any,
      (select count(distinct lower(email))::int from trc.registrations
        where (created_at at time zone 'America/Los_Angeles')::date between ${laDay(from)}::date and ${lastDay(to)}::date
          and email is not null) as registrants,
      -- for the registration rate: only sign-ups on days that have ad data, so a gap in spend cannot inflate it
      (select count(distinct lower(r.email))::int from trc.registrations r
        where (r.created_at at time zone 'America/Los_Angeles')::date between ${laDay(from)}::date and ${lastDay(to)}::date
          and r.email is not null
          and exists (select 1 from trc.ad_daily a where a.date = (r.created_at at time zone 'America/Los_Angeles')::date)) as registrants_on_ad_days,
      -- high-ticket only (Tyler, 2026-12-07); the $97 sales are reported on their own
      (select coalesce(sum(net_usd), 0) from trc.paid_payments where paid_at >= ${from} and paid_at < ${to} and trc.is_high_ticket(product_group)) as cash_all,
      (select coalesce(sum(p.net_usd), 0) from trc.paid_payments p
        where p.paid_at >= ${from} and p.paid_at < ${to} and trc.is_high_ticket(p.product_group)
          and exists (select 1 from trc.registrations r where (lower(r.email) in (p.email_key, lower(p.email)) or r.contact_id = p.contact_id) and r.session_at <= p.paid_at)) as cash_webinar`;

  const by_group = await sql<PeriodTotals["by_group"]>`
    select product_group, payment_type, count(*)::int as purchases, sum(cash_usd) as cash
    from trc.purchases where first_paid_at >= ${from} and first_paid_at < ${to}
    group by 1, 2 order by 1, 2`;

  // Failed or abandoned checkouts, and how many of those people paid later anyway.
  const [failed] = await sql<Array<PeriodTotals["failed"]>>`
    with f as (
      select lower(email) as email_key, total_usd, created_at from trc.whop_payments
      where status <> 'paid' and created_at >= ${from} and created_at < ${to}
        and id not in (select id from trc.paid_payments)   -- a financed sale still clearing is a sale, not a failed checkout
    ),
    per_person as (select email_key, max(total_usd) as amount from f group by email_key)
    select count(*)::int as attempts,
           count(distinct email_key)::int as people,
           -- Retries are not added up: each person counts once, at their largest attempted amount.
           (select coalesce(sum(amount), 0) from per_person) as attempted_usd,
           (select count(distinct f2.email_key)::int from f f2
             where exists (select 1 from trc.paid_payments p where (p.email_key = f2.email_key or lower(p.email) = f2.email_key) and p.paid_at >= f2.created_at)) as recovered_people
    from f`;

  return { ...base!, by_group, failed: failed! };
}

export type { PeriodFunnel };

/**
 * Onboarding and high-ticket numbers for [from, to] by event date: calls by their scheduled time, purchases by first payment, cash by
 * payment date. Covers every buyer, not only webinar registrants. `host`: only calls that GHL user hosted (the dashboard's host
 * toggle); null = everyone's. Sales and cash are everyone's either way.
 *
 * Counted from the rows the cards' popups list (funnel.ts), so a popup always adds up to its card.
 */
export async function periodFunnel(from: Date, to: Date, host: string | null = null): Promise<PeriodFunnel & { rows: FunnelRows }> {
  const rows = await funnelRows(db(), from, to, host);
  return { ...funnelFromRows(rows), rows };
}

/** The last Pacific day inside a half-open window [from, to): the day of the instant just before `to`. */
const lastDay = (to: Date) => laDay(new Date(to.getTime() - 1));

/** A Date as its calendar day in Los Angeles (YYYY-MM-DD): the dashboard's windows are whole Pacific days, today included. */
export function laDay(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** When the page's data last synced: a failed write back to GHL (the partial tag) doesn't hold it back (sync-health.ts). */
export async function lastSuccessfulSync(): Promise<Date | null> {
  return lastDataSyncAt(db());
}

export async function lastSync() {
  const sql = db();
  const [row] = await sql<Array<{ started_at: Date; finished_at: Date | null; ok: boolean | null; detail: Record<string, { ok: boolean; skipped?: string; error?: string }> | null }>>`
    select started_at, finished_at, ok, detail from trc.sync_runs where trigger not in ('payments', 'recount') order by id desc limit 1`;
  return row ?? null;
}

export type WeekBounds = { lastMon: Date; thisMon: Date; nextMon: Date };

/**
 * Everything the dashboard page shows, loaded one query at a time. Supabase's pooler did not answer queries sent stacked on one
 * another (2026-11-10: the page sent ten at once and hung; the same queries one after another take milliseconds each), so each
 * query waits for the one before. The diagnostic endpoint runs this same function.
 */

/**
 * Sets each webinar's registrants to the people registered for it (partials.ts), the count the webinar table shows, so attendance
 * and cost per registrant divide by it. sessionMetrics counts distinct emails, which counts someone who signed up with two emails twice.
 */
export function withPeopleRegistrants(rows: SessionRow[], people: FunnelPerson[], from: Date, to: Date): SessionRow[] {
  const by = registrantsBySession(people, from, to).bySession;
  for (const r of rows) r.registrants = by.get(r.session_at.toISOString()) ?? 0;
  return rows;
}

export async function loadDashboard(from: Date, to: Date, prevFrom: Date, sessionsTo: Date, weeks: WeekBounds, onStep?: (label: string, ms: number) => void, host: string | null = null) {
  // Runs queued behind any webhook work on this server (see serial in db.ts).
  return serial(() => loadDashboardNow(from, to, prevFrom, sessionsTo, weeks, onStep, host));
}

async function loadDashboardNow(from: Date, to: Date, prevFrom: Date, sessionsTo: Date, weeks: WeekBounds, onStep?: (label: string, ms: number) => void, host: string | null = null) {
  const step = async <T,>(label: string, run: () => Promise<T>): Promise<T> => {
    const t0 = Date.now();
    try { return await run(); } finally { onStep?.(label, Date.now() - t0); }
  };
  // attendance from Zoom events that came in since the last rebuild
  await step("zoom.rebuildDirty", () => rebuildDirty(db(), 20));
  const totals = await step("periodTotals", () => periodTotals(from, to));
  const funnel = await step("periodFunnel", () => periodFunnel(from, to, host));
  const sessions = await step("sessionMetrics", () => sessionMetrics(from, sessionsTo, host));
  const sync = await step("lastSync", () => lastSync());
  const lastOk = await step("lastSuccessfulSync", () => lastSuccessfulSync());
  const paymentsAt = await step("lastPaymentsSync", () => lastPaymentsSyncAt(db()));
  const pTotals = await step("prev.periodTotals", () => periodTotals(prevFrom, from));
  const pFunnel = await step("prev.periodFunnel", () => periodFunnel(prevFrom, from, host));
  const pSessions = await step("prev.sessionMetrics", () => sessionMetrics(prevFrom, from, host));
  // this week's and last week's webinars, each by its own date (Monday to Sunday, Pacific)
  const weekSessions = await step("weeks.sessionMetrics", () => sessionMetrics(weeks.lastMon, weeks.nextMon, host));
  const targets = await step("targets", () => loadTargets());
  const ads = await step("resultsByAd", () => resultsByAd(from, to));
  const days = await step("daily", () => daily(from, to));
  const buyers = await step("highTicketBuyers", () => highTicketBuyers(from, to, host));
  const ltv = await step("ltvCac", () => ltvCac(from, to, totals.ad_spend));
  const pLtv = await step("prev.ltvCac", () => ltvCac(prevFrom, from, pTotals.ad_spend));
  const funnelPeople = await step("partials", () => loadFunnelPeople());
  // registrants are people everywhere on the page (partials.ts), never distinct emails
  const people = funnelPeople.people;
  withPeopleRegistrants(sessions, people, from, sessionsTo);
  withPeopleRegistrants(pSessions, people, prevFrom, from);
  // The webinars the webinar cards compare with when the period before held none; null = the period before, as every other number.
  const now = new Date();
  const need = earlierWebinarsNeeded(sessions.filter((s) => s.session_at <= now && s.session_at < to), pSessions);
  let earlier: SessionRow[] | null = null;
  if (need) {
    const dates = await step("earlier.dates", () => lastWebinarDates(db(), prevFrom, need));
    if (dates.length) {
      const keep = new Set(dates.map((d) => +d));
      earlier = withPeopleRegistrants(await step("earlier.sessionMetrics", () => sessionMetrics(dates[0]!, prevFrom, host)), people, dates[0]!, prevFrom)
        .filter((s) => keep.has(+s.session_at)).sort((a, b) => +a.session_at - +b.session_at);
    }
  }
  withPeopleRegistrants(weekSessions, people, weeks.lastMon, weeks.nextMon);
  const thisWeekPeople = registrantsBySession(people, weeks.thisMon, weeks.nextMon).total;
  const lastWeekPeople = registrantsBySession(people, weeks.lastMon, weeks.thisMon).total;
  const asOf = registrantsBySession(people, weeks.lastMon, weeks.thisMon, new Date(Date.now() - 7 * 86_400_000));
  const lastWeekAsOf = { bySession: [...asOf.bySession].map(([k, n]) => ({ session_at: new Date(k), registrants: n })), total: asOf.total };
  return { totals, funnel, sessions, sync, lastOk, paymentsAt, pTotals, pFunnel, pSessions, earlier, weekSessions, thisWeekPeople, lastWeekPeople, lastWeekAsOf, targets, ads, days, buyers, ltv, pLtv, funnelPeople };
}
