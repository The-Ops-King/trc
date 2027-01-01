import { redirect } from "next/navigation";
import { hasSession } from "@/lib/guard";
import { env } from "@/lib/env";
import { earlierLabel } from "@/lib/webinar-compare";
import { loadDashboard, laDay, PITCH_MINUTE, type PeriodFunnel, type PeriodTotals, type SessionRow } from "@/lib/metrics";
import type { AdRow, LtvCac } from "@/lib/dash";
import { adKey, countPartials, partialsByAd, partialsBySession, registrantsOf, type FunnelPerson, type PartialCounts } from "@/lib/partials.ts";
import { judge, type Targets } from "@/lib/targets";
import { GROUP_LABEL, TYPE_LABEL, dateTime, div, num, pct, sessionLabel, usd } from "@/lib/format";
import { laWallTimeToUtc } from "@/lib/session";
import { loadRoster } from "@/lib/roster";
import type { Closer } from "@/lib/roster-core";
import { db, ready, serial } from "@/lib/db";
import { openCounts } from "@/lib/sheet-check";
import { accuracyRuns } from "@/lib/recount";
import { summary } from "@/lib/recount-core";
import { webinarMatches } from "@/lib/webinar-tags";
import { Card, DailyChart, Delta, Info, Section } from "./ui";
import { Tabs } from "./tabs";
import { CashNames, DRILL, FunnelDrills } from "./drills";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const RANGES = [1, 2, 7, 30, 60, 90] as const;
/** The date presets' names: 1 = today, 2 = today and yesterday (Tyler, 2026-11-13), the rest the last N days. */
const rangeName = (n: number) => (n === 1 ? "Today" : n === 2 ? "Today and yesterday" : `${n} days`);
const DAY = 86_400_000;
/** Show a warning when the last successful sync is older than this (it runs every hour). */
/** Shop Pay sales come from the GHL Sales Calls until Shop Pay itself is connected. */
const SHOP_PAY_NOTE = <p>Shop Pay sales come from GHL&apos;s Sales Call records (closed won, Cash Collected, Payment Terms &quot;Shop Pay&quot;) until Shop Pay is connected.</p>;

const STALE_AFTER_MS = 3 * 60 * 60 * 1000;
/** Give up well before Vercel's 60s limit, so a stalled database shows a message instead of a timeout page. */
const PAGE_DEADLINE_MS = 25_000;

const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", ...o });
/** "Tue, Nov 10 · 9 AM" */
const sessionDay = (d: Date) => `${fmt({ weekday: "short", month: "short", day: "numeric" }).format(d)} · ${fmt({ hour: "numeric", minute: "2-digit" }).format(d).replace(":00", "")}`;
const shortDate = (d: Date) => fmt({ weekday: "short", month: "short", day: "numeric" }).format(d);
const shortDay = (ymd: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${ymd}T12:00:00Z`));
const pctOf = (r: number | null, digits = 1) => (r === null ? "—" : `${(r * 100).toFixed(digits)}%`);
const times = (n: number | null) => (n === null ? "—" : `${n.toFixed(2)}×`);
const rate = (x: number, y: number) => (y ? x / y : null);

function withDeadline<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p.finally(() => clearTimeout(timer)),
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer within ${ms / 1000}s`)), ms); }),
  ]);
}

function sum<K extends keyof SessionRow>(rows: SessionRow[], k: K): number {
  return rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);
}

/** Every number on the page from one period's data, so this period and the one before are computed the same way. */
function figures(t: PeriodTotals, f: PeriodFunnel, held: SessionRow[], ltv: LtvCac, pc: PartialCounts, people: FunnelPerson[]) {
  const a = held.filter((s) => s.attendees !== null);              // attendance from Zoom or the tracker
  const z = held.filter((s) => s.attendance_source === "zoom");    // stayed to pitch and attendee → buyer need Zoom
  const clicks = t.landing_page_views || t.link_clicks;
  return {
    adSpend: t.ad_spend,
    cpc: rate(t.ad_spend, t.link_clicks),
    outCtr: rate(t.outbound_clicks, t.impressions),
    signups: t.registrants,
    optIn: rate(pc.adRegistrantsOnAdDays, clicks),
    costPerReg: rate(t.ad_spend, t.registrants_on_ad_days),
    // webinar registrants (people, partials.ts) = partials (never booked a call) + booked a call
    registrants: pc.registrants,
    partials: pc.partials,
    booked: pc.booked,
    partialRate: rate(pc.partials, pc.registrants),
    bookedRate: rate(pc.booked, pc.registrants),
    // the cost metric: ad spend ÷ registrants on days with ad data (not ÷ partials, which rises as booking improves)
    costPerContact: rate(t.ad_spend, pc.registrantsOnAdDays),
    // the people registered for these webinars, each once (adding up the webinars counts someone in two of them twice)
    registered: registrantsOf(people, new Set(held.map((s) => s.session_at.toISOString()))),
    attendees: sum(a, "attendees"),
    attRegs: sum(a, "registrants"),
    attendance: a.length ? rate(sum(a, "attendees"), sum(a, "registrants")) : null,
    zoomAttendees: sum(z, "attendees"),
    zoomMatched: sum(z, "attendees_matched"),
    stayed: z.length ? rate(sum(z, "stayed_to_pitch"), sum(z, "attendees")) : null,
    buyers: sum(held, "buyers"),
    cash: sum(held, "cash"),
    lmBuys: sum(held, "lm_purchases"),
    lmCash: sum(held, "lm_cash"),
    attBuyer: z.length ? rate(sum(z, "attendee_buyers"), sum(z, "attendees")) : null,
    onbBooked: f.onb_booked,
    onbAttended: f.onb_attended,
    // the show rate reads the evidence directly (Tyler, 2026-12-02: "Tiffany shouldn't have to do EOD we should just get it directly
    // from zoom or fathom or both"): GHL's own mark when someone set one, else the Sales Call (the engine's Fathom review), else Zoom.
    // It does not wait for welcome-status.ts to write the mark into GHL.
    onbKnown: f.onb_booked - f.onb_unknown,
    onbShowed: f.onb_attended,
    showRate: f.onb_booked - f.onb_unknown > 0 ? f.onb_attended / (f.onb_booked - f.onb_unknown) : null,
    htFromCalls: f.ht_after_onb_attended,
    callToHt: rate(f.ht_after_onb_attended, f.onb_attended),
    htCash: f.ht_cash,
    htBuyers: f.ht_buyers,
    pif: rate(f.ht_pif, f.ht_purchases),
    // ROAS (Jay, 2026-12-08). High-ticket is the headline, since dash cash is high-ticket only (Tyler, 2026-12-07). The $97 sales
    // are shown beside it, not folded in: they come from the hand-typed tracker, by webinar, until the Kajabi receiver stores them.
    roas: rate(f.ht_cash, t.ad_spend),
    roasLm: rate(sum(held, "lm_cash"), t.ad_spend),
    roasTotal: rate(f.ht_cash + sum(held, "lm_cash"), t.ad_spend),
    cac: ltv.cac,
    ltv: ltv.ltv,
    ltvCac: ltv.ratio,
    failed: t.failed.people,
  };
}

/** Cut / scale / watch for an ad, from the cost-per-high-ticket-buyer target (PMU's "KPI Max Cost Per Close"). Needs Meta spend. */
function verdict(r: AdRow, t: Targets): { key: string; label: string; why: string } | null {
  if (r.spend === null) return null;
  const max = t.costPerCloseMax ?? 3000;
  const usd0 = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
  if (r.spend < max) return { key: "early", label: "Too early", why: `Under ${usd0(max)} spent` };
  if (r.ht_buyers === 0 && r.spend >= 2 * max) return { key: "cut", label: "Cut", why: `${usd0(r.spend)} spent, no high-ticket buyers` };
  if (r.ht_buyers >= 2 && r.spend / r.ht_buyers <= max) return { key: "scale", label: "Scale", why: `${r.ht_buyers} high-ticket buyers at ${usd0(r.spend / r.ht_buyers)} each` };
  return { key: "watch", label: "Watch", why: "Not enough to call either way" };
}

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ days?: string; range?: string; synced?: string; cmp?: string; from?: string; to?: string; host?: string }> }) {
  if (!(await hasSession())) redirect("/login");
  await ready();
  const sp = await searchParams;
  // This week's webinars compare against last week's at the same point in time (default) or last week's final numbers.
  const cmp: "point" | "final" = sp.cmp === "final" ? "final" : "point";
  const now = new Date();
  // Whole Pacific days. Preset: the last `days` days including today. Custom: from/to (YYYY-MM-DD, both included, not after today).
  // The previous period is the same number of days just before.
  const startOfLaDay = (ymd: string) => { const [y, m, d] = ymd.split("-").map(Number) as [number, number, number]; return laWallTimeToUtc(y, m - 1, d, 0, 0); };
  const shiftDays = (ymd: string, n: number) => new Date(Date.UTC(...(ymd.split("-").map(Number) as [number, number, number]).map((v, i) => (i === 1 ? v - 1 : v)) as [number, number, number]) + n * DAY).toISOString().slice(0, 10);
  const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
  const today = laDay(now);
  const ymdOk = (v?: string) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
  const customTo = ymdOk(sp.to) && sp.to! <= today ? sp.to! : today;
  const custom = ymdOk(sp.from) && sp.from! <= customTo && daysBetween(sp.from!, customTo) < 400 ? { from: sp.from!, to: customTo } : null;
  // This month to date (Tyler, 2026-12-18): the 1st of this Pacific month through today, a preset like "30 days" (it moves with the date).
  const monthToDate = !custom && sp.range === "month";
  const days = custom ? daysBetween(custom.from, custom.to) + 1 : monthToDate ? daysBetween(`${today.slice(0, 8)}01`, today) + 1 : RANGES.includes(Number(sp.days) as (typeof RANGES)[number]) ? Number(sp.days) : 30;
  const fromYmd = custom ? custom.from : shiftDays(today, -(days - 1));
  const toYmd = custom ? custom.to : today;
  const from = startOfLaDay(fromYmd);
  const to = toYmd === today ? now : startOfLaDay(shiftDays(toYmd, 1));
  const prevFrom = startOfLaDay(shiftDays(fromYmd, -days));
  const prevToYmd = shiftDays(fromYmd, -1);
  const periodLabel = custom ? `${shortDay(fromYmd)} – ${shortDay(toYmd)}`
    : monthToDate ? `this month to date (${shortDay(fromYmd)} – ${shortDay(toYmd)})`
    : days === 1 ? `today (${shortDay(toYmd)})`
    : days === 2 ? `today and yesterday (${shortDay(fromYmd)} – ${shortDay(toYmd)})`
    : `the last ${days} days (${shortDay(fromYmd)} – ${shortDay(toYmd)})`;
  const vsLabel = "vs before";
  // The call numbers for everyone or one host (Tyler, 2026-11-16); the rest of the page is everyone's either way. The hosts are the
  // closers the Sales Calls name, each with the GHL user who hosts their bookings (roster-core.ts), so a new closer appears on their own.
  let roster: Closer[] = [];
  let rosterFailed = false;
  try { roster = await loadRoster(); } catch (err) {
    rosterFailed = true;
    console.error(`[dashboard] roster failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  const hosts = roster.flatMap((c) => (c.ghlUserId ? [{ key: c.key, name: c.name, ghlUserId: c.ghlUserId }] : []));
  const hostPick = hosts.find((h) => h.key === sp.host) ?? null;
  const link = (o: { days?: number; month?: boolean; cmp?: string; keepCustom?: boolean; host?: string | null }) => {
    const c = (o.cmp ?? cmp) === "final" ? "&cmp=final" : "";
    const hk = o.host === undefined ? hostPick?.key ?? null : o.host;
    const h = hk ? `&host=${hk}` : "";
    const keep = o.days === undefined && !o.month;
    if (custom && o.keepCustom !== false && keep) return `/?from=${custom.from}&to=${custom.to}${c}${h}`;
    if (o.month || (monthToDate && keep)) return `/?range=month${c}${h}`;
    return `/?days=${o.days ?? days}${c}${h}`;
  };
  const callsBy = hostPick ? `${hostPick.name}'s calls` : "everyone's calls";
  // Weeks run Monday to Sunday, Pacific.
  const isoDow = ((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
  const thisMonYmd = shiftDays(today, -(isoDow - 1));
  const weeks = { lastMon: startOfLaDay(shiftDays(thisMonYmd, -7)), thisMon: startOfLaDay(thisMonYmd), nextMon: startOfLaDay(shiftDays(thisMonYmd, 7)) };
  const weekRange = (monYmd: string) => `${shortDay(monYmd)} – ${shortDay(shiftDays(monYmd, 6))}`;

  let data;
  try {
    data = await withDeadline(
      loadDashboard(from, to, prevFrom, custom ? to : new Date(now.getTime() + 14 * DAY), weeks, (label, ms) => {
        if (ms > 2000) console.warn(`[dashboard] slow query ${label}: ${ms}ms`);
      }, hostPick?.ghlUserId ?? null),
      PAGE_DEADLINE_MS,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[dashboard] page data failed: ${message}`);
    const timedOut = message.startsWith("no answer within");
    return (
      <main>
        <div className="notice err">
          <b>The dashboard couldn&apos;t load its numbers.</b> {timedOut ? "The database didn't answer in time. Refresh in a minute; if it keeps happening, " : "A query failed; "}
          the cause is in the Vercel logs under &quot;[dashboard]&quot;.
        </div>
      </main>
    );
  }
  // Open differences with Jay's sheet (sheet-check.ts), for the header's badge. A failure here never takes the page down.
  const sheetOpen = await serial(() => openCounts(db())).catch(() => null);
  // The nightly accuracy check (recount.ts), for the header's badge and, when it is a day late, a warning. Never fatal.
  const accuracy = await serial(() => accuracyRuns(db())).then((r) => r[0] ?? null, () => null);
  const checked = accuracy ? summary(accuracy.checks) : null;
  // Webinar attendees since Dec 1 who could not be matched to a registrant, so get no attended tag (webinar-tags.ts). Never fatal.
  const webinarUnmatched = await serial(() => webinarMatches(db())).then((w) => w.matches.filter((m) => !m.contact_id), () => null);
  const { totals, funnel, sessions, sync, lastOk, paymentsAt, pTotals, pFunnel, pSessions, earlier, weekSessions, thisWeekPeople, lastWeekPeople, lastWeekAsOf, targets: t, ads, days: dayRows, buyers, ltv, pLtv, funnelPeople } = data;
  const pc = countPartials(funnelPeople.people, from, to, funnelPeople.adDays, laDay);
  const ppc = countPartials(funnelPeople.people, prevFrom, from, funnelPeople.adDays, laDay);

  const metaOn = !!env.meta();
  const metaExclude = env.meta()?.campaignExclude ?? null;
  const metaFilter = env.meta()?.campaignFilter ?? null;
  const location = env.ghl()?.locationId ?? null;
  const minN = t.minSample ?? 10;
  // Ad spend: Meta when connected, else the team's tracker (FB Stats).
  const adOn = metaOn || totals.ad_source !== null || pTotals.ad_source !== null;
  const yesterday = shiftDays(today, -1);
  // The tracker's spend feed can stop (it did on 2026-11-03): say so instead of showing a low or $0 spend as if it were real.
  const adStale = !metaOn && totals.ad_last_any && totals.ad_last_any < (toYmd < yesterday ? toYmd : yesterday) ? totals.ad_last_any : null;
  const adNone = adOn && totals.ad_source === null;
  const adWarn = adStale ? `No ad data after ${shortDay(adStale)}${adNone ? "" : ": this period is incomplete"}` : undefined;
  /** A cost per registrant is only shown when spend exists for (nearly) every day its registrants signed up. */
  const spendComplete = (rows: number, covered: number) => rows > 0 && covered / rows >= 0.95;
  const clicksLabel = totals.landing_page_views ? "landing page views" : "link clicks";

  // Webinar numbers are per session: sessions held in the selected window.
  const held = sessions.filter((s) => s.session_at <= now && s.session_at < to);
  const cur = figures(totals, funnel, held, ltv, pc, funnelPeople.people);
  const prev = figures(pTotals, pFunnel, pSessions, pLtv, ppc, funnelPeople.people);
  // The webinar cards only: when the period before held no webinar, the last earlier ones stand in (webinar-compare.ts).
  const prevWeb = earlier ? figures(pTotals, pFunnel, earlier, pLtv, ppc, funnelPeople.people) : prev;
  const webLabel = earlier ? earlierLabel(earlier.map((s) => s.session_at)) : vsLabel;
  const upcoming = custom ? [] : sessions.filter((s) => s.session_at > now).reverse();
  const inWeek = (start: Date, end: Date) => weekSessions.filter((x) => x.session_at >= start && x.session_at < end).slice().sort((a, b) => +a.session_at - +b.session_at);
  const thisWeek = inWeek(weeks.thisMon, weeks.nextMon), lastWeek = inWeek(weeks.lastMon, weeks.thisMon);
  const weekday = (d: Date) => fmt({ weekday: "short" }).format(d);
  const sameDayLastWeek = (x: SessionRow) => lastWeek.find((y) => weekday(y.session_at) === weekday(x.session_at)) ?? null;
  const weekRows = [
    { label: "This week", range: weekRange(thisMonYmd), sessions: thisWeek, people: thisWeekPeople, compare: true },
    { label: "Last week", range: weekRange(shiftDays(thisMonYmd, -7)), sessions: lastWeek, people: lastWeekPeople, compare: false },
  ];
  const withAtt = held.filter((s) => s.attendees !== null);
  const withZoom = held.filter((s) => s.attendance_source === "zoom");
  const fromTracker = withAtt.filter((s) => s.attendance_source === "tracker").length;
  const onbUnknown = funnel.onb_unknown;

  // targets → ok / miss / thin
  const f = {
    costPerContact: judge(cur.costPerContact, t.costPerRegistrantMax, pc.registrantsOnAdDays, minN, true),
    optIn: judge(cur.optIn === null ? null : cur.optIn * 100, t.registrationRate, pc.adRegistrantsOnAdDays, minN),
    attendance: judge(cur.attendance === null ? null : cur.attendance * 100, t.attendanceRate, cur.attRegs, minN),
    stayed: judge(cur.stayed === null ? null : cur.stayed * 100, t.stayedRate, cur.zoomAttendees, minN),
    attBuyer: judge(cur.attBuyer === null ? null : cur.attBuyer * 100, t.webinarConversion, cur.zoomAttendees, minN),
    show: judge(cur.showRate === null ? null : cur.showRate * 100, t.show, cur.onbKnown, minN),
    close: judge(cur.callToHt === null ? null : cur.callToHt * 100, t.close, cur.onbAttended, minN),
    pif: judge(cur.pif === null ? null : cur.pif * 100, t.pifRate, funnel.ht_purchases, minN),
    cac: judge(cur.cac, t.costPerCloseMax, ltv.new_buyers, 1, true),
    roas: judge(cur.roas, t.roasMin, funnel.ht_purchases, 1),
    ltvCac: judge(cur.ltvCac, t.ltvCacMin, ltv.new_buyers, 1),
  };
  const tgt = (v: number | undefined, unit: "%" | "$" | "x", max = false) =>
    v === undefined ? undefined : `${max ? "max " : "target "}${unit === "$" ? `$${v.toLocaleString("en-US")}` : unit === "x" ? `${v}×` : `${v}%`}`;

  // What makes these numbers less exact, said once, at the top (PMU's warnings panel).
  const stale = !lastOk || now.getTime() - lastOk.getTime() > STALE_AFTER_MS;
  const failedSources = Object.entries(sync?.detail ?? {}).filter(([, v]) => !v.ok).map(([k]) => k);
  const warnings: string[] = [];
  if (stale) warnings.push("The data is more than 3 hours old (it normally updates every hour). Press Sync now; if that fails, see Sync status at the bottom.");
  if (!accuracy) warnings.push("The nightly accuracy check has no result yet, so these numbers haven't been counted a second way.");
  if (accuracy && +now - +accuracy.at > 30 * 3_600_000) warnings.push(`The nightly accuracy check last ran ${dateTime(accuracy.at)}, so these numbers haven't been checked against their sources since.`);
  if (checked?.off || checked?.cant) warnings.push(`The accuracy check of ${dateTime(accuracy!.at)} found ${checked.text}: ${accuracy!.checks.filter((c) => c.status !== "match").map((c) => c.label).join("; ")}. The records are on the Accuracy check page.`);
  if (failedSources.length) warnings.push(`The last sync failed for: ${failedSources.join(", ")}. Details under Sync status at the bottom.`);
  if (!metaOn) warnings.push(`Meta isn't connected: ad spend, clicks, CPC and outbound CTR come from the team's tracker (FB Stats), and Results by ad has no spend per ad yet.`);
  if (adStale) warnings.push(`The tracker has no ad spend after ${shortDay(adStale)}, so spend for later days is missing and costs after that date aren't shown.`);
  if (fromTracker) warnings.push(`${fromTracker} of ${withAtt.length} webinars in this period take attendance from the team's tracker (typed in), not Zoom. Stayed to pitch and attendee → buyer count Zoom webinars only (from Nov 12).`);
  if (webinarUnmatched?.length) warnings.push(`${num(webinarUnmatched.length)} webinar attendee${webinarUnmatched.length === 1 ? "" : "s"} since Dec 1 couldn't be matched to a GHL contact (Zoom gives a display name, no email). They still count as attendees, but not toward attendee → buyer, and they don't get the "attended" tag: ${webinarUnmatched.slice(0, 12).map((m) => `${m.name ?? "(no name)"} (${m.why ?? "no match"})`).join(", ")}${webinarUnmatched.length > 12 ? ", …" : ""}. Matched only on an email or an exact full name that belongs to exactly one contact.`);
  if (onbUnknown) warnings.push(`${onbUnknown === 1 ? "1 person with a welcome call has" : `${num(onbUnknown)} people with a welcome call have`} no result yet: not held yet, or no Zoom meeting matched to the booking and no Fathom review on its Sales Call. The show rate leaves ${onbUnknown === 1 ? "it" : "them"} out.`);
  if (funnelPeople.bookingsIncomplete) warnings.push(`Partials are too high for now: ${funnelPeople.bookingsIncomplete} (the hourly sync finishes this within a few hours), so some people who booked still count as partials.`);
  warnings.push("Churn needs Kajabi, which isn't connected. LTV is the cash a high-ticket buyer has paid so far (Whop, Shop Pay and Stripe); it will rise as payment plans and financing pay out.");
  if (!Object.keys(t).some((k) => !["minSample", "show", "close", "costPerCloseMax", "roasMin"].includes(k)))
    warnings.push("No webinar targets are set yet. Add them in GHL → Settings → Custom Values (\"KPI Max Cost Per Registrant\", \"KPI Attendance Rate\", …, listed under How each number is calculated); show rate, close rate, cost per high-ticket buyer and ROAS use PMU's defaults until then.");

  // Partials per ad (by the ad of the person's first registration) and per webinar (the one their first registration picked)
  const adPartials = partialsByAd(funnelPeople.people, from, to);
  const known = new Set(ads.map((r) => adKey(r.campaign, r.adset, r.ad)));
  const blankAd = (k: string): AdRow => { const [campaign, adset, ad] = k.split("|").map((x) => x || null) as [string | null, string | null, string | null];
    return { campaign, adset, ad, registrants: 0, attended: 0, stayed: 0, buyers: 0, ht_buyers: 0, ht_cash: 0, spend: null, impressions: null, link_clicks: null, status: null, thumbnail: null, frequency_7d: null }; };
  const adRows = [...ads, ...[...adPartials.keys()].filter((k) => !known.has(k)).map(blankAd)]
    .filter((r) => r.registrants > 0 || (r.spend ?? 0) > 0 || adPartials.has(adKey(r.campaign, r.adset, r.ad)));
  const sessionPartials = partialsBySession(funnelPeople.people);
  const contactUrl = (id: string | null) => (id && location ? `https://app.tiffanyrosecoaching.com/v2/location/${location}/contacts/detail/${id}` : null);

  return (
    <>
      <div className="bar">
        <div className="bar-inner">
          <div className="bar-top">
            <div className="brand">
              <img src="/logo.png" alt="Tiffany Rose Coaching" />
              <div><span className="eyebrow">Tiffany Rose Coaching</span><h1>Webinar dashboard</h1></div>
            </div>
            <div className="meta">
              <span>{lastOk ? `Updated ${dateTime(lastOk)}` : "Not synced yet"}</span>
              {paymentsAt && (!lastOk || paymentsAt > lastOk) ? <span title="Whop and GHL's Payment records are read every 5 minutes">Payments {dateTime(paymentsAt)}</span> : null}
              <a href="/accuracy" title="The main numbers, counted a second way against GHL, Whop, Stripe, Meta and Zoom's joins every night">
                Accuracy check{checked ? <> <span className={`pill${checked.off || checked.cant ? " warn" : ""}`}>{checked.text}</span></> : null}
              </a>
              <a href="/sheet-check" title="Days where Jay's KPI sheet and this dashboard disagree">
                Sheet check{sheetOpen && sheetOpen.differs > 0
                  ? <> <span className="pill warn">{sheetOpen.differs} difference{sheetOpen.differs === 1 ? "" : "s"}</span></>
                  : sheetOpen ? <> <span className="pill">matches</span></> : null}
              </a>
              <form method="post" action="/api/sync"><button className="primary" type="submit">Sync now</button></form>
              <form method="post" action="/api/logout"><button type="submit">Log out</button></form>
            </div>
          </div>
          <Tabs active="webinar" />
          <div className="bar-filters">
            <nav className="seg" aria-label="Date range">
              {RANGES.map((r) => <a key={r} href={link({ days: r })} className={!custom && !monthToDate && r === days ? "active" : ""}>{rangeName(r)}</a>)}
              <a href={link({ month: true })} className={monthToDate ? "active" : ""}>This month</a>
            </nav>
            <form method="get" action="/" className={`range-form${custom ? " active" : ""}`} aria-label="Custom dates">
              <input type="date" name="from" defaultValue={fromYmd} max={today} required aria-label="From" />
              <span className="muted small">to</span>
              <input type="date" name="to" defaultValue={toYmd} max={today} required aria-label="To" />
              {cmp === "final" && <input type="hidden" name="cmp" value="final" />}
              {hostPick && <input type="hidden" name="host" value={hostPick.key} />}
              <button type="submit">Apply</button>
            </form>
          </div>
          <p className="summary">
            Showing <b>{periodLabel}</b> · compared with <b>{days === 1 ? shortDay(prevToYmd) : `${shortDay(shiftDays(fromYmd, -days))} – ${shortDay(prevToYmd)}`}</b>{earlier && <> (no webinar held then; webinar cards: <b>{webLabel}</b>)</>} · calls: <b>{callsBy}</b> · times Pacific
          </p>
        </div>
      </div>

      <main>
        {sp.synced === "error" && <div className="notice err">The sync you just ran failed for at least one source. See Sync status at the bottom.</div>}

        <div className="glance">
          <Card big title="Cost per reg" value={adNone || cur.costPerContact === null ? "—" : usd(cur.costPerContact, 2)}
            target={tgt(t.costPerRegistrantMax, "$", true)} flag={f.costPerContact} warn={adWarn}
            sub={`${usd(totals.ad_spend)} ad spend ÷ ${num(pc.registrantsOnAdDays)} webinar registrants`}
            info={<><p>Ad spend ÷ webinar registrants (people who gave their name plus an email or phone), on days that have ad data.</p><p>Not ÷ partials: that would go up exactly when more people book.</p></>}
            delta={<Delta cur={cur.costPerContact} prev={prev.costPerContact} kind="count" better="down" label={vsLabel} money />} />
          <Card big title="Webinar attendance" value={pctOf(cur.attendance)} target={tgt(t.attendanceRate, "%")} flag={f.attendance}
            sub={`${num(cur.attendees)} of ${num(cur.attRegs)} registered`}
            info={<p>People who showed up ÷ people registered for that webinar, for webinars held in this period. From Zoom (Tiffany&apos;s room) when it has the webinar, otherwise the show-ups the team types into the tracker.</p>}
            delta={<Delta cur={cur.attendance} prev={prevWeb.attendance} kind="rate" label={webLabel} />} />
          <Card big title={hostPick ? `${hostPick.name}'s welcome call show rate` : "Welcome call show rate"} value={pctOf(cur.showRate)} target={tgt(t.show, "%")} flag={f.show}
            sub={`${num(cur.onbShowed)} of ${num(cur.onbKnown)} people with a result`}
            warn={onbUnknown ? `${num(onbUnknown)} without a result` : undefined}
            info={<><p>Leap Welcome calls (and their reschedules) in this period: people who showed ÷ people with a result. Nobody has to file anything.</p><p>A call&apos;s result: a showed / no-show someone set in GHL; otherwise its Sales Call (the engine&apos;s Fathom review: a disposition = showed); otherwise its Zoom meeting (the prospect stayed 5 minutes = showed; only the team and note-taker bots = no-show). Calls with none of these are left out.</p></>}
            delta={<Delta cur={cur.showRate} prev={prev.showRate} kind="rate" label={vsLabel} />} />
          <Card big title={hostPick ? `${hostPick.name}'s high ticket purchase rate` : "High ticket purchase rate"} value={pctOf(cur.callToHt)} target={tgt(t.close, "%")} flag={f.close} drill={DRILL.rate}
            sub={`${num(funnel.ht_after_onb_attended)} high-ticket buyers of ${num(funnel.onb_attended)} who showed`}
            info={<><p>People who bought Ignite or Mastermind (on Whop, or through Shop Pay) after showing to a welcome call, ÷ people who showed to one, in this period.</p>{SHOP_PAY_NOTE}</>}
            delta={<Delta cur={cur.callToHt} prev={prev.callToHt} kind="rate" label={vsLabel} />} />
          <Card big title="High-ticket cash" value={usd(funnel.ht_cash)} drill={DRILL.cash}
            sub={<>{`${num(funnel.ht_buyers)} high-ticket buyers`}<CashNames rows={funnel.rows} contactUrl={contactUrl} /></>}
            info={<><p>Cash for Ignite and Mastermind, net of refunds, by payment date: Whop, plus Shop Pay.</p>{SHOP_PAY_NOTE}</>}
            delta={<Delta cur={cur.htCash} prev={prev.htCash} kind="count" label={vsLabel} money />} />
          <Card big title="ROAS" value={adNone ? "—" : times(cur.roas)} target={tgt(t.roasMin, "x")} flag={f.roas} warn={adWarn}
            sub={adNone ? "no ad spend for these dates" : <>{`${usd(funnel.ht_cash)} high-ticket cash ÷ ${usd(totals.ad_spend)} ad spend`}<br />
              <b>{`With $97 sales: ${times(cur.roasTotal)}`}</b>{` (+${usd(cur.lmCash)}, ${num(cur.lmBuys)} sales from the tracker)`}</>}
            info={<><p><b>ROAS</b>: high-ticket cash (Whop, Shop Pay and Stripe, by payment date, net of refunds) ÷ Meta ad spend, for the dates picked above.</p><p><b>With $97 sales</b>: the same, plus the $97 sales the team logs in the tracker for webinars held in these dates. They are kept out of the headline number because they are typed by hand.</p><p>The target is GHL&apos;s &quot;KPI Min ROAS&quot; custom value.</p></>}
            delta={<Delta cur={cur.roas} prev={prev.roas} kind="count" label={vsLabel} />} />
        </div>

        {warnings.length > 0 && (
          <details className="warn-panel">
            <summary>{warnings.length} thing{warnings.length === 1 ? "" : "s"} that make these numbers less exact</summary>
            <ul>{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
          </details>
        )}

        <Section title="Ads" intro={<>Facebook ads for the webinar, {periodLabel}. {metaOn ? "From Meta." : "From the team's tracker (FB Stats, the Standout campaigns) until Meta is connected."}</>}>
          <div className="grid g4">
            <Card title="Ad spend" value={adNone ? "—" : usd(totals.ad_spend)} warn={adWarn} needs={adOn ? undefined : "Meta or the tracker"}
              sub={metaOn ? "Meta, webinar campaigns" : "tracker sheet, FB Stats"}
              info={metaOn ? <p>Meta spend for these dates.{metaExclude ? <> Campaigns whose name matches <code>{metaExclude}</code> (the 3-day event) are left out, as in Jay&apos;s KPI sheet.</> : null}{metaFilter ? <> Only campaigns whose name matches <code>{metaFilter}</code> count.</> : null}</p> : undefined}
              delta={adNone || adStale ? undefined : <Delta cur={cur.adSpend} prev={prev.adSpend} kind="count" better="neither" label={vsLabel} money />} />
            <Card title="CPC" value={usd(cur.cpc, 2)} sub={`${num(totals.link_clicks)} link clicks`}
              info={<p>Ad spend ÷ link clicks (Meta&apos;s cost per link click).</p>}
              delta={<Delta cur={cur.cpc} prev={prev.cpc} kind="count" better="down" label={vsLabel} money />} />
            <Card title="Outbound CTR" value={pctOf(cur.outCtr, 2)} sub={`${num(totals.outbound_clicks)} outbound clicks · ${num(totals.impressions)} views`}
              info={<p>Clicks that left Facebook for the landing page ÷ times the ads were shown.</p>}
              delta={<Delta cur={cur.outCtr} prev={prev.outCtr} kind="rate" label={vsLabel} />} />
            <Card title="Webinar registrants" value={num(pc.registrants)} sub={`${num(pc.partials)} partials · ${num(pc.booked)} booked a call`}
              info={<><p>People who registered for a webinar in these dates (name plus email or phone), each counted once however many registrations or GHL contacts they have (same name and email, or same name and phone, is one person).</p><p>Webinar registrants = partials + booked a call.</p></>}
              delta={<Delta cur={cur.registrants} prev={prev.registrants} kind="count" label={vsLabel} />} />
            <Card title="Partials" value={num(pc.partials)} sub={`${pctOf(cur.partialRate)} of ${num(pc.registrants)} webinar registrants did not book a call`}
              info={<><p>Webinar registrants who have never booked a call on any of TRC&apos;s calendars. A booking that was later cancelled or missed still counts as booked.</p><p>Test entries and the team are never partials.</p></>}
              delta={<Delta cur={cur.partials} prev={prev.partials} kind="count" better="down" label={vsLabel} />} />
            <Card title="Booked a call" value={num(pc.booked)} sub={`${pctOf(cur.bookedRate)} of ${num(pc.registrants)} webinar registrants`}
              info={<p>Webinar registrants who have booked a call on any of TRC&apos;s calendars, whenever they booked it. Cancelled or missed bookings count.</p>}
              delta={<Delta cur={cur.booked} prev={prev.booked} kind="count" label={vsLabel} />} />
            <Card n={2} title="Opt-in rate" value={pctOf(cur.optIn)} target={tgt(t.registrationRate, "%")} flag={f.optIn}
              sub={`${num(pc.adRegistrantsOnAdDays)} registrants from ads ÷ ${num(totals.landing_page_views || totals.link_clicks)} ${clicksLabel}`}
              info={<><p>Webinar registrants who came from a Facebook or Instagram ad ÷ {clicksLabel}, counting only days that have ad data. Registrants who came another way (organic, email, a shared link) are left out, since they never show up in Meta&apos;s {clicksLabel}. Landing page views come with Meta; until then link clicks are used, as the tracker does.</p><p>GHL&apos;s funnel stats run a little lower: they divide opt-ins by every view of the registration page, ads or not, repeat views included, and GHL doesn&apos;t make those stats available to read.</p></>}
              delta={<Delta cur={cur.optIn} prev={prev.optIn} kind="rate" label={vsLabel} />} />
            <Card n={1} title="Cost per reg" value={adNone || cur.costPerContact === null ? "—" : usd(cur.costPerContact, 2)} target={tgt(t.costPerRegistrantMax, "$", true)} flag={f.costPerContact}
              sub={`ad spend ÷ ${num(pc.registrantsOnAdDays)} registrants on days with ad data`} warn={adWarn}
              delta={<Delta cur={cur.costPerContact} prev={prev.costPerContact} kind="count" better="down" label={vsLabel} money />} />
          </div>

          {weekRows.map((w) => {
            const spend = w.sessions.reduce((a, x) => a + (Number(x.ad_spend) || 0), 0);
            const lastSpend = lastWeek.reduce((a, x) => a + (Number(x.ad_spend) || 0), 0);
            const weekComplete = spendComplete(sum(w.sessions, "reg_rows"), sum(w.sessions, "covered_rows"));
            const lastWeekComplete = spendComplete(sum(lastWeek, "reg_rows"), sum(lastWeek, "covered_rows"));
            const incomplete = <span className="pill warn">Cost per registrant: ad spend missing for some sign-up days</span>;
            return (
              <div key={w.label} className="week">
                <div className="row spread week-head">
                  <h3>{w.label} <span className="muted small">· {w.range}</span></h3>
                  {w.compare && (
                    <nav className="seg small-seg" aria-label="Compare this week with">
                      <span className="muted small">Compare with</span>
                      <a href={link({ cmp: "point" })} className={cmp === "point" ? "active" : ""}>Same point last week</a>
                      <a href={link({ cmp: "final" })} className={cmp === "final" ? "active" : ""}>Last week&apos;s final</a>
                    </nav>
                  )}
                </div>
                <div className={`grid ${w.sessions.length + 1 >= 4 ? "g4" : "g3"}`}>
                  {w.sessions.length === 0 && <div className="card metric"><div className="metric-title">No webinars this week</div></div>}
                  {w.sessions.map((x) => {
                    const ago = sameDayLastWeek(x);
                    const state = laDay(x.session_at) === today ? "today" : x.session_at > now ? "upcoming" : "held";
                    return (
                      <div key={x.session_at.toISOString()} className="card metric">
                        <div className="metric-head">
                          <span className="metric-title">{sessionDay(x.session_at)}</span>
                          <span className={`state ${state}`}>{state}</span>
                        </div>
                        <div className="metric-value">{num(x.registrants)}<span className="unit"> registered{state !== "held" ? " so far" : ""}</span></div>
                        {w.compare && ago && (() => {
                          const ref = cmp === "final" ? ago.registrants : (lastWeekAsOf.bySession.find((y) => +y.session_at === +ago.session_at)?.registrants ?? 0);
                          return <Delta cur={x.registrants} prev={ref} kind="count"
                            label={cmp === "final" ? `vs final for ${shortDate(ago.session_at)}` : `vs ${shortDate(ago.session_at)} at this point last week`} />;
                        })()}
                        <div className="metric-sub">
                          {!spendComplete(x.reg_rows, x.covered_rows) ? incomplete
                            : <span><b className="strong">{usd(div(x.ad_spend, x.registrants), 2)}</b> per registrant · {usd(x.ad_spend)} spend</span>}
                          {x.attendees !== null && <span>{num(x.attendees)} attended ({pct(x.attendees, x.registrants)}){x.stayed_to_pitch !== null ? ` · ${pct(x.stayed_to_pitch, x.attendees)} stayed to pitch` : ""}{x.attendees_matched !== null ? ` · ${num(x.attendees_matched)} matched to GHL` : ""} · {x.attendance_source === "zoom" ? "Zoom" : "tracker"}</span>}
                          {w.compare && ago && spendComplete(x.reg_rows, x.covered_rows) && spendComplete(ago.reg_rows, ago.covered_rows) &&
                            <Delta cur={div(x.ad_spend, x.registrants)} prev={div(ago.ad_spend, ago.registrants)} kind="count" better="down" label="cost per registrant" money />}
                        </div>
                      </div>
                    );
                  })}
                  <div className="card metric total">
                    <div className="metric-head"><span className="metric-title">{w.label} total</span>
                      <Info label={`${w.label} total`}><p>Unique people registered for any of this week&apos;s webinars: someone in both counts once, so this can be less than the cards added up.</p></Info></div>
                    <div className="metric-value">{num(w.people)}<span className="unit"> registered</span></div>
                    {w.compare && (() => {
                      const ref = cmp === "final" ? lastWeekPeople : lastWeekAsOf.total;
                      return <Delta cur={w.people} prev={ref} kind="count" label={cmp === "final" ? "vs last week (final)" : "vs last week at this point"} />;
                    })()}
                    <div className="metric-sub">
                      {!weekComplete ? incomplete : <span><b className="strong">{usd(div(spend, w.people), 2)}</b> per registrant · {usd(spend)} spend</span>}
                      {w.compare && weekComplete && lastWeekComplete &&
                        <Delta cur={div(spend, w.people)} prev={div(lastSpend, lastWeekPeople)} kind="count" better="down" label="cost per registrant" money />}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </Section>

        <Section title="Webinar" intro={<>The {held.length} webinar{held.length === 1 ? "" : "s"} held in {periodLabel}. Buyers belong to the last webinar they registered for before paying.</>}>
          <div className="grid g4">
            <Card n={3} title="Attendance rate" value={pctOf(cur.attendance)} target={tgt(t.attendanceRate, "%")} flag={f.attendance}
              sub={`${num(cur.attendees)} of ${num(cur.attRegs)} registered${withZoom.length ? ` · ${num(cur.zoomMatched)} of ${num(cur.zoomAttendees)} on Zoom matched to a GHL contact` : ""}${fromTracker ? ` · ${fromTracker} from the tracker` : ""}`}
              info={<><p>Attendees ÷ registrants of the same webinars. Every person in the Zoom room counts (the team and note-takers don&apos;t), whether or not they could be matched to a GHL contact.</p><p>Matched = their email, or their exact Zoom name, belongs to exactly one registrant or GHL contact. Only matched attendees can count toward attendee → buyer, attended per ad, and the attended tags. Every registrant is a GHL contact: registrations are GHL form submissions.</p></>}
              needs={withAtt.length ? undefined : "Zoom or the tracker"}
              delta={<Delta cur={cur.attendance} prev={prevWeb.attendance} kind="rate" label={webLabel} />} />
            <Card n={4} title="Stayed to pitch" value={pctOf(cur.stayed)} target={tgt(t.stayedRate, "%")} flag={f.stayed}
              sub={`still on ${PITCH_MINUTE} min in · ${withZoom.length} Zoom webinar${withZoom.length === 1 ? "" : "s"}`}
              needs={withZoom.length ? undefined : "a Zoom webinar in these dates (from Nov 12)"}
              info={<p>Attendees still in Tiffany&apos;s Zoom room {PITCH_MINUTE} minutes after the webinar's advertised start (not when the room opened) ÷ attendees. Zoom only: the tracker has counts, not who stayed.</p>}
              delta={<Delta cur={cur.stayed} prev={prevWeb.stayed} kind="rate" label={webLabel} />} />
            <Card n={5} title="Buyers from webinar" value={num(cur.buyers)} sub={`of ${num(cur.registered)} registered · Whop + Shop Pay + Stripe`}
              info={<p>People who bought a high-ticket offer (Ignite or Mastermind, on Whop or through Shop Pay) after registering for one of these webinars, each counted once. The $97 sales are counted on their own.</p>}
              delta={<Delta cur={cur.buyers} prev={prevWeb.buyers} kind="count" label={webLabel} />} />
            <Card n={6} title="$ from webinar" value={usd(cur.cash)} sub="high-ticket cash from those buyers (Whop + Shop Pay + Stripe), net of refunds"
              delta={<Delta cur={cur.cash} prev={prevWeb.cash} kind="count" label={webLabel} money />} />
            <Card n={7} title="Attendee → buyer" value={pctOf(cur.attBuyer)} target={tgt(t.webinarConversion, "%")} flag={f.attBuyer}
              sub={`attended in Zoom, then bought · ${num(cur.zoomMatched)} of ${num(cur.zoomAttendees)} attendees matched`} needs={withZoom.length ? undefined : "a Zoom webinar in these dates (from Nov 12)"}
              info={<p>Attendees matched to a GHL contact (by email or exact name) who bought (Whop or Shop Pay) ÷ all Zoom attendees. An attendee who couldn&apos;t be matched can&apos;t be seen buying, so this is a floor. Zoom only: the tracker&apos;s show-ups have no names.</p>}
              delta={<Delta cur={cur.attBuyer} prev={prevWeb.attBuyer} kind="rate" label={webLabel} />} />
            <Card title="$97 sales on the webinar" value={usd(cur.lmCash)} sub={`${num(cur.lmBuys)} sales · ${pctOf(rate(cur.lmBuys, cur.attendees))} of attendees · tracker`}
              info={<p>The $97 offer sold on the webinar, as the team records it in the tracker (it&apos;s processed in an account this dashboard can&apos;t reach). Not part of $ from webinar.</p>}
              delta={<Delta cur={cur.lmCash} prev={prevWeb.lmCash} kind="count" label={webLabel} money />} />
          </div>
          {upcoming.length > 0 && (
            <p className="small muted">Next: {upcoming.map((s) => `${sessionLabel(s.session_at)} (${num(s.registrants)} registered)`).join(" · ")}</p>
          )}
        </Section>

        <Section title="Welcome calls and high ticket"
          aside={(
            <nav className="seg small-seg" aria-label="Whose calls">
              <span className="muted small">Calls</span>
              <a href={link({ host: null })} className={!hostPick ? "active" : ""}>All</a>
              {hosts.map((h) => <a key={h.key} href={link({ host: h.key })} className={hostPick?.key === h.key ? "active" : ""}>{h.name}</a>)}
              {rosterFailed && <span className="muted small">(closers couldn&apos;t load: see the Vercel logs under &quot;[dashboard]&quot;)</span>}
            </nav>
          )}
          intro={<>Leap Welcome calls (and reschedules) by the day of the call, {hostPick ? <><b>{hostPick.name}&apos;s calls only</b> (the calls GHL assigned to {hostPick.name})</> : <>everyone&apos;s (including bookings from before the calendar assigned a host, through Oct 29)</>}; high-ticket sales (Ignite, Mastermind) from Whop, Shop Pay and Stripe by payment date, every buyer{hostPick ? `, with "from calls" meaning ${hostPick.name}'s calls` : ""}.</>}>
          <div className="grid g4">
            <Card n={8} title="Welcome calls attended" value={num(funnel.onb_attended)} drill={DRILL.attended} sub={`of ${num(funnel.onb_booked)} booked`}
              warn={onbUnknown ? `${num(onbUnknown)} without a result` : undefined}
              delta={<Delta cur={cur.onbAttended} prev={prev.onbAttended} kind="count" label={vsLabel} />} />
            <Card n={9} title="Welcome call show rate" value={pctOf(cur.showRate)} target={tgt(t.show, "%")} flag={f.show}
              sub={`of ${num(cur.onbKnown)} people with a result`}
              delta={<Delta cur={cur.showRate} prev={prev.showRate} kind="rate" label={vsLabel} />} />
            <Card n={10} title="High-ticket buyers from calls" value={num(funnel.ht_after_onb_attended)} drill={DRILL.fromCalls} sub={`of ${num(funnel.ht_buyers)} high-ticket buyers`}
              info={<><p>Ignite or Mastermind buyers in this period (Whop or Shop Pay) who showed to a welcome call before paying, matched by GHL contact or email (a Shop Pay sale is dated at its call, so that call counts).</p>{SHOP_PAY_NOTE}</>}
              delta={<Delta cur={cur.htFromCalls} prev={prev.htFromCalls} kind="count" label={vsLabel} />} />
            <Card n={11} title="High ticket purchase rate" value={pctOf(cur.callToHt)} target={tgt(t.close, "%")} flag={f.close} drill={DRILL.rate}
              sub="of people who showed to a call"
              delta={<Delta cur={cur.callToHt} prev={prev.callToHt} kind="rate" label={vsLabel} />} />
            <Card n={12} title="High-ticket cash collected" value={usd(funnel.ht_cash)} drill={DRILL.cash} sub={<>{`${num(funnel.ht_buyers)} high-ticket buyers · Whop + Shop Pay + Stripe`}<CashNames rows={funnel.rows} contactUrl={contactUrl} /></>}
              delta={<Delta cur={cur.htCash} prev={prev.htCash} kind="count" label={vsLabel} money />} />
            <Card n={13} title="Paid in full" value={pctOf(cur.pif)} target={tgt(t.pifRate, "%")} flag={f.pif}
              sub={`${num(funnel.ht_pif)} PIF · ${num(funnel.ht_financing)} third-party financing · ${num(funnel.ht_plan)} payment plan`}
              info={<p>High-ticket purchases paid in full (card or PayPal, all within 7 days of the first payment; deposit + balance counts) ÷ all high-ticket purchases. Third-party financing = Sezzle, Klarna, Afterpay, ClarityPay, Splitit, Shop Pay Installments. Payment plan = Whop splits it, or a Shop Pay sale with a balance still owed.</p>}
              delta={<Delta cur={cur.pif} prev={prev.pif} kind="rate" label={vsLabel} />} />
            <Card title="Failed / abandoned checkouts" value={num(totals.failed.people)}
              sub={`${usd(totals.failed.attempted_usd)} attempted · ${num(totals.failed.recovered_people)} paid later`}
              info={<p>Whop checkouts that failed or were left unfinished (most are declined financing applications). Each person counts once, at their largest attempt.</p>}
              delta={<Delta cur={cur.failed} prev={prev.failed} kind="count" better="down" label={vsLabel} />} />
            <div className="card metric">
              <div className="metric-head"><span className="metric-title">Offer mix</span></div>
              <table className="mini"><tbody>
                {totals.by_group.length === 0 && <tr><td className="muted">No purchases</td></tr>}
                {totals.by_group.map((g) => (
                  <tr key={`${g.product_group}-${g.payment_type}`}>
                    <td>{GROUP_LABEL[g.product_group] ?? g.product_group} · {TYPE_LABEL[g.payment_type] ?? g.payment_type}</td>
                    <td>{num(g.purchases)}</td><td>{usd(g.cash)}</td>
                  </tr>
                ))}
              </tbody></table>
            </div>
          </div>
        </Section>

        <Section title="Retention and unit economics">
          <div className="grid g3">
            <Card n={14} title="Churn" value="—" needs="Kajabi" target={tgt(t.churnMax, "%", true)} />
            <Card n={15} title="LTV : CAC" value={cur.ltvCac === null ? "—" : `${cur.ltvCac.toFixed(1)} : 1`} target={tgt(t.ltvCacMin, "x")} flag={f.ltvCac}
              sub={`LTV ${usd(ltv.ltv)} · CAC ${usd(ltv.cac)}`}
              info={<><p><b>LTV</b>: the cash a high-ticket buyer has paid so far (Whop, Shop Pay and Stripe), on average ({num(ltv.ltv_buyers)} buyers to date).</p><p><b>CAC</b>: ad spend in this period ÷ new high-ticket buyers in this period ({num(ltv.new_buyers)}).</p><p>Churn (Kajabi) isn&apos;t in it yet.</p></>}
              delta={<Delta cur={cur.ltvCac} prev={prev.ltvCac} kind="count" label={vsLabel} />} />
            <Card title="Cost per high-ticket buyer" value={usd(cur.cac)} target={tgt(t.costPerCloseMax, "$", true)} flag={f.cac}
              sub={`${usd(totals.ad_spend)} ÷ ${num(ltv.new_buyers)} new buyers`} warn={adWarn}
              delta={<Delta cur={cur.cac} prev={prev.cac} kind="count" better="down" label={vsLabel} money />} />
            <Card title="ROAS, high-ticket" value={times(cur.roas)} target={tgt(t.roasMin, "x")} flag={f.roas}
              sub="high-ticket cash ÷ ad spend" warn={adWarn}
              delta={<Delta cur={cur.roas} prev={prev.roas} kind="count" label={vsLabel} />} />
            <Card title="ROAS, $97 sales" value={times(cur.roasLm)}
              sub={`${usd(cur.lmCash)} in $97 sales ÷ ad spend · tracker`} warn={adWarn}
              info={<p>$97 sales the team logs in the tracker for webinars held in these dates ÷ Meta ad spend.</p>}
              delta={<Delta cur={cur.roasLm} prev={prev.roasLm} kind="count" label={vsLabel} />} />
            <Card title="ROAS, total" value={times(cur.roasTotal)}
              sub="high-ticket + $97 cash ÷ ad spend" warn={adWarn}
              delta={<Delta cur={cur.roasTotal} prev={prev.roasTotal} kind="count" label={vsLabel} />} />
          </div>
        </Section>

        <Section title="Daily ad spend and sign-ups" intro="Ad spend each day next to webinar sign-ups and attendance, to see whether more spend brings more people. Hover a day for its numbers.">
          <DailyChart days={dayRows} />
        </Section>

        <Section title="16 · Results by ad"
          intro={<>Everyone who signed up in these dates, by the ad in their link (campaign / ad set / ad), and what they did since. {metaOn
            ? `Verdict: Cut = ${usd(2 * (t.costPerCloseMax ?? 3000))} spent with no high-ticket buyer; Scale = 2+ high-ticket buyers at ${usd(t.costPerCloseMax ?? 3000)} or less each; Too early = under ${usd(t.costPerCloseMax ?? 3000)} spent.`
            : "Spend, cost per contact captured and the cut / scale call per ad arrive with the Meta token."} Registrants, partials and booked count people by the ad of their first registration in these dates (registrants = partials + booked on every row). Attended and stayed come from Zoom (Nov 12 on).</>}>
          <div className="table-wrap">
            <table className="ads-table">
              <thead>
                <tr>
                  <th>Ad</th><th>Verdict</th><th>Spend</th><th>Webinar registrants</th><th>Partials</th><th>Booked a call</th><th>Cost / contact captured</th><th>Attended</th><th>Stayed to pitch</th>
                  <th>Bought</th><th>High-ticket buyers</th><th>High-ticket cash</th><th>Cost / HT buyer</th><th>ROAS</th><th>CTR</th><th>Views / person (7d)</th>
                </tr>
              </thead>
              <tbody>
                {adRows.length === 0 && <tr><td colSpan={16} className="muted">No sign-ups in these dates.</td></tr>}
                {adRows.map((r) => {
                  const v = verdict(r, t);
                  const unknown = !r.ad && !r.adset && !r.campaign;
                  const pr = adPartials.get(adKey(r.campaign, r.adset, r.ad)) ?? { registrants: 0, booked: 0, partials: 0 };
                  return (
                    <tr key={`${r.campaign}|${r.adset}|${r.ad}`}>
                      <td className="ad-cell">
                        {r.thumbnail ? <img src={r.thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer" /> : null}
                        <span><b>{unknown ? "No ad in the link" : r.ad ?? "—"}</b>
                          <span className="muted small">{unknown ? "organic, email, SMS or a link without UTMs" : [r.adset, r.campaign].filter(Boolean).join(" · ")}{r.status ? ` · ${r.status.toLowerCase()}` : ""}</span></span>
                      </td>
                      <td>{v ? <span className={`v ${v.key}`} title={v.why}>{v.label}</span> : <span className="muted">—</span>}</td>
                      <td>{r.spend === null ? <span className="muted">—</span> : usd(r.spend)}</td>
                      <td>{num(pr.registrants)}</td>
                      <td>{num(pr.partials)} <span className="muted small">{pr.registrants ? pctOf(pr.partials / pr.registrants, 0) : ""}</span></td>
                      <td>{num(pr.booked)}</td>
                      <td>{r.spend !== null && pr.registrants ? usd(r.spend / pr.registrants, 2) : <span className="muted">—</span>}</td>
                      <td>{num(r.attended)}</td>
                      <td>{num(r.stayed)}</td>
                      <td>{num(r.buyers)}</td>
                      <td>{num(r.ht_buyers)}</td>
                      <td>{usd(r.ht_cash)}</td>
                      <td>{r.spend !== null && r.ht_buyers ? usd(r.spend / r.ht_buyers) : <span className="muted">—</span>}</td>
                      <td>{r.spend ? times(r.ht_cash / r.spend) : <span className="muted">—</span>}</td>
                      <td>{r.impressions ? pctOf((r.link_clicks ?? 0) / r.impressions, 2) : <span className="muted">—</span>}</td>
                      <td className={r.frequency_7d && r.frequency_7d > 3 ? "bad" : ""}>{r.frequency_7d ? r.frequency_7d.toFixed(1) : <span className="muted">—</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Section>

        <Section title="Webinars, one by one" intro="Each webinar held in these dates. Spend per webinar splits each day's spend across the webinars people signed up for that day. Registered = partials + booked a call: the people registered for that webinar, each once.">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Webinar</th><th>Registered</th><th>Partials</th><th>Booked a call</th><th>Spend</th><th>Cost / reg</th><th>Attended</th><th>Stayed</th>
                  <th>Buyers</th><th>Cash</th><th>$97 sales</th><th>Onboarding showed</th><th>HT cash</th><th>PIF</th>
                </tr>
              </thead>
              <tbody>
                {held.length === 0 && <tr><td colSpan={14} className="muted">No webinars in these dates.</td></tr>}
                {held.map((s) => (
                  <tr key={s.session_at.toISOString()}>
                    <td>{sessionLabel(s.session_at)}</td>
                    {(() => { const sp = sessionPartials.get(s.session_at.toISOString()) ?? { registrants: 0, booked: 0, partials: 0 };
                      return <><td>{num(sp.registrants)}</td><td>{num(sp.partials)} <span className="muted small">{sp.registrants ? pctOf(sp.partials / sp.registrants, 0) : ""}</span></td><td>{num(sp.booked)}</td></>; })()}
                    <td>{spendComplete(s.reg_rows, s.covered_rows) ? usd(s.ad_spend) : <span className="muted" title="ad spend missing for some sign-up days">—</span>}</td>
                    <td>{spendComplete(s.reg_rows, s.covered_rows) ? usd(div(s.ad_spend, s.registrants), 2) : <span className="muted" title="ad spend missing for some sign-up days">—</span>}</td>
                    <td>{s.attendees === null ? "—" : <>{num(s.attendees)} · {pct(s.attendees, s.registrants)} <span className="muted small">{s.attendance_source === "zoom" ? "Zoom" : "tracker"}</span></>}</td>
                    <td>{s.stayed_to_pitch === null ? "—" : pct(s.stayed_to_pitch, s.attendees)}</td>
                    <td>{num(s.buyers)}</td>
                    <td>{usd(s.cash)}</td>
                    <td>{s.lm_purchases ? `${num(s.lm_purchases)} · ${usd(s.lm_cash)}` : "—"}</td>
                    <td>{num(s.onb_attended)} <span className="muted small">/ {num(s.onb_booked)}</span></td>
                    <td>{usd(s.ht_cash)}</td>
                    <td>{pct(s.ht_pif, s.ht_purchases)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section title="High-ticket buyers" intro="Everyone whose first Ignite or Mastermind payment (Whop or Shop Pay) falls in these dates. Click a name to open them in GHL.">
          <div className="table-wrap">
            <table>
              <thead><tr><th>Buyer</th><th>Offer</th><th>First paid</th><th>Cash so far</th><th>How they paid</th><th>Webinar</th><th>Onboarding call</th></tr></thead>
              <tbody>
                {buyers.length === 0 && <tr><td colSpan={7} className="muted">No high-ticket buyers in these dates.</td></tr>}
                {buyers.map((b) => {
                  const href = contactUrl(b.contact_id);
                  return (
                    <tr key={`${b.email}|${b.product_group}`}>
                      <td>{href ? <a href={href} target="_blank" rel="noopener noreferrer">{b.email}</a> : b.email}</td>
                      <td>{GROUP_LABEL[b.product_group] ?? b.product_group}</td>
                      <td>{shortDate(b.first_paid_at)}</td>
                      <td>{usd(b.cash)}</td>
                      <td>{TYPE_LABEL[b.payment_type] ?? b.payment_type}{b.shop_pay ? " · Shop Pay" : b.stripe ? " · Stripe" : ""}</td>
                      <td>{b.session_at ? sessionLabel(b.session_at) : <span className="muted">none before buying</span>}</td>
                      <td>{b.onboarding_attended === true ? "Showed" : b.onboarding_attended === false ? "No-show" : <span className="muted">none or unknown</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Section>

        <FunnelDrills rows={funnel.rows} funnel={funnel} periodLabel={periodLabel} hostName={hostPick?.name ?? null} contactUrl={contactUrl} roster={roster} />

        <details className="more">
          <summary>How each number is calculated</summary>
          <ul className="defs">
            <li><b>Numbered cards (1–16)</b> follow the KPI list. Webinar numbers cover webinars held in the selected dates; a purchase belongs to the most recent webinar the buyer registered for before paying (matched by email). Someone who pays with two emails is one buyer when GHL&apos;s payment records link both to the same contact.</li>
            <li><b>Webinar registrants</b> = people who registered for a webinar in the dates (name plus email or phone), each counted once however many registrations or GHL contacts they have (same name and email, or same name and phone, is one person). <b>Partials</b> = registrants who have never booked a call on any of TRC&apos;s calendars. <b>Booked a call</b> = the rest; a cancelled or missed booking still counts as booked. Registrants = partials + booked a call. <b>Cost per reg</b> = ad spend ÷ webinar registrants (not ÷ partials: that would rise exactly when booking improves). Test entries and the team (GHL users, TRC and agency addresses) are left out of every number on the page.</li>
            <li><b>Attendance</b> = people who showed up ÷ people registered. From Zoom (Tiffany&apos;s Personal Meeting Room is the webinar) when it has the webinar; before Nov 12, the show-ups the team types into the tracker. <b>Stayed to pitch</b> = still in the room {PITCH_MINUTE} minutes after the webinar's advertised start (Zoom only).</li>
            <li><b>Onboarding</b> = every GHL calendar named &quot;Leap Welcome Call&quot; (the shared one, reschedules, and each closer&apos;s own), read from GHL by name, so a new closer&apos;s calendar counts on its own. Showed = a showed / no-show someone set in GHL; otherwise the call&apos;s Sales Call (the engine&apos;s Fathom review: outcome showed, any disposition or a recording; no-show when filed no-show); otherwise its Zoom meeting (the prospect stayed 5 minutes = showed; only the team and note-taker bots = no-show). A call counts on the day it happened: when a booking is moved after its call was held, the call stays on its own day, and the new date counts only once it has passed. Show rate = people who showed ÷ people with a result (someone who showed and rebooked counts as showed). The dashboard also writes the result into GHL&apos;s appointment status when WELCOME_STATUS=live (welcome-status.ts); the numbers don&apos;t wait for it.</li>
            <li><b>Popups</b>: click the number on Welcome calls attended, High-ticket buyers from calls, High ticket purchase rate or High-ticket cash to see the people behind it. Each list is made from the same rows the number is counted from, with the same dates and Calls toggle, so its total is the card&apos;s number.</li>
            <li><b>High ticket</b> = any sale of $1,000 or more (a Whop product with a payment of $1,000 or more counts with all its installments), on Whop or through Shop Pay, plus a smaller payment recorded as a deposit from someone a closer closed; Ignite and Mastermind are named when the product or the Sales Call&apos;s package says which, otherwise it shows as &quot;High ticket&quot;. <b>Cash</b> = Whop payments net of refunds, plus Shop Pay sales; failed checkouts never count. A financed Whop sale counts on the day the lender accepted it, as in Slack and GHL, even while it is still clearing; it comes off if it fails. <b>Shop Pay</b>: read from GHL&apos;s Payment records, which the engine writes for every Shopify payment (the closer&apos;s Sales Call only says the package). Payments are read every 5 minutes. <b>Paid in full</b> = card/PayPal, all within 7 days of the first payment. <b>Third-party financing</b> = Sezzle, Klarna, Afterpay, ClarityPay or Splitit. <b>Payment plan</b> = Whop splits it.</li>
            <li><b>Ad spend, clicks, CPC, outbound CTR</b> = the webinar campaigns: from Meta once connected, until then the tracker&apos;s FB Stats (Standout campaigns). <b>Opt-in rate</b> = sign-ups ÷ link clicks (landing page views once Meta is in).</li>
            <li><b>Targets</b> come from GHL → Settings → Custom Values, named as on PMU&apos;s dashboard: &quot;KPI Show Rate&quot;, &quot;KPI Close Rate&quot;, &quot;KPI Max Cost Per Close&quot;, &quot;KPI Min ROAS&quot;, &quot;KPI Min Sample&quot;, plus TRC&apos;s own: &quot;KPI Max Cost Per Registrant&quot;, &quot;KPI Registration Rate&quot;, &quot;KPI Attendance Rate&quot;, &quot;KPI Stayed To Pitch Rate&quot;, &quot;KPI Webinar Conversion Rate&quot;, &quot;KPI PIF Rate&quot;, &quot;KPI Max Churn Rate&quot;, &quot;KPI Min LTV CAC&quot;. Rates are percents. A group smaller than the minimum sample is marked &quot;Too few to judge&quot;.</li>
          </ul>
        </details>

        <details className="more">
          <summary>Sync status</summary>
          <div className="small" style={{ padding: "8px 2px" }}>
            {sync ? <div className="muted">Last run {dateTime(sync.started_at)}</div> : <div className="muted">No sync yet.</div>}
            {Object.entries(sync?.detail ?? {}).map(([k, v]) => (
              <div key={k}><b>{k}</b>: {v.skipped ? "not connected" : v.ok ? "ok" : <span style={{ color: "var(--bad)" }}>{v.error}</span>}</div>
            ))}
          </div>
        </details>
      </main>
    </>
  );
}
