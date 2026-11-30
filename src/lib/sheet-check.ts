import "server-only";
import type postgres from "postgres";
import { env } from "./env";
import { SHEET_CHECK_FROM } from "./config";
import type { SheetDay } from "./sheet";
import { compareDays, digest, flagKey, type DashDay, type Flag, type FlagKind, type Metric } from "./sheet-check-core";

const POST_STATE = "sheet_check_post";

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
      (select case when bool_or(zi.participants_fetched) then count(distinct za.person_key) end::int
        from trc.zoom_instances zi left join trc.zoom_attendees za on za.instance_uuid = zi.uuid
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
 * Compares the sheet with the dashboard and records the result: new disagreements are added, ones that changed are reset to
 * unposted (so Slack hears the new numbers), ones that are gone are marked resolved. Run after the sheet and every API source
 * synced. Writes only to trc.sheet_check_flags.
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
          posted_at = case
            when trc.sheet_check_flags.resolved_at is not null
              or trc.sheet_check_flags.kind <> excluded.kind
              or trc.sheet_check_flags.dash is distinct from excluded.dash
              or trc.sheet_check_flags.sheet is distinct from excluded.sheet
            then null else trc.sheet_check_flags.posted_at end,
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

type Row = { date: string; metric: Metric; kind: FlagKind; dash: number | null; sheet: number | null; first_seen_at: Date; resolved_at: Date | null; posted_at: Date | null };

export async function loadFlags(sql: postgres.Sql): Promise<Row[]> {
  return sql<Row[]>`
    select to_char(date, 'YYYY-MM-DD') as date, metric, kind, dash::float8 as dash, sheet::float8 as sheet, first_seen_at, resolved_at, posted_at
    from trc.sheet_check_flags order by date desc, metric`;
}

/**
 * The daily Slack post (the daily cron, after the sync): new and changed disagreements, what was fixed since the last post, and the
 * blank cells grouped by column. Posts to SLACK_SHEET_CHECK_WEBHOOK_URL, else the alert webhook, else the daily report's. With none
 * set it posts nothing and marks nothing posted, so the first post after one is set carries everything.
 */
export async function postSheetCheck(sql: postgres.Sql): Promise<string> {
  const url = env.slackSheetCheckWebhookUrl();
  if (!url) return "no webhook set";
  const rows = await loadFlags(sql);
  const [st] = await sql<Array<{ cursor: { lastPostAt?: string } | null }>>`select cursor from trc.sync_state where source = ${POST_STATE}`;
  const lastPostAt = st?.cursor?.lastPostAt ? new Date(st.cursor.lastPostAt) : null;
  const asFlag = (r: Row): Flag => ({ date: r.date, metric: r.metric, kind: r.kind, dash: r.dash, sheet: r.sheet });
  const open = rows.filter((r) => !r.resolved_at);
  const fresh = open.filter((r) => !r.posted_at);
  const fixed = rows.filter((r) => r.resolved_at && r.posted_at && r.kind === "differs" && (!lastPostAt || r.resolved_at > lastPostAt));
  const text = digest(fresh.map(asFlag), fixed.map(asFlag), open.map(asFlag), `${env.dashboardUrl()}/sheet-check`);

  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
  if (!res.ok) throw new Error(`Slack webhook returned ${res.status}: ${await res.text()}`);
  const now = new Date();
  await sql.begin(async (tx) => {
    await tx`update trc.sheet_check_flags set posted_at = ${now} where resolved_at is null and posted_at is null`;
    await tx`
      insert into trc.sync_state (source, cursor, updated_at) values (${POST_STATE}, ${tx.json({ lastPostAt: now.toISOString() })}, now())
      on conflict (source) do update set cursor = excluded.cursor, updated_at = now()`;
  });
  return `sent (${fresh.length} new, ${fixed.length} fixed, ${open.length} open)`;
}
