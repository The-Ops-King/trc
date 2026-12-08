// The setter tab (James's ask, 2026-12-08): Jay's weekly setter report, every number split by segment, from GHL's own records.
import { redirect } from "next/navigation";
import { hasSession } from "@/lib/guard";
import { db, ready } from "@/lib/db";
import { laWallTimeToUtc } from "@/lib/session";
import { dateTime, usd } from "@/lib/format";
import { lastDataSyncAt } from "@/lib/sync-health";
import { loadSetter } from "@/lib/setter";
import {
  attendance, ratio, segmentNumbers, CADENCE_DAYS, BOOK_GRACE_MIN, CONNECTED_CALL_S, POSITIVE_OUTCOMES, SALE_DAYS, SEGMENTS, SEGMENT_LABEL,
  SEGMENT_TAG, TARGETS, type Segment, type SegmentNumbers, type Target,
} from "@/lib/setter-core";
import { Section } from "../ui";
import { Tabs } from "../tabs";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const DAY = 86_400_000;
const TZ = "America/Los_Angeles";
const PAGE_DEADLINE_MS = 25_000;
/** Below this many leads a rate is shown but not judged against its target. */
const MIN_SAMPLE = 10;
const laYmd = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const startOfLaDay = (ymd: string) => { const [y, m, d] = ymd.split("-").map(Number) as [number, number, number]; return laWallTimeToUtc(y, m - 1, d, 0, 0); };
const shiftDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const mondayOf = (ymd: string) => shiftDays(ymd, -((new Date(`${ymd}T12:00:00Z`).getUTCDay() + 6) % 7));
const shortDay = (ymd: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(new Date(`${ymd}T12:00:00Z`));
const pctText = (r: number | null) => (r === null ? "—" : `${(r * 100).toFixed(1)}%`);
const targetText = (t: Target, pct = true) => {
  const f = (v: number) => (pct ? `${Math.round(v * 100)}%` : String(v));
  if (t.high === null) return pct && t.low >= 1 ? "100%" : `${f(t.low)}+`;
  return `${f(t.low)}–${f(t.high)}`;
};

type Row = {
  label: string;
  info?: string;
  value: (n: SegmentNumbers) => string;
  rate?: (n: SegmentNumbers) => { v: number | null; sample: number };
  target?: Target | ((s: Segment | "all") => Target | null);
  pct?: boolean;
  only?: Segment[];
};

const ROWS: Row[] = [
  { label: "Leads", info: "Entered the segment this week.", value: (n) => String(n.leads) },
  { label: "Still in their 10 days", info: "Not booked and the cadence still running: these numbers can still move.", value: (n) => String(n.open) },
  { label: "Showed up to the webinar", only: ["pre_webinar"], value: (n) => `${n.showed ?? 0}`, rate: (n) => ({ v: ratio(n.showed ?? 0, n.leads), sample: n.leads }) },
  { label: "Contacted", info: "At least one call or text from the team.", value: (n) => String(n.contacted), rate: (n) => ({ v: ratio(n.contacted, n.leads), sample: n.leads }), target: TARGETS.contacted },
  { label: "Calls made", value: (n) => String(n.calls) },
  { label: "Texts sent", info: "By a person on the team. Workflow texts (reminders) are not counted.", value: (n) => String(n.texts) },
  { label: "Touches per lead", info: "Calls + texts ÷ leads contacted.", value: (n) => (n.contacted ? ((n.calls + n.texts) / n.contacted).toFixed(1) : "—"),
    rate: (n) => ({ v: n.contacted ? (n.calls + n.texts) / n.contacted : null, sample: n.contacted }), target: TARGETS.touchesPerLead, pct: false },
  { label: "Live connection", info: `A call of ${CONNECTED_CALL_S}s or more, either way, ÷ leads called.`, value: (n) => String(n.connected),
    rate: (n) => ({ v: ratio(n.connected, n.called), sample: n.called }), target: TARGETS.liveConnection },
  { label: "SMS response", info: "Leads who texted back ÷ leads texted.", value: (n) => String(n.textedBack), rate: (n) => ({ v: ratio(n.textedBack, n.texted), sample: n.texted }), target: TARGETS.smsResponse },
  { label: "Combined response", info: "Texted back or a connected call ÷ leads contacted.", value: (n) => String(n.responded), rate: (n) => ({ v: ratio(n.responded, n.contacted), sample: n.contacted }), target: TARGETS.combinedResponse },
  { label: "Positive engagement", info: `Last Outcome on the contact is ${[...POSITIVE_OUTCOMES].join(" or ")} ÷ leads contacted. The one number Daniel sets by hand.`,
    value: (n) => String(n.positive), rate: (n) => ({ v: ratio(n.positive, n.contacted), sample: n.contacted }), target: TARGETS.positive },
  { label: "Booked", info: `A welcome or sales call booked inside the window (pre-webinar: before the session).`, value: (n) => String(n.booked),
    rate: (n) => ({ v: ratio(n.booked, n.leads), sample: n.leads }),
    target: (s) => (s === "no_show" ? TARGETS.noShowBooked : s === "attended_no_book" ? TARGETS.attendedBooked : null) },
  { label: "Responders who booked", value: (n) => String(n.respondersBooked), rate: (n) => ({ v: ratio(n.respondersBooked, n.responded), sample: n.responded }), target: TARGETS.respondersBooked },
  { label: "Sales", info: `Closed won or deposit on a Sales Call within ${SALE_DAYS} days of entering the segment.`, value: (n) => String(n.sales) },
  { label: "Revenue", value: (n) => usd(n.revenue) },
  { label: "Cash", value: (n) => usd(n.cash) },
  { label: "Revenue per lead contacted", value: (n) => (n.contacted ? usd(n.revenue / n.contacted) : "—") },
  { label: "Revenue per booked call", value: (n) => (n.booked ? usd(n.revenue / n.booked) : "—") },
];

function total(ns: SegmentNumbers[]): SegmentNumbers {
  const t = { ...ns[0]!, showed: null } as SegmentNumbers;
  for (const k of Object.keys(t) as Array<keyof SegmentNumbers>) if (typeof t[k] === "number") (t as Record<string, unknown>)[k] = ns.reduce((a, n) => a + (n[k] as number), 0);
  return t;
}

function Cell({ row, n, seg }: { row: Row; n: SegmentNumbers; seg: Segment | "all" }) {
  if (row.only && (seg === "all" || !row.only.includes(seg))) return <td className="muted">—</td>;
  const r = row.rate?.(n);
  const t = typeof row.target === "function" ? row.target(seg) : row.target ?? null;
  const flag = r && t && r.v !== null ? (r.sample < MIN_SAMPLE ? "thin" : r.v >= t.low - 1e-9 ? "ok" : "miss") : null;
  return (
    <td>
      {row.value(n)}
      {r && row.pct !== false && <span className="muted"> · {pctText(r.v)}</span>}
      {flag === "ok" && <span className="badge ok">On target</span>}
      {flag === "miss" && <span className="badge miss">Below</span>}
      {flag === "thin" && <span className="badge thin">Too few</span>}
    </td>
  );
}

export default async function Setter({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  if (!(await hasSession())) redirect("/login");
  await ready();
  const sp = await searchParams;
  const now = new Date();
  const today = laYmd(now);
  const weekMon = /^\d{4}-\d{2}-\d{2}$/.test(sp.week ?? "") ? mondayOf(sp.week!) : mondayOf(today);
  const from = startOfLaDay(weekMon), to = startOfLaDay(shiftDays(weekMon, 7));
  const link = (wk: string) => (wk === mondayOf(today) ? "/setter" : `/setter?week=${wk}`);

  const sql = db();
  let data, lastOk, steps;
  try {
    [data, lastOk, steps] = await Promise.race([
      (async () => [
        await loadSetter(sql, now),
        await lastDataSyncAt(sql),
        await sql<{ detail: Record<string, { ok: boolean; error?: string; detail?: Record<string, unknown> }> | null }[]>`
          select detail from trc.sync_runs where finished_at is not null order by id desc limit 1`,
      ] as const)(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`no answer within ${PAGE_DEADLINE_MS / 1000}s`)), PAGE_DEADLINE_MS)),
    ]);
  } catch (err) {
    console.error(`[setter] page data failed: ${err instanceof Error ? err.message : String(err)}`);
    return <main><Tabs active="setter" /><div className="notice err"><b>The setter report couldn&apos;t load.</b> The cause is in the Vercel logs under &quot;[setter]&quot;.</div></main>;
  }
  const last = steps[0]?.detail ?? {};
  const stepErrors = (["ghl_messages", "setter_fields", "setter_tags"] as const).filter((k) => last[k] && !last[k]!.ok).map((k) => `${k}: ${last[k]!.error ?? "failed"}`);
  const tagPlan = last.setter_tags?.detail as { mode?: string; aborted?: string; open?: Record<string, number>; toAdd?: number; toRemove?: number } | undefined;

  const ctx = { now, messages: data.messages, team: data.team, fields: data.inputs.fields, sales: data.sales,
    showedFor: (e: { contactId: string | null; email: string | null; sessionAt: Date }) =>
      attendance({ contactId: e.contactId, email: e.email, createdAt: e.sessionAt, sessionAt: e.sessionAt }, e.sessionAt, data.inputs) === "attended" };
  const week = data.episodes.filter((e) => e.enteredAt >= from && e.enteredAt < to);
  const bySeg = SEGMENTS.map((s) => segmentNumbers(s, week.filter((e) => e.segment === s), ctx));
  const all = total(bySeg);
  const openNow = SEGMENTS.map((s) => data.episodes.filter((e) => e.segment === s && !e.bookedAt && e.enteredAt <= now && now < e.endsAt).length);
  const registrations = data.inputs.registrations.filter((r) => r.createdAt >= from && r.createdAt < to).length;

  return (
    <>
      <div className="bar">
        <div className="bar-inner">
          <div className="bar-top">
            <div className="brand">
              <img src="/logo.png" alt="Tiffany Rose Coaching" />
              <div><span className="eyebrow">Tiffany Rose Coaching</span><h1>Setter report</h1></div>
            </div>
            <div className="meta">
              <span>{lastOk ? `Updated ${dateTime(lastOk)}` : "Not synced yet"}</span>
              <form method="post" action="/api/sync"><button className="primary" type="submit">Sync now</button></form>
              <form method="post" action="/api/logout"><button type="submit">Log out</button></form>
            </div>
          </div>
          <Tabs active="setter" />
          <div className="bar-filters">
            <nav className="seg" aria-label="Week">
              <a href={link(shiftDays(weekMon, -7))}>← Week before</a>
              <a href={link(mondayOf(today))} className={weekMon === mondayOf(today) ? "active" : ""}>This week</a>
              <a href={link(shiftDays(weekMon, 7))}>Week after →</a>
            </nav>
          </div>
          <p className="summary">Leads who entered a segment {shortDay(weekMon)} – {shortDay(shiftDays(weekMon, 6))} (Pacific), each followed for their {CADENCE_DAYS} days. Calls and texts come from GHL&apos;s conversation history: nothing is logged by hand.</p>
        </div>
      </div>
      <main>
        {stepErrors.map((e) => <div key={e} className="notice err"><b>Sync problem:</b> {e}</div>)}
        {data.gaps.map((g) => <div key={g} className="notice warn">Not complete yet: {g}.</div>)}

        <Section title="This week's leads" intro="Jay's lead volume: registrations, then who each session turned into.">
          <div className="table-wrap">
            <table>
              <thead><tr><th>Registrations</th>{SEGMENTS.map((s) => <th key={s}>{SEGMENT_LABEL[s]}</th>)}<th>Attendance not known yet</th></tr></thead>
              <tbody><tr><td>{registrations}</td>{bySeg.map((n) => <td key={n.segment}>{n.leads}</td>)}<td>{data.unknownAttendance}</td></tr></tbody>
            </table>
          </div>
        </Section>

        <Section title="By segment" intro="Every number split by segment, against Jay's targets. A rate with fewer than 10 leads behind it is shown but not judged.">
          <div className="table-wrap">
            <table>
              <thead><tr><th></th>{SEGMENTS.map((s) => <th key={s}>{SEGMENT_LABEL[s]}</th>)}<th>All</th><th>Target</th></tr></thead>
              <tbody>
                {ROWS.map((row) => {
                  const t = typeof row.target === "function" ? null : row.target;
                  return (
                    <tr key={row.label}>
                      <td title={row.info}>{row.label}{row.info && <span className="muted"> ⓘ</span>}</td>
                      {bySeg.map((n) => <Cell key={n.segment} row={row} n={n} seg={n.segment} />)}
                      <Cell row={row} n={all} seg="all" />
                      <td className="muted">{t ? targetText(t, row.pct !== false) : typeof row.target === "function" ? "No-shows 10%+ · Attended 20%+" : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Section>

        <Section title="Daniel's lists right now" intro={`Leads whose ${CADENCE_DAYS} days are running and who haven't booked. Each carries its segment's tag in GHL, which the smart lists read. Attended-didn't-book starts ${BOOK_GRACE_MIN} minutes after the webinar ends.`}>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Segment</th><th>Open leads</th><th>GHL tag</th></tr></thead>
              <tbody>{SEGMENTS.map((s, i) => <tr key={s}><td>{SEGMENT_LABEL[s]}</td><td>{openNow[i]}</td><td><code>{SEGMENT_TAG[s]}</code></td></tr>)}</tbody>
            </table>
          </div>
          {tagPlan && (
            <p className="muted small">
              Tags: {tagPlan.aborted ? `not run yet (${tagPlan.aborted})`
                : tagPlan.mode === "live" ? `live. Last run added ${tagPlan.toAdd ?? 0} and removed ${tagPlan.toRemove ?? 0}.`
                : `dry run (nothing written to GHL). It would add ${tagPlan.toAdd ?? 0} and remove ${tagPlan.toRemove ?? 0}.`}
            </p>
          )}
        </Section>
      </main>
    </>
  );
}
