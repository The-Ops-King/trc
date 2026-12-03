import { redirect } from "next/navigation";
import { hasSession } from "@/lib/guard";
import { env } from "@/lib/env";
import { dateTime } from "@/lib/format";
import { loadCallWords } from "@/lib/call-words-data";
import { byWeek, type Ending } from "@/lib/call-words";
import { DISPOSITION_LABEL, OBJECTION_LABEL } from "@/lib/sales-tracker";
import { Section } from "../ui";
import { Tabs } from "../tabs";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const PAGE_DEADLINE_MS = 25_000;
const TZ = "America/Los_Angeles";
const shortDay = (ymd: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${ymd}T12:00:00Z`));
const plusDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const callDay = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric" }).format(d);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const ENDINGS: Array<[Ending, string]> = [["all", "Every call"], ["open", "Didn't buy yet"], ["won", "Bought"]];
const WEEKS_SHOWN = 8;

type SP = { ending?: string; closer?: string; weeks?: string };

/** "Their words": each held call's objection and what they want most, in the prospect's words, week by week (call-words.ts). */
export default async function TheirWords({ searchParams }: { searchParams: Promise<SP> }) {
  if (!(await hasSession())) redirect("/login");
  const sp = await searchParams;
  const ending: Ending = ENDINGS.some(([k]) => k === sp.ending) ? (sp.ending as Ending) : "all";
  const allWeeks = sp.weeks === "all";

  let data;
  try {
    data = await Promise.race([
      loadCallWords(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`no answer within ${PAGE_DEADLINE_MS / 1000}s`)), PAGE_DEADLINE_MS)),
    ]);
  } catch (err) {
    console.error(`[words] page data failed: ${err instanceof Error ? err.message : String(err)}`);
    return <main><Tabs active="words" /><div className="notice err"><b>This page couldn&apos;t load.</b> The cause is in the Vercel logs under &quot;[words]&quot;.</div></main>;
  }
  const closers = [...new Set(data.rows.map((r) => r.closer).filter((c): c is string => !!c))].sort();
  const closer = closers.includes(sp.closer ?? "") ? sp.closer! : null;
  const weeks = byWeek(data.rows, { ending, closer });
  const shown = allWeeks ? weeks : weeks.slice(0, WEEKS_SHOWN);
  const location = env.ghl()?.locationId ?? null;
  const contactUrl = (id: string | null) => (id && location ? `https://app.tiffanyrosecoaching.com/v2/location/${location}/contacts/detail/${id}` : null);
  const link = (o: Partial<{ ending: Ending; closer: string | null; weeks: boolean }>) => {
    const q = new URLSearchParams();
    const e = o.ending ?? ending, c = o.closer === undefined ? closer : o.closer, w = o.weeks ?? allWeeks;
    if (e !== "all") q.set("ending", e);
    if (c) q.set("closer", c);
    if (w) q.set("weeks", "all");
    const s = q.toString();
    return `/words${s ? `?${s}` : ""}`;
  };

  return (
    <>
      <div className="bar">
        <div className="bar-inner">
          <div className="bar-top">
            <div className="brand">
              <img src="/logo.png" alt="Tiffany Rose Coaching" />
              <div><span className="eyebrow">Tiffany Rose Coaching</span><h1>Their words</h1></div>
            </div>
            <div className="meta">
              <span>{data.lastOk ? `Updated ${dateTime(data.lastOk)}` : "Not synced yet"}</span>
              <form method="post" action="/api/sync"><button className="primary" type="submit">Sync now</button></form>
              <form method="post" action="/api/logout"><button type="submit">Log out</button></form>
            </div>
          </div>
          <Tabs active="words" />
          <div className="bar-filters">
            <nav className="seg" aria-label="Closer">
              <a href={link({ closer: null })} className={!closer ? "active" : ""}>All closers</a>
              {closers.map((k) => <a key={k} href={link({ closer: k })} className={closer === k ? "active" : ""}>{cap(k)}</a>)}
            </nav>
            <nav className="seg" aria-label="How the call ended">
              {ENDINGS.map(([k, label]) => <a key={k} href={link({ ending: k })} className={ending === k ? "active" : ""}>{label}</a>)}
            </nav>
            <nav className="seg" aria-label="Weeks">
              <a href={link({ weeks: false })} className={!allWeeks ? "active" : ""}>Last {WEEKS_SHOWN} weeks</a>
              <a href={link({ weeks: true })} className={allWeeks ? "active" : ""}>All weeks</a>
            </nav>
          </div>
        </div>
      </div>
      <main>
        <p className="muted small">
          From each call&apos;s Sales Call in GHL: &quot;Objection in their words&quot; and &quot;What they want most&quot;. The Fathom call review
          fills both when they are empty. A closer can change either one in GHL, and their version stays. Weeks run Monday to Sunday, Pacific time.
        </p>
        {shown.length === 0 && <p className="muted">No held calls yet.</p>}
        {shown.map((w) => (
          <Section key={w.week} id={`w${w.week}`} title={`Week of ${shortDay(w.week)} – ${shortDay(plusDays(w.week, 6))}`}
            aside={<span className={`pill${w.withWords < w.held ? " warn" : ""}`}>{w.withWords} of {w.held} held calls have their words</span>}>
            {w.calls.length === 0 ? <p className="muted small">None this week{ending !== "all" ? " for this filter" : ""}.</p> : (
              <div className="words-list">
                {w.calls.map((c) => {
                  const url = contactUrl(c.contact_id);
                  return (
                    <article key={c.id} className="card words">
                      <header className="small">
                        {url ? <a href={url}>{c.name ?? "Unknown"}</a> : <b>{c.name ?? "Unknown"}</b>}
                        <span className="muted"> · {callDay(c.slot_at)} · {c.closer ? cap(c.closer) : "no closer"}</span>
                        {c.disposition && <span className="pill">{DISPOSITION_LABEL[c.disposition] ?? c.disposition}</span>}
                        {c.objection && <span className="pill">{OBJECTION_LABEL[c.objection] ?? c.objection}</span>}
                        {c.recording_url && <a className="small" href={c.recording_url}> Recording</a>}
                      </header>
                      {c.objection_words && <><div className="eyebrow">Objection in their words</div><blockquote>{c.objection_words}</blockquote></>}
                      {c.want_most && <><div className="eyebrow">What they want most</div><blockquote>{c.want_most}</blockquote></>}
                    </article>
                  );
                })}
              </div>
            )}
          </Section>
        ))}
        {!allWeeks && weeks.length > WEEKS_SHOWN && <p className="small"><a href={link({ weeks: true })}>Show all {weeks.length} weeks</a></p>}
      </main>
    </>
  );
}
