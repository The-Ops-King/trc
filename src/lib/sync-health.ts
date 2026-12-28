import "server-only";
import type postgres from "postgres";
import { env } from "./env";
import { dateTime } from "./format";
import { ALERT_AFTER_RUNS, WRITE_BACK_STEPS, diffIssues, findIssues, type Issue, type RunDetail } from "./sync-health-core";

const STATE = "sync_alerts";

/**
 * Start of the newest run whose data steps all succeeded: what "Updated" on the page means. A write-back step (the partial tag)
 * failing does not hold it back; any step that reads data for the page does.
 */
/** When the dash's payments were last read whole (Whop and GHL's Payment records both read): the payments run every 5 minutes, or a full run. */
export async function lastPaymentsSyncAt(sql: postgres.Sql): Promise<Date | null> {
  const [row] = await sql<Array<{ at: Date | null }>>`
    select max(started_at) as at from trc.sync_runs
    where finished_at is not null and coalesce((detail->'whop_payments'->>'ok')::boolean, false) and coalesce((detail->'ghl_payments'->>'ok')::boolean, false)
      and coalesce((detail->'whop_payments'->'detail'->>'complete')::boolean, true)`;
  return row?.at ?? null;
}

export async function lastDataSyncAt(sql: postgres.Sql): Promise<Date | null> {
  const [row] = await sql<Array<{ at: Date | null }>>`
    select max(r.started_at) as at from trc.sync_runs r
    where r.finished_at is not null and r.detail is not null and r.trigger not in ('payments', 'recount')
      and not exists (select 1 from jsonb_each(r.detail) e(k, v)
                      where coalesce((e.v->>'ok')::boolean, false) = false and e.k not in ${sql(WRITE_BACK_STEPS)})`;
  return row?.at ?? null;
}

/**
 * After each sync: works out what is wrong (a step failing ALERT_AFTER_RUNS times in a row, no data sync for 3 hours, the hourly
 * scheduler not running), and posts each problem once when it starts and once when it clears. Posts to SLACK_ALERT_WEBHOOK_URL
 * (or SLACK_WEBHOOK_URL); with neither set it only logs. Every opened problem is also logged as an error, so it shows in Vercel's
 * runtime errors. Never throws: a broken alert must not fail the sync.
 */
export async function checkSyncHealth(sql: postgres.Sql, now = new Date()): Promise<{ open: string[]; opened: string[]; cleared: string[]; posted: string }> {
  const runs = await sql<Array<{ detail: RunDetail | null }>>`
    select detail from trc.sync_runs where finished_at is not null and trigger not in ('payments', 'recount') order by id desc limit ${ALERT_AFTER_RUNS}`;
  const lastDataOkAt = await lastDataSyncAt(sql);
  const [hourly] = await sql<Array<{ at: Date | null }>>`select max(started_at) as at from trc.sync_runs where trigger = 'hourly'`;
  const issues = findIssues(runs, lastDataOkAt, hourly?.at ?? null, now, dateTime);

  const [st] = await sql<Array<{ cursor: { alerted?: Record<string, string> } | null }>>`select cursor from trc.sync_state where source = ${STATE}`;
  const { opened, cleared, next } = diffIssues(st?.cursor?.alerted ?? {}, issues, now);
  for (const i of opened) console.error(`[sync-health] ${i.text}`);
  for (const k of cleared) console.log(`[sync-health] cleared: ${k}`);

  let posted = "nothing new";
  if (opened.length || cleared.length) {
    // With nowhere to post, nothing is marked alerted, so problems already open are posted once a webhook is set.
    if (!env.slackAlertWebhookUrl()) return { open: issues.map((i) => i.key), opened: opened.map((i) => i.key), cleared, posted: "no webhook set" };
    try {
      posted = await post(opened, cleared);
    } catch (err) {
      // not saved as alerted: the next run tries again
      console.error(`[sync-health] alert not sent: ${err instanceof Error ? err.message : String(err)}`);
      return { open: issues.map((i) => i.key), opened: opened.map((i) => i.key), cleared, posted: "failed" };
    }
  }
  await sql`
    insert into trc.sync_state (source, cursor, updated_at) values (${STATE}, ${sql.json({ alerted: next } as postgres.JSONValue)}, now())
    on conflict (source) do update set cursor = excluded.cursor, updated_at = now()`;
  return { open: issues.map((i) => i.key), opened: opened.map((i) => i.key), cleared, posted };
}

async function post(opened: Issue[], cleared: string[]): Promise<string> {
  const url = env.slackAlertWebhookUrl()!;
  const lines = [
    ...opened.map((i) => `:warning: ${i.text}`),
    ...cleared.map((k) => `:white_check_mark: Resolved: ${k === "stale" ? "the data is syncing again" : k === "scheduler" ? "the hourly sync is running again" : `${k.replace(/^step:/, "")} is working again`}`),
  ];
  const text = `*TRC dashboard sync*\n${lines.join("\n")}\n<${env.dashboardUrl()}|Open dashboard> (Sync status at the bottom)`;
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
  if (!res.ok) throw new Error(`Slack webhook returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return "sent";
}
