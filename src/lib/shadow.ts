// The shadow run (2026-12-07, before the switch off Supabase): every hour, a second copy of the tables is built in memory from the
// APIs alone (store.ts), with every write to GHL and Slack turned off, and every number the dashboard shows is computed from both
// it and Supabase and compared. The switch happens once they agree. Its report goes to the logs ("[shadow]") and the runtime cache.
import "server-only";
import { getCache } from "@vercel/functions";
import type postgres from "postgres";
import { rosterIn } from "./roster";
import { SHADOW_COPY, memoryStore, saveMemoryStore, serial, supabaseDb, withSql } from "./db";
import { env } from "./env";
import { laDay, loadDashboard, type WeekBounds } from "./metrics";
import { loadSalesTracker } from "./sales-tracker-data";
import { openCounts } from "./sheet-check";
import { laWallTimeToUtc } from "./session";
import { runSync } from "./sync";
import { webinarMatches } from "./webinar-tags";
import { diffValues, type Difference } from "./shadow-core";
import { copyMissingEvents, ensureZoomObject } from "./zoom-ghl";
import type { ZoomEventRow } from "./zoom-ghl-core";

const DAY = 86_400_000;
const REPORT_KEY = "shadow:report";

export type ShadowReport = {
  at: string;
  sync: { ok: boolean; failed: string[]; incomplete: string[]; skipped?: string };
  copy: { id: string; kb: number; rows: Record<string, number> } | null;
  zoom: { source: "ghl" | "supabase (GHL failed)" | "none"; object?: { created: boolean; fieldsAdded: string[] }; copy?: Awaited<ReturnType<typeof copyMissingEvents>>; error?: string };
  compared: number;
  differing: number;
  differences: Difference[];
  rows: Record<string, unknown>;
  ms: number;
};

const startOfLaDay = (ymd: string) => { const [y, m, d] = ymd.split("-").map(Number) as [number, number, number]; return laWallTimeToUtc(y, m - 1, d, 0, 0); };
const shiftYmd = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/** What the pages show, for one store: the webinar tab for three ranges and every host, the sales tab, the sheet check. */
async function everything(sql: postgres.Sql, now: Date): Promise<Record<string, unknown>> {
  return withSql(sql, async () => {
    const today = laDay(now);
    const isoDow = ((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
    const mon = shiftYmd(today, -(isoDow - 1));
    const weeks: WeekBounds = { lastMon: startOfLaDay(shiftYmd(mon, -7)), thisMon: startOfLaDay(mon), nextMon: startOfLaDay(shiftYmd(mon, 7)) };
    const out: Record<string, unknown> = {};
    // the roster is the store's own (roster.ts), so a store that has another closer list shows up as a difference
    const roster = await serial(() => rosterIn(sql));
    out.roster = roster;
    const hosts = roster.filter((c) => c.ghlUserId);
    for (const days of [7, 30, 120]) {
      const fromYmd = shiftYmd(today, -(days - 1));
      const from = startOfLaDay(fromYmd), prevFrom = startOfLaDay(shiftYmd(fromYmd, -days));
      for (const host of [null, ...hosts.map((h) => h.ghlUserId)]) {
        const d = await loadDashboard(from, now, prevFrom, new Date(now.getTime() + 14 * DAY), weeks, undefined, host);
        // when each store last synced is not a number on the page to compare
        const { sync: _s, lastOk: _l, ...rest } = d;
        out[`webinar ${days}d ${host ? hosts.find((h) => h.ghlUserId === host)!.key : "all"}`] = rest;
      }
    }
    const sales = await loadSalesTracker({ now, closers: null, basis: "evidence", shows: "salescall", bookings: true, dayStart: (d) => startOfLaDay(laDay(d)) });
    const { lastOk: _l, step: _s, ...salesRest } = sales;
    out.sales = salesRest;
    out.sheetCheck = await serial(() => openCounts(sql));
    out.webinarTags = await serial(() => webinarMatches(sql));
    return out;
  });
}

/** The webhook's events kept in Supabase (inputs, never results: the shadow's rebuild turns them into attendance itself). */
async function supabaseZoomEvents(): Promise<ZoomEventRow[]> {
  return serial(() => supabaseDb()<ZoomEventRow[]>`
    select event, zoom_type, zoom_id, instance_uuid, topic, instance_start, participant_key, email, name, at, received_at from trc.zoom_events`);
}

/**
 * The Zoom events, the way the live store will get them: from GHL (zoom-ghl.ts). While the dashboard still runs on Supabase the webhook
 * writes each event to both; this copies into GHL whatever GHL is missing (every event from before 2026-12-07, and any the webhook
 * could not save there), until `deadline`. If GHL can't be used the events are copied straight from Supabase so the rest of the
 * comparison still runs, and the report says so.
 */
async function zoomIntoGhl(mem: postgres.Sql, deadline: number): Promise<ShadowReport["zoom"]> {
  const g = env.ghl();
  if (!g) return { source: "none", error: "GHL is not configured" };
  try {
    const object = await ensureZoomObject(g);
    const copy = await copyMissingEvents(g, await supabaseZoomEvents(), deadline);
    return { source: "ghl", object, copy };
  } catch (err) {
    const error = err instanceof Error ? err.message.slice(0, 400) : String(err);
    const rows = await supabaseZoomEvents();
    for (let i = 0; i < rows.length; i += 500) await mem`insert into trc.zoom_events ${mem(rows.slice(i, i + 500))} on conflict (event, instance_uuid, participant_key, at) do nothing`;
    return { source: "supabase (GHL failed)", error };
  }
}

/**
 * The source tables row by row: which keys one store has and the other doesn't, and how many rows differ in a value that is read
 * from the source (synced_at and the like are left out). Names the record behind a number that differs.
 */
const KEYED: Array<{ table: string; key: string; cols: string }> = [
  { table: "registrations", key: "submission_id", cols: "contact_id, lower(email), full_name, created_at, session_at, utm_campaign, utm_content, utm_term" },
  { table: "appointments", key: "id", cols: "contact_id, lower(email), kind, calendar_id, start_at, appointment_status, host_user_id" },
  { table: "sales_calls", key: "id", cols: "contact_id, disposition, closer, cash_collected, contract_value, payment_terms, slot_at" },
  { table: "whop_payments", key: "id", cols: "lower(email), status, paid_at, total_usd, refunded_usd, product_id, excluded" },
  { table: "meta_daily", key: "date::text || '|' || campaign_id", cols: "round(spend_usd::numeric, 2), impressions, link_clicks, landing_page_views" },
  { table: "sheet_webinar_day", key: "date::text", cols: "show_ups, lm_purchases, lm_cash" },
];

async function rowDiffs(live: postgres.Sql, mem: postgres.Sql) {
  const out: Record<string, unknown> = {};
  for (const t of KEYED) {
    try {
      const read = async (sql: postgres.Sql) => new Map((await serial(() => sql.unsafe<Array<{ k: string; v: string }>>(
        `select ${t.key} as k, row(${t.cols})::text as v from trc.${t.table}`))).map((r) => [r.k, r.v]));
      const [a, b] = [await read(live), await read(mem)];
      const onlyLive = [...a.keys()].filter((k) => !b.has(k)), onlyMem = [...b.keys()].filter((k) => !a.has(k));
      const changed = [...a.keys()].filter((k) => b.has(k) && a.get(k) !== b.get(k));
      if (onlyLive.length || onlyMem.length || changed.length) {
        out[t.table] = {
          live: a.size, shadow: b.size, onlyLive: onlyLive.length, onlyShadow: onlyMem.length, changed: changed.length,
          sampleOnlyLive: onlyLive.slice(0, 10), sampleOnlyShadow: onlyMem.slice(0, 10),
          sampleChanged: changed.slice(0, 5).map((k) => ({ k, live: a.get(k), shadow: b.get(k) })),
        };
      }
    } catch (err) { out[t.table] = { error: err instanceof Error ? err.message.slice(0, 200) : String(err) }; }
  }
  return out;
}

export async function runShadow(budgetMs: number): Promise<ShadowReport> {
  const t0 = Date.now();
  const { sql: mem } = await memoryStore(SHADOW_COPY);
  const zoom = await zoomIntoGhl(mem, t0 + Math.min(300_000, budgetMs / 2));
  const sync = await withSql(mem, () => runSync("shadow", Math.max(60_000, budgetMs - (Date.now() - t0)), { writes: false, zoomEventsFromGhl: zoom.source === "ghl" }));
  const meta = await saveMemoryStore(SHADOW_COPY);

  const now = new Date();
  const results = sync.results ?? {};
  const live = await everything(supabaseDb(), now);
  const shadow = await everything(mem, now);
  const all = diffValues(live, shadow);
  const rows = await rowDiffs(supabaseDb(), mem);
  const report: ShadowReport = {
    at: now.toISOString(),
    sync: {
      ok: sync.ok,
      failed: Object.entries(results).filter(([, r]) => !r.ok).map(([k, r]) => `${k}: ${r.error ?? "failed"}`),
      incomplete: Object.entries(results).filter(([, r]) => r.detail && (r.detail as { complete?: boolean }).complete === false).map(([k]) => k),
      ...(sync.skipped ? { skipped: sync.skipped } : {}),
    },
    copy: { id: meta.id, kb: Math.round(meta.bytes / 1024), rows: meta.rows },
    zoom,
    compared: Object.keys(live).length,
    differing: all.length,
    differences: all.slice(0, 60),
    rows,
    ms: Date.now() - t0,
  };
  console.log(`[shadow] ${JSON.stringify(report)}`);
  await getCache({ namespace: "trc-store" }).set(REPORT_KEY, report, { ttl: 30 * 86_400, name: "" }).catch(() => {});
  return report;
}

export async function lastShadowReport(): Promise<ShadowReport | null> {
  return ((await getCache({ namespace: "trc-store" }).get(REPORT_KEY).catch(() => null)) as ShadowReport | null) ?? null;
}
