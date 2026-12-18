import "server-only";
import { db } from "./db";
import { laDay } from "./metrics";
import { DEFAULT_TARGETS, TARGET_NAMES, type Targets } from "./targets";
import { PITCH_MINUTE } from "./config";
import { buildPeople, type ApptRecord, type FunnelPerson, type RegRecord } from "./partials.ts";

// The sections added with the PMU-style layout (2026-11-12): targets, results by ad, the daily chart, the high-ticket buyers
// list, and LTV : CAC. Every query reads the tables the sync fills; nothing here calls an outside service.

/** The last Pacific day inside [from, to). */
const lastDay = (to: Date) => laDay(new Date(to.getTime() - 1));

/** TRC's targets: GHL "KPI …" Custom Values over PMU's defaults (see targets.ts). */
export async function loadTargets(): Promise<Targets> {
  const rows = await db()<Array<{ name: string; value: number }>>`select name, value from trc.kpi_targets`;
  const t: Targets = { ...DEFAULT_TARGETS };
  for (const r of rows) { const k = TARGET_NAMES[r.name]; if (k) t[k] = r.value; }
  return t;
}

export type AdRow = {
  campaign: string | null;
  adset: string | null;
  ad: string | null;
  registrants: number;
  attended: number;          // Zoom only (the tracker has counts, not people)
  stayed: number;
  buyers: number;            // anyone who paid on Whop after registering
  ht_buyers: number;         // high-ticket (Ignite, Mastermind)
  ht_cash: number;
  spend: number | null;      // Meta, matched by the ad's names; null until Meta is connected
  impressions: number | null;
  link_clicks: number | null;
  status: string | null;
  thumbnail: string | null;
  frequency_7d: number | null;
};

/**
 * Registrations that came in during [from, to), by the ad in their UTMs (campaign / ad set / ad), and what those people did since.
 * Spend is Meta's for the same names in the same days (none until the Meta token is in).
 */
export async function resultsByAd(from: Date, to: Date): Promise<AdRow[]> {
  const sql = db();
  return sql<AdRow[]>`
    with reg as (
      select lower(email) as email_key, min(created_at) as first_at,
             -- someone who signed up twice counts under their first ad
             -- a value still holding Meta's macro ("{{ad.name}}", a preview click) names no ad
             (array_agg(case when utm_campaign like '{{%' then null else utm_campaign end order by created_at))[1] as campaign,
             (array_agg(case when utm_content like '{{%' then null else utm_content end order by created_at))[1] as adset,
             (array_agg(case when utm_term like '{{%' then null else utm_term end order by created_at))[1] as ad
      from trc.registrations
      where created_at >= ${from} and created_at < ${to} and email is not null
      group by lower(email)
    ),
    -- attendees matched to a contact (webinar-match.ts): the webinar room gives Zoom no emails
    att as (
      select email_key, bool_or(reach >= make_interval(mins => ${PITCH_MINUTE})) as stayed
      from trc.webinar_people where email_key is not null
      group by 1
    ),
    paid as (
      select email_key, min(paid_at) as first_paid,
             min(paid_at) filter (where trc.is_high_ticket(product_group)) as first_ht,
             coalesce(sum(net_usd) filter (where trc.is_high_ticket(product_group)), 0) as ht_cash
      from trc.paid_payments group by email_key
    ),
    people as (
      select reg.campaign, reg.adset, reg.ad,
             count(*)::int as registrants,
             count(att.email_key)::int as attended,
             count(*) filter (where att.stayed)::int as stayed,
             count(*) filter (where paid.first_paid >= reg.first_at)::int as buyers,
             count(*) filter (where paid.first_ht >= reg.first_at)::int as ht_buyers,
             coalesce(sum(paid.ht_cash) filter (where paid.first_ht >= reg.first_at), 0) as ht_cash
      from reg left join att using (email_key) left join paid using (email_key)
      group by 1, 2, 3
    ),
    spend as (
      select campaign_name as campaign, adset_name as adset, ad_name as ad,
             sum(spend_usd) as spend, sum(impressions)::float8 as impressions, sum(link_clicks)::float8 as link_clicks,
             (array_agg(ad_id order by date desc))[1] as ad_id
      from trc.meta_ad_daily
      where date between ${laDay(from)}::date and ${lastDay(to)}::date
      group by 1, 2, 3
    )
    select coalesce(p.campaign, s.campaign) as campaign, coalesce(p.adset, s.adset) as adset, coalesce(p.ad, s.ad) as ad,
           coalesce(p.registrants, 0) as registrants, coalesce(p.attended, 0) as attended, coalesce(p.stayed, 0) as stayed,
           coalesce(p.buyers, 0) as buyers, coalesce(p.ht_buyers, 0) as ht_buyers, coalesce(p.ht_cash, 0) as ht_cash,
           s.spend, s.impressions, s.link_clicks, ma.status, ma.thumbnail_url as thumbnail, ma.frequency_7d
    from people p
    full join spend s on coalesce(s.campaign, '') = coalesce(p.campaign, '') and coalesce(s.adset, '') = coalesce(p.adset, '') and coalesce(s.ad, '') = coalesce(p.ad, '')
    left join trc.meta_ads ma on ma.ad_id = s.ad_id
    order by coalesce(s.spend, 0) desc, coalesce(p.registrants, 0) desc`;
}

export type DayRow = { day: string; spend: number | null; registrants: number; attended: number | null };

/** One row per Pacific day in [from, to): ad spend (null on a day with no ad data), sign-ups, and webinar attendance that day. */
export async function daily(from: Date, to: Date): Promise<DayRow[]> {
  const sql = db();
  return sql<DayRow[]>`
    with days as (select generate_series(${laDay(from)}::date, ${lastDay(to)}::date, interval '1 day')::date as d),
    reg as (
      select (created_at at time zone 'America/Los_Angeles')::date as d, count(distinct lower(email))::int as n
      from trc.registrations where created_at >= ${from} and created_at < ${to} and email is not null group by 1
    ),
    zoom as (
      select (session_at at time zone 'America/Los_Angeles')::date as d, count(*)::int as n
      from trc.webinar_people group by 1
    ),
    sheet as (select date as d, show_ups as n from trc.sheet_webinar_day)
    select to_char(days.d, 'YYYY-MM-DD') as day, ad.spend_usd as spend, coalesce(reg.n, 0) as registrants,
           coalesce(zoom.n, sheet.n) as attended
    from days
    left join trc.ad_daily ad on ad.date = days.d
    left join reg on reg.d = days.d
    left join zoom on zoom.d = days.d
    left join sheet on sheet.d = days.d
    order by days.d`;
}

export type BuyerRow = {
  email: string;
  contact_id: string | null;
  product_group: string;
  first_paid_at: Date;
  cash: number;
  payment_type: string;
  session_at: Date | null;
  onboarding_attended: boolean | null;   // a Leap Welcome call before the first payment: true showed, false no-show, null none or unknown
  shop_pay: boolean;                     // paid through Shop Pay (GHL Payment records), not Whop
  stripe: boolean;                       // paid through Tiffany's own Stripe (GHL Payment records, migration 026)
};

/** High-ticket purchases (Ignite, Mastermind) whose first payment is in [from, to), newest first. */
export async function highTicketBuyers(from: Date, to: Date, host: string | null = null): Promise<BuyerRow[]> {
  const sql = db();
  return sql<BuyerRow[]>`
    select pa.email_key as email,
           -- the contact the engine linked their Whop payment to (a Whop email can differ from the GHL contact's), else their registration
           coalesce((select gp.contact_id from trc.paid_payments p join trc.ghl_payments gp on gp.transaction_id = p.id
                      where p.email_key = pa.email_key and p.source = 'whop' and gp.contact_id is not null order by p.paid_at desc limit 1),
                    (select contact_id from trc.registrations r where lower(r.email) = pa.email_key and contact_id is not null order by created_at desc limit 1),
                    -- a Shop Pay buyer who never registered: the contact on their Sales Call
                    (select sc.contact_id from trc.paid_payments p join trc.ghl_payments sc on p.id = 'ghl_payment:' || sc.id
                      where p.email_key = pa.email_key and p.source <> 'whop' and sc.contact_id is not null limit 1)) as contact_id,
           pa.product_group, pa.first_paid_at, pa.cash_usd as cash, pa.payment_type, pa.session_at,
           (select bool_or(o.attended) from trc.onboarding_attribution o
             where o.email_key = pa.email_key and o.start_at <= pa.first_paid_at and coalesce(o.appointment_status, '') <> 'cancelled'
               and (${host}::text is null or o.host_user_id = ${host})) as onboarding_attended,
           exists (select 1 from trc.paid_payments p where p.email_key = pa.email_key and p.product_group = pa.product_group and p.source = 'shop_pay') as shop_pay,
           exists (select 1 from trc.paid_payments p where p.email_key = pa.email_key and p.product_group = pa.product_group and p.source = 'stripe') as stripe
    from trc.purchase_attribution pa
    where trc.is_high_ticket(pa.product_group) and pa.first_paid_at >= ${from} and pa.first_paid_at < ${to}
    order by pa.first_paid_at desc`;
}

export type LtvCac = {
  ltv: number | null;         // average Whop high-ticket cash per high-ticket buyer, every buyer so far
  ltv_buyers: number;
  new_buyers: number;         // people whose first high-ticket payment is in the period
  ad_spend: number;
  cac: number | null;         // ad spend in the period / new high-ticket buyers in the period
  ratio: number | null;
};

/**
 * LTV : CAC from what is connected today (Whop and ad spend): LTV is the cash a high-ticket buyer has paid on Whop so far, on
 * average; CAC is the period's ad spend per new high-ticket buyer. Churn (Kajabi) is not in it yet.
 */
export async function ltvCac(from: Date, to: Date, adSpend: number): Promise<LtvCac> {
  const sql = db();
  const [r] = await sql<Array<{ ltv: number | null; ltv_buyers: number; new_buyers: number }>>`
    with b as (
      select email_key, sum(net_usd) as cash, min(paid_at) as first_paid
      from trc.paid_payments where trc.is_high_ticket(product_group) group by email_key
    )
    select avg(cash) as ltv, count(*)::int as ltv_buyers,
           count(*) filter (where first_paid >= ${from} and first_paid < ${to})::int as new_buyers
    from b`;
  const cac = r!.new_buyers > 0 && adSpend > 0 ? adSpend / r!.new_buyers : null;
  return { ...r!, ad_spend: adSpend, cac, ratio: r!.ltv !== null && cac ? r!.ltv / cac : null };
}

/**
 * The partials dataset (partials.ts): every registration and every appointment, grouped into people. The dashboard and the
 * partial-tag sync both read this, so a partial means the same thing in both. `adDays`: the Pacific days that have ad data.
 */
export async function loadFunnelPeople(): Promise<{ people: FunnelPerson[]; adDays: Set<string>; registrations: number; appointments: number; bookingsIncomplete: string | null }> {
  const sql = db();
  // until every calendar has been read back to APPOINTMENTS_FROM and every booking's contact is known, some bookers look like partials
  const [state] = await sql<{ appts_done: boolean | null; contacts_left: number }[]>`
    select (select (cursor->>'backfilled')::boolean from trc.sync_state where source = 'ghl_appointments') as appts_done,
           (select count(distinct a.contact_id)::int from trc.appointments a
             where a.contact_id is not null and not exists (select 1 from trc.ghl_contacts g where g.contact_id = a.contact_id)) as contacts_left`;
  const bookingsIncomplete = !state?.appts_done ? "the calendars are still being read back to 2024"
    : state.contacts_left > 0 ? `${state.contacts_left} booking contacts are still being read` : null;
  const regs = await sql<RegRecord[]>`
    select submission_id, contact_id, email, full_name, phone, created_at, session_at, utm_source, utm_campaign, utm_content, utm_term from trc.registrations`;
  const appts = await sql<ApptRecord[]>`
    select a.id, a.contact_id, coalesce(a.email, g.email) as email, g.full_name, g.phone, a.start_at
    from trc.appointments a left join trc.ghl_contacts g on g.contact_id = a.contact_id`;
  const days = await sql<{ d: string }[]>`select to_char(date, 'YYYY-MM-DD') as d from trc.ad_daily where spend_usd > 0`;
  return { people: buildPeople(regs, appts), adDays: new Set(days.map((x) => x.d)), registrations: regs.length, appointments: appts.length, bookingsIncomplete };
}
