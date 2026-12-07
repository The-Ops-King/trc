import "server-only";
import type postgres from "postgres";
import { SHEET_CHECK_FROM } from "./config";
import type { SheetDay } from "./sheet";
import { compareDays, flagKey, type DashDay, type FlagKind, type Metric } from "./sheet-check-core";

const laToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** The dashboard's API figure for each compared column, per Pacific day (what each one counts is in METRICS, sheet-check-core.ts). */
async function dashDays(sql: postgres.Sql, from: string, to: string): Promise<DashDay[]> {
  return sql<DashDay[]>`
    with d as (select generate_series(${from}::date, ${to}::date, interval '1 day')::date as d)
    select to_char(d.d, 'YYYY-MM-DD') as date,
      (select sum(spend_usd)::float8 from trc.meta_daily m where m.date = d.d) as spend,
      (select count(distinct lower(email))::int from trc.registrations r
        where (r.created_at at time zone 'America/Los_Angeles')::date = d.d and r.email is not null) as registered,
      (select case when count(*) = 0 then null else count(distinct lower(email)) end::int from trc.registrations r
        where (r.session_at at time zone 'America/Los_Angeles')::date = d.d and r.email is not null) as "sessionRegs",
      (select case when bool_or(zi.participants_fetched) then
          (select count(*) from trc.webinar_people wp where (wp.session_at at time zone 'America/Los_Angeles')::date = d.d) end::int
        from trc.zoom_instances zi
        where zi.kind = 'webinar' and (zi.session_at at time zone 'America/Los_Angeles')::date = d.d) as attend,
      (select count(*)::int from trc.appointments a
        where a.kind = 'onboarding' and coalesce(a.appointment_status, '') not in ('cancelled', 'invalid')
          and (a.start_at at time zone 'America/Los_Angeles')::date = d.d) as booked,
      (select count(*)::int from trc.onboarding_attribution o
        where o.attended and coalesce(o.appointment_status, '') not in ('cancelled', 'invalid')
          and (o.start_at at time zone 'America/Los_Angeles')::date = d.d) as "callShows",
      (select count(*)::int from trc.purchases p
        where trc.is_high_ticket(p.product_group) and (p.first_paid_at at time zone 'America/Los_Angeles')::date = d.d) as upsells,
      (select coalesce(sum(net_usd), 0)::float8 from trc.paid_payments p
        where trc.is_high_ticket(p.product_group) and (p.paid_at at time zone 'America/Los_Angeles')::date = d.d) as cash,
      (select coalesce(sum(contract_value), 0)::float8 from trc.sales_calls s
        where s.disposition in ('closed_won', 'deposit') and (s.slot_at at time zone 'America/Los_Angeles')::date = d.d) as contract
    from d order by d.d`;
}

async function sheetDays(sql: postgres.Sql, from: string): Promise<SheetDay[]> {
  return sql<SheetDay[]>`
    select to_char(date, 'YYYY-MM-DD') as date, spend::float8 as spend, registered, session_regs as "sessionRegs", attend, booked,
           call_shows as "callShows", purchases, upsells, cash::float8 as cash, contract::float8 as contract
    from trc.sheet_daily where date >= ${from}::date`;
}

/**
 * Compares the sheet with the dashboard and records the result: new disagreements are added, ones that changed get their new
 * numbers, ones that are gone are marked resolved. Shown on the dashboard only (Tyler, 2026-11-30: "just alert on the dash"; no
 * Slack post). Run after the sheet and every API source synced. Writes only to trc.sheet_check_flags.
 */
export async function runSheetCheck(sql: postgres.Sql): Promise<{ open: number; differs: number; sheetBlank: number }> {
  const today = laToday();
  const yesterday = new Date(Date.parse(`${today}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  if (yesterday < SHEET_CHECK_FROM) return { open: 0, differs: 0, sheetBlank: 0 };
  const flags = compareDays(await sheetDays(sql, SHEET_CHECK_FROM), await dashDays(sql, SHEET_CHECK_FROM, yesterday), SHEET_CHECK_FROM, today);

  await sql.begin(async (tx) => {
    for (const f of flags) {
      await tx`
        insert into trc.sheet_check_flags (date, metric, kind, dash, sheet)
        values (${f.date}::date, ${f.metric}, ${f.kind}, ${f.dash}, ${f.sheet})
        on conflict (date, metric) do update set
          last_seen_at = now(),
          kind = excluded.kind, dash = excluded.dash, sheet = excluded.sheet,
          first_seen_at = case when trc.sheet_check_flags.resolved_at is not null then now() else trc.sheet_check_flags.first_seen_at end,
          resolved_at = null`;
    }
    const keep = flags.map(flagKey);
    await tx`
      update trc.sheet_check_flags set resolved_at = now()
      where resolved_at is null and not (to_char(date, 'YYYY-MM-DD') || '|' || metric = any(${keep}::text[]))`;
  });
  const differs = flags.filter((f) => f.kind === "differs").length;
  return { open: flags.length, differs, sheetBlank: flags.length - differs };
}

type Row = { date: string; metric: Metric; kind: FlagKind; dash: number | null; sheet: number | null; first_seen_at: Date; resolved_at: Date | null };

export async function loadFlags(sql: postgres.Sql): Promise<Row[]> {
  return sql<Row[]>`
    select to_char(date, 'YYYY-MM-DD') as date, metric, kind, dash::float8 as dash, sheet::float8 as sheet, first_seen_at, resolved_at
    from trc.sheet_check_flags order by date desc, metric`;
}

/** Open flags by kind, for the dashboard header's badge. */
export async function openCounts(sql: postgres.Sql): Promise<{ differs: number; sheetBlank: number }> {
  const [r] = await sql<Array<{ differs: number; sheet_blank: number }>>`
    select count(*) filter (where kind = 'differs')::int as differs, count(*) filter (where kind = 'sheet_blank')::int as sheet_blank
    from trc.sheet_check_flags where resolved_at is null`;
  return { differs: r?.differs ?? 0, sheetBlank: r?.sheet_blank ?? 0 };
}
