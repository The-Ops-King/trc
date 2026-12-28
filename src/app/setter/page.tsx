// The setter tab (James's ask, 2026-12-08): Jay's weekly setter report, every number split by segment, from GHL's own records.
import { redirect } from "next/navigation";
import { hasSession } from "@/lib/guard";
import { db, ready } from "@/lib/db";
import { laWallTimeToUtc } from "@/lib/session";
import { dateTime, usd } from "@/lib/format";
import { lastDataSyncAt } from "@/lib/sync-health";
import { loadSetter } from "@/lib/setter";
import {
  activity, peopleDialedByDay, attendance, ratio, segmentNumbers, CADENCE_DAYS, BOOK_GRACE_MIN, CONNECTED_CALL_S, DIAL_COLLAPSE_MIN, POSITIVE_OUTCOMES, SALE_DAYS,
  SEGMENTS, SEGMENT_LABEL, SEGMENT_TAG, SETTER_FROM, TARGETS, type Segment, type SegmentNumbers, type Target,
  SETTER_REASONS,
} from "@/lib/setter-core";
import { STAGES, STAGE_LABEL, SCRIPT_VALUE, desiredCards, windowVersions } from "@/lib/setter-pipeline";
import { Section } from "../ui";
import { Tabs } from "../tabs";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const DAY = 86_400_000;
const TZ = "America/Los_Angeles";
const PAGE_DEADLINE_MS = 25_000;
/** Below this many leads a rate is shown but not judged against its target. */
const MIN_SAMPLE = 10;
/** Above this share of leads still inside their window, a rate under target reads "In progress", not "Below". */
const OPEN_SHARE = 0.25;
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

/** Positive engagement is judged only when Last Outcome is filled in on this share of the contacted leads. */
const OUTCOME_COVERAGE = 0.8;
const NOT_PRE = (t: Target) => (s: Segment | "all") => (s === "pre_webinar" || s === "all" ? null : t);

const ROWS: Row[] = [
  { label: "Leads", info: "People who entered the segment this week (one per person and session).", value: (n) => String(n.leads) },
  { label: "Can't be reached", info: "DND on in GHL, or no phone. Left out of the rates below and off the lists.", value: (n) => String(n.leads - n.eligible) },
  { label: "Window still open", info: `Reachable, not booked and still inside their window (pre-webinar: until the session starts; after the webinar: to the end of day ${CADENCE_DAYS}). These numbers can still move.`, value: (n) => String(n.open) },
  { label: "Showed up to the webinar", only: ["pre_webinar"], value: (n) => `${n.showed ?? 0}`, rate: (n) => ({ v: ratio(n.showed ?? 0, n.leads), sample: n.leads }) },
  { label: "Contacted", info: "At least one call or text from the team ÷ leads who can be reached.", value: (n) => String(n.contacted), rate: (n) => ({ v: ratio(n.contacted, n.eligible), sample: n.eligible }), target: TARGETS.contacted },
  { label: "Calls to these leads", info: `Inside each lead's window, by anyone on the team. Redials within ${DIAL_COLLAPSE_MIN} minutes count once.`, value: (n) => String(n.calls) },
  { label: "Texts to these leads", info: "By a person on the team. Workflow texts (reminders) are not counted.", value: (n) => String(n.texts) },
  { label: "Touches per lead", info: "Calls + texts ÷ leads who can be reached. Pre-webinar windows are shorter than the 10-day cadence, so it isn't judged there.",
    value: (n) => (n.eligible ? ((n.calls + n.texts) / n.eligible).toFixed(1) : "—"),
    rate: (n) => ({ v: n.eligible ? (n.calls + n.texts) / n.eligible : null, sample: n.eligible }), target: NOT_PRE(TARGETS.touchesPerLead), pct: false },
  { label: "Live connection", info: `A call of ${CONNECTED_CALL_S}s or more, either way, after the team's first touch ÷ leads called.`, value: (n) => String(n.connected),
    rate: (n) => ({ v: ratio(n.connected, n.called), sample: n.called }), target: TARGETS.liveConnection },
  { label: "SMS response", info: "Texted back after the team texted them (a STOP doesn't count) ÷ leads texted.", value: (n) => String(n.textedBack), rate: (n) => ({ v: ratio(n.textedBack, n.texted), sample: n.texted }), target: TARGETS.smsResponse },
  { label: "Combined response", info: "Texted back after any team touch, or a connected call ÷ leads contacted.", value: (n) => String(n.responded), rate: (n) => ({ v: ratio(n.responded, n.contacted), sample: n.contacted }), target: TARGETS.combinedResponse },
  { label: "Positive engagement", info: `Last Outcome on the contact is ${[...POSITIVE_OUTCOMES].join(" or ")} ÷ leads contacted. The one number the setter sets by hand, so it is only judged once a Last Outcome is filled in on at least ${Math.round(OUTCOME_COVERAGE * 100)}% of the contacted leads; until then it shows how many are filled in.`,
    value: (n) => (n.contacted && n.outcomesFiled < OUTCOME_COVERAGE * n.contacted ? `not tracked yet (${n.outcomesFiled} of ${n.contacted} filled in)` : String(n.positive)),
    rate: (n) => ({ v: n.outcomesFiled >= OUTCOME_COVERAGE * n.contacted ? ratio(n.positive, n.contacted) : null, sample: n.contacted }), target: TARGETS.positive },
  { label: "Booked", info: `A welcome or sales call booked inside the window (pre-webinar: before the session) ÷ all leads, reachable or not (anyone can book themselves). Cancelled bookings don't count.`, value: (n) => String(n.booked),
    rate: (n) => ({ v: ratio(n.booked, n.leads), sample: n.leads }),
    target: (s) => (s === "no_show" ? TARGETS.noShowBooked : s === "attended_no_book" ? TARGETS.attendedBooked : null) },
  { label: "Responders who booked", value: (n) => String(n.respondersBooked), rate: (n) => ({ v: ratio(n.respondersBooked, n.responded), sample: n.responded }), target: TARGETS.respondersBooked },
  { label: "Sales", info: `Closed won or deposit on a Sales Call within ${SALE_DAYS} days of entering the segment, credited to one window only: the latest one where the team reached the lead or they booked. A sale the setters never touched isn't counted.`, value: (n) => String(n.sales) },
  { label: "Revenue", value: (n) => usd(n.revenue) },
  { label: "Cash", value: (n) => usd(n.cash) },
  { label: "Revenue per lead contacted", value: (n) => (n.contacted ? usd(n.revenue / n.contacted) : "—") },
  { label: "Revenue per booked call", value: (n) => (n.booked ? usd(n.revenue / n.booked) : "—") },
];

function targetCell(row: Row): string {
  if (!row.target) return "";
  if (typeof row.target !== "function") return targetText(row.target, row.pct !== false);
  const ns = row.target("no_show"), an = row.target("attended_no_book");
  if (!ns || !an) return "";
  const f = (t: Target) => targetText(t, row.pct !== false);
  return f(ns) === f(an) ? `After the webinar: ${f(ns)}` : `No-shows ${f(ns)} · Attended ${f(an)}`;
}

function Cell({ row, n, seg }: { row: Row; n: SegmentNumbers; seg: Segment | "all" }) {
  if (row.only && (seg === "all" || !row.only.includes(seg))) return <td className="muted">—</td>;
  const r = row.rate?.(n);
  if (r && r.v === null && n.leads > 0 && row.label === "Positive engagement") return <td className="muted">{row.value(n)}</td>;
  const t = typeof row.target === "function" ? row.target(seg) : row.target ?? null;
  // while a good share of the leads are still inside their window, a miss isn't one yet
  const stillOpen = n.eligible > 0 && n.open / n.eligible > OPEN_SHARE;
  const flag = r && t && r.v !== null ? (r.sample < MIN_SAMPLE ? "thin" : r.v >= t.low - 1e-9 ? "ok" : stillOpen ? "open" : "miss") : null;
  return (
    <td>
      {row.value(n)}
      {r && row.pct !== false && <span className="muted"> · {pctText(r.v)}</span>}
      {flag === "ok" && <span className="badge ok">On target</span>}
      {flag === "miss" && <span className="badge miss">Below</span>}
      {flag === "thin" && <span className="badge thin">Too few</span>}
      {flag === "open" && <span className="badge thin" title={`${n.open} of ${n.eligible} leads are still inside their window`}>In progress</span>}
    </td>
  );
}

export default async function Setter({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  if (!(await hasSession())) redirect("/login");
  await ready();
  const sp = await searchParams;
  const now = new Date();
  const today = laYmd(now);
  const firstMon = mondayOf(laYmd(SETTER_FROM));
  const asked = /^\d{4}-\d{2}-\d{2}$/.test(sp.week ?? "") ? mondayOf(sp.week!) : mondayOf(today);
  const weekMon = asked < firstMon ? firstMon : asked;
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
          select detail from trc.sync_runs where finished_at is not null and trigger not in ('payments', 'recount') order by id desc limit 1`,
      ] as const)(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`no answer within ${PAGE_DEADLINE_MS / 1000}s`)), PAGE_DEADLINE_MS)),
    ]);
  } catch (err) {
    console.error(`[setter] page data failed: ${err instanceof Error ? err.message : String(err)}`);
    return <main><Tabs active="setter" /><div className="notice err"><b>The setter report couldn&apos;t load.</b> The cause is in the Vercel logs under &quot;[setter]&quot;.</div></main>;
  }
  const last = steps[0]?.detail ?? {};
  const stepErrors = (["ghl_messages", "setter_fields", "setter_tags", "setter_pipeline"] as const).filter((k) => last[k] && !last[k]!.ok).map((k) => `${k}: ${last[k]!.error ?? "failed"}`);
  const tagPlan = last.setter_tags?.detail as { mode?: string; aborted?: string; toAdd?: number; toRemove?: number; added?: number; removed?: number; left?: number; failed?: number;
    scriptAdds?: number; sessionWrites?: number; scriptsMode?: string; sessionMode?: string; scripts?: Record<string, string> } | undefined;

  const ctx = { now, messages: data.messages, team: data.team, fields: data.inputs.fields, credited: data.credited,
    showedFor: (e: { contactId: string | null; email: string | null; sessionAt: Date }) => attendance(e, e.sessionAt, data.inputs) === "attended" };
  const week = data.episodes.filter((e) => e.enteredAt >= from && e.enteredAt < to);
  const bySeg = SEGMENTS.map((s) => segmentNumbers(s, week.filter((e) => e.segment === s), ctx));
  const all = segmentNumbers("all", week, ctx);
  const openNow = SEGMENTS.map((s) => new Set(data.episodes.filter((e) => e.segment === s && !e.bookedAt && !e.unreachable && e.enteredAt <= now && now < e.endsAt).map((e) => e.person)).size);
  const registrants = new Set(data.inputs.registrations.filter((r) => r.createdAt >= from && r.createdAt < to)
    .map((r) => r.contactId ?? r.email?.toLowerCase()).filter(Boolean)).size;
  const sessions = data.sessions.filter((t) => t.sessionAt >= from && t.sessionAt < to);
  const sorted = sessions.filter((t) => t.pending < t.registrants);
  const unmatched = sorted
    .reduce((a, t) => { const z = data.zoomJoiners.get(t.sessionAt.toISOString()); return a + (z ? z.joined - z.matched : 0); }, 0);
  const people = activity(data.messages, data.team, from, to);
  // the EOD's Outbound dials, day by day (each person once a day), for everyone on the team who dialed this week
  const weekDays = Array.from({ length: 7 }, (_, i) => shiftDays(laYmd(from), i));
  const dialed = peopleDialedByDay(data.messages, data.team, from, to, laYmd);
  const dialers = [...dialed].map(([userId, byDay]) => ({ userId, byDay, total: [...byDay.values()].reduce((a, n) => a + n, 0) })).sort((a, b) => b.total - a.total);

  // James's pipeline: where each touched lead's card belongs now (the same rule the sync writes to GHL)
  const cards = desiredCards(data.episodes, ctx);
  const stageCount = STAGES.map((st) => [...cards.values()].filter((c) => c.stage === st).length);
  const pipePlan = last.setter_pipeline?.detail as { mode?: string; aborted?: string; writes?: number; written?: number; failed?: number; left?: number } | undefined;
  const pipeLine = !pipePlan ? "not run yet"
    : pipePlan.aborted ? `not run (${pipePlan.aborted})`
    : pipePlan.mode === "live" ? `live. Last run wrote ${pipePlan.written ?? 0} card${pipePlan.written === 1 ? "" : "s"}${pipePlan.left ? `; ${pipePlan.left} more next run` : ""}${pipePlan.failed ? `; ${pipePlan.failed} failed` : ""}.`
    : `dry run (nothing written to GHL). It would create or move ${pipePlan.writes ?? 0} card${pipePlan.writes === 1 ? "" : "s"}.`;

  // Script versions: each window by the version it was worked with (the version tags on the contact, in order; setter-pipeline.ts)
  const scriptsFromRaw = process.env.SETTER_SCRIPTS_FROM?.trim();
  const scriptsFrom = scriptsFromRaw && !Number.isNaN(+new Date(scriptsFromRaw)) ? new Date(scriptsFromRaw) : null;
  const byScript = SEGMENTS.map((seg) => {
    const eps = data.episodes.filter((e) => e.segment === seg && e.enteredAt <= now);
    const perContact = new Map<string, typeof eps>();
    for (const e of eps) if (e.contactId) perContact.set(e.contactId, [...(perContact.get(e.contactId) ?? []), e]);
    const versionOf = new Map<(typeof eps)[number], string>();
    for (const [id, list] of perContact) {
      const vs = windowVersions(list, data.inputs.fields.get(id)?.scriptTags, seg, scriptsFrom);
      list.forEach((e, i) => versionOf.set(e, vs[i]!));
    }
    const versions = new Map<string, typeof eps>();
    for (const e of eps) { const v = versionOf.get(e) ?? ""; versions.set(v, [...(versions.get(v) ?? []), e]); }
    return { seg, rows: [...versions].sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b, "en", { numeric: true }))).map(([v, list]) => ({ v, n: segmentNumbers(seg, list, ctx) })) };
  });

  // Calls the engine's Setter cadence has due (Next Call Due on the contact, as of its last read): due today, and overdue (an earlier day)
  const openEps = data.episodes.filter((e) => e.contactId && !e.bookedAt && !e.unreachable && e.enteredAt <= now && now < e.endsAt);
  const due = openEps
    // only the Setter cadence's calls: a lead the Leap cycle has keeps its own due dates, which aren't setter calls
    .filter((e) => SETTER_REASONS.includes(data.inputs.fields.get(e.contactId!)?.entryReason ?? ""))
    .map((e) => ({ e, day: data.inputs.fields.get(e.contactId!)?.nextCallDue ?? null }))
    .filter((x): x is { e: typeof x.e; day: string } => !!x.day && x.day <= today)
    .sort((a, b) => a.day.localeCompare(b.day));
  const overdue = due.filter((x) => x.day < today);
  const tagLine = !tagPlan ? null
    : tagPlan.aborted ? `not run (${tagPlan.aborted})`
    : tagPlan.mode === "live" ? `live. Last run added ${tagPlan.added ?? 0} and removed ${tagPlan.removed ?? 0}${tagPlan.left ? `; ${tagPlan.left} more next run` : ""}${tagPlan.failed ? `; ${tagPlan.failed} failed` : ""}.`
    : `dry run (nothing written to GHL). It would add ${tagPlan.toAdd ?? 0} and remove ${tagPlan.toRemove ?? 0}.`;
  // script tags (SETTER_SCRIPTS) and the webinar time for the morning-of call (SETTER_SESSION): each its own switch
  const scriptLine = !tagPlan || tagPlan.aborted || tagPlan.scriptAdds === undefined ? null
    : `${tagPlan.scriptsMode === "live" ? "live" : "dry run"}: ${tagPlan.scriptAdds} to add this run (current: ${Object.entries(tagPlan.scripts ?? {}).map(([s, v]) => `${s.replace(/_/g, " ")} ${v}`).join(", ") || "none set"}).`;
  const sessionLine = !tagPlan || tagPlan.aborted || tagPlan.sessionWrites === undefined ? null
    : `${tagPlan.sessionMode === "live" ? "live" : "dry run"}: ${tagPlan.sessionWrites} pre-webinar lead${tagPlan.sessionWrites === 1 ? "" : "s"} to write.`;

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
              {weekMon > firstMon && <a href={link(shiftDays(weekMon, -7))}>← Week before</a>}
              <a href={link(mondayOf(today))} className={weekMon === mondayOf(today) ? "active" : ""}>This week</a>
              <a href={link(shiftDays(weekMon, 7))}>Week after →</a>
            </nav>
          </div>
          <p className="summary">Leads who entered a segment {shortDay(weekMon)} – {shortDay(shiftDays(weekMon, 6))} (Pacific), each followed through their window. Calls and texts come from GHL&apos;s conversation history: nothing is logged by hand.</p>
        </div>
      </div>
      <main>
        {stepErrors.map((e) => <div key={e} className="notice err"><b>Sync problem:</b> {e}</div>)}
        {data.gaps.map((g) => <div key={g} className="notice warn">Not complete yet: {g}.</div>)}

        <Section title="This week's leads" intro="Jay's lead volume: people who registered this week, then what each of this week's sessions turned into.">
          <div className="table-wrap">
            <table>
              <thead><tr><th>Registered this week</th>{SEGMENTS.map((s) => <th key={s}>{SEGMENT_LABEL[s]}</th>)}</tr></thead>
              <tbody><tr><td>{registrants}</td>{bySeg.map((n) => <td key={n.segment}>{n.leads}</td>)}</tr></tbody>
            </table>
          </div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Session (Pacific)</th><th>Registrants</th><th>Attended</th><th>No-show</th><th>Not known</th><th>Not leads</th><th>Zoom joiners (matched)</th></tr></thead>
              <tbody>
                {sessions.length === 0 && <tr><td colSpan={7} className="muted">No session this week.</td></tr>}
                {sessions.map((t) => {
                  const z = data.zoomJoiners.get(t.sessionAt.toISOString());
                  return (
                    <tr key={t.sessionAt.toISOString()}>
                      <td>{dateTime(t.sessionAt)}</td><td>{t.registrants}</td>
                      {t.pending === t.registrants
                        ? <td colSpan={3} className="muted">{t.attendedSoFar} attended so far · sorted {BOOK_GRACE_MIN} minutes after it ends</td>
                        : <><td>{t.attended}</td><td>{t.noShow}</td><td>{t.unknown}</td></>}
                      <td title="Already a customer, or had a call booked: in no setter list">{t.notLeads}</td>
                      <td>{z ? `${z.joined} (${z.matched})` : "—"}</td>
                    </tr>
                  );
                })}
                {sorted.length > 1 && (
                  <tr><td><b>Total (sorted sessions)</b></td><td>{sorted.reduce((a, t) => a + t.registrants, 0)}</td><td>{sorted.reduce((a, t) => a + t.attended, 0)}</td>
                    <td>{sorted.reduce((a, t) => a + t.noShow, 0)}</td><td>{sorted.reduce((a, t) => a + t.unknown, 0)}</td><td>{sorted.reduce((a, t) => a + t.notLeads, 0)}</td>
                    <td>{sorted.reduce((a, t) => a + (data.zoomJoiners.get(t.sessionAt.toISOString())?.joined ?? 0), 0)}</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {unmatched > 0 && (
            <div className="notice warn">
              {unmatched} people Zoom saw in this week&apos;s webinars couldn&apos;t be matched to a registrant (the webinar room gives names, not emails),
              so up to {unmatched} of the no-shows above may have attended. Zoom registration (Jim&apos;s v6) closes this gap.
            </div>
          )}
          <p className="muted small">&quot;Not known&quot;: Zoom reported nothing for the session and GHL&apos;s webinar fields are empty, so these registrants are in neither post-webinar list. &quot;Not leads&quot;: already a customer (their GHL tags or a closed sale) or a call already booked.</p>
        </Section>

        <Section title="By segment" intro="Every number split by segment, against Jay's targets. A segment column counts each person once per session; All counts each person once. A rate with fewer than 10 leads behind it is shown but not judged, and one under target while more than a quarter of the leads are still inside their window reads In progress.">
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
                      <td className="muted">{targetCell(row)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Section>

        <Section title="Who did the work this week" intro={`Every call and text each person made this week from GHL, to any lead (not only the segments). Calls fold redials within ${DIAL_COLLAPSE_MIN} minutes into one; dials are the raw count.`}>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Person</th><th>Calls</th><th>Dials</th><th>Connected</th><th>Texts</th><th>Leads touched</th></tr></thead>
              <tbody>
                {people.length === 0 && <tr><td colSpan={6} className="muted">No calls or texts from the team this week.</td></tr>}
                {people.map((p) => (
                  <tr key={p.userId}><td>{data.teamNames.get(p.userId) ?? p.userId}</td><td>{p.calls}</td><td>{p.dials}</td><td>{p.connected}</td><td>{p.texts}</td><td>{p.leads}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section title="Outbound dials, each person once a day" intro="The people each person called from GHL each day: someone dialed three times in a day counts once. For anyone who files an end of day, this is the number its Outbound dials is filled in with, from the same GHL call log; workflow calls are left out. This table updates with each sync, so today can trail the end of day by a few minutes. The week adds up the days, so someone called on two days counts on each.">
          <div className="table-wrap">
            <table>
              <thead><tr><th>Person</th>{weekDays.map((d) => <th key={d}>{shortDay(d)}</th>)}<th>Week</th></tr></thead>
              <tbody>
                {dialers.length === 0 && <tr><td colSpan={weekDays.length + 2} className="muted">Nobody on the team dialed anyone from GHL this week.</td></tr>}
                {dialers.map((p) => (
                  <tr key={p.userId}><td>{data.teamNames.get(p.userId) ?? p.userId}</td>{weekDays.map((d) => <td key={d}>{p.byDay.get(d) ?? 0}</td>)}<td><strong>{p.total}</strong></td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section title="Setter pipeline" intro="James's pipeline in GHL (TRC – Setter Outreach). A card appears once the team calls or texts a lead in a window and moves on its own: Responded on a text back or a connected call, Booked on a call booked in the window, Showed when that call happens, Won on a sale credited to the setters. A card never moves back down: a lead who replied stays Responded through later windows. Lost: a STOP, Last Outcome Not Interested / Financial DQ / Do Not Call, a lost or DQ Sales Call, or day 10 after the webinar with no booking; a new window the team works reopens it. A card moved by hand is moved back on the next sync.">
          <div className="table-wrap">
            <table>
              <thead><tr>{STAGES.map((st) => <th key={st}>{STAGE_LABEL[st]}</th>)}<th>All</th></tr></thead>
              <tbody><tr>{stageCount.map((n, i) => <td key={STAGES[i]}>{n}</td>)}<td>{cards.size}</td></tr></tbody>
            </table>
          </div>
          <p className="muted small">GHL pipeline: {pipeLine}</p>
        </Section>

        <Section title="By script version" intro={`Every lead since ${shortDay(laYmd(SETTER_FROM))}, by the script version they were worked with. Each window counts under the version that was current when it opened: the contact gets a script-<segment>-<version> tag then, and keeps it. To start a new script, change the version in GHL: Settings › Custom Values › "${SCRIPT_VALUE.no_show}" (and the other two). Name versions so they count up (v1, v2, v3) and never reuse an old one: the tab orders a lead's versions by name. "Not tagged": windows that opened before script tags started.`}>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Segment</th><th>Script</th><th>Leads</th><th>Contacted</th><th>Combined response</th><th>Responders who booked</th><th>Booked</th></tr></thead>
              <tbody>
                {byScript.flatMap(({ seg, rows }) => rows.map(({ v, n }) => (
                  <tr key={`${seg}-${v}`}>
                    <td>{SEGMENT_LABEL[seg]}</td><td>{v ? <code>{v}</code> : <span className="muted">Not tagged</span>}</td><td>{n.leads}</td>
                    <td>{n.contacted} <span className="muted">· {pctText(ratio(n.contacted, n.eligible))}</span></td>
                    <td>{n.responded} <span className="muted">· {pctText(ratio(n.responded, n.contacted))}</span></td>
                    <td>{n.respondersBooked} <span className="muted">· {pctText(ratio(n.respondersBooked, n.responded))}</span></td>
                    <td>{n.booked} <span className="muted">· {pctText(ratio(n.booked, n.leads))}</span></td>
                  </tr>
                )))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section title="Calls due" intro="Open setter leads whose Next Call Due (set by the engine's Setter cadence when a call is due, cleared when it's dialed) is today or earlier, as of each contact's last read (every 3 hours). Overdue = due on an earlier day and still not dialed.">
          <p>{due.length - overdue.length} due today · <b>{overdue.length} overdue</b></p>
          {overdue.length > 0 && (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Lead</th><th>Segment</th><th>Due since</th></tr></thead>
                <tbody>{overdue.slice(0, 50).map(({ e, day }) => (
                  <tr key={e.contactId!}><td><a href={`https://app.gohighlevel.com/v2/location/uIbhnKYVOLg9JOk0MyyD/contacts/detail/${e.contactId}`} target="_blank" rel="noreferrer">{data.names.get(e.contactId!) ?? e.contactId}</a></td>
                    <td>{SEGMENT_LABEL[e.segment]}</td><td>{shortDay(day)}</td></tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </Section>

        <Section title="Setter lists right now" intro={`Leads whose window is running, who haven't booked and can be reached. Each carries its segment's tag in GHL, which the smart lists read. The post-webinar lists start ${BOOK_GRACE_MIN} minutes after the webinar ends and run to the end of day ${CADENCE_DAYS}.`}>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Segment</th><th>Open leads</th><th>GHL tag</th></tr></thead>
              <tbody>{SEGMENTS.map((s, i) => <tr key={s}><td>{SEGMENT_LABEL[s]}</td><td>{openNow[i]}</td><td><code>{SEGMENT_TAG[s]}</code></td></tr>)}</tbody>
            </table>
          </div>
          {tagLine && <p className="muted small">Tags: {tagLine}</p>}
          {scriptLine && <p className="muted small">Script tags: {scriptLine}</p>}
          {sessionLine && <p className="muted small">Setter Session At (webinar time for the morning-of call): {sessionLine}</p>}
        </Section>
      </main>
    </>
  );
}
