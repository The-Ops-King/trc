import { redirect } from "next/navigation";
import { hasSession } from "@/lib/guard";
import { db, ready, serial } from "@/lib/db";
import { loadFlags } from "@/lib/sheet-check";
import { METRICS, blankLines, shortDay, type Flag } from "@/lib/sheet-check-core";
import { SHEET_CHECK_FROM, TRACKER_SHEET_ID } from "@/lib/config";
import { dateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

const metric = (k: string) => METRICS.find((m) => m.key === k)!;
const value = (k: string, v: number | null) =>
  v === null ? "blank" : metric(k).money ? v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }) : v.toLocaleString("en-US");

/** Every open disagreement between the dashboard and Jay's sheet, and what was fixed in the last two weeks (sheet-check.ts). */
export default async function SheetCheckPage() {
  if (!(await hasSession())) redirect("/login");
  await ready();
  const rows = await serial(() => loadFlags(db()));
  const open = rows.filter((r) => !r.resolved_at);
  const diffs = open.filter((r) => r.kind === "differs");
  const blanks = open.filter((r) => r.kind === "sheet_blank");
  const twoWeeks = Date.now() - 14 * 86_400_000;
  const fixed = rows.filter((r) => r.resolved_at && r.kind === "differs" && r.resolved_at.getTime() > twoWeeks);
  const sheetUrl = `https://docs.google.com/spreadsheets/d/${TRACKER_SHEET_ID}/edit`;

  return (
    <main>
      <p className="small"><a href="/">← Dashboard</a></p>
      <h1>Dashboard vs the KPI sheet</h1>
      <p className="muted small">
        Each day from {shortDay(SHEET_CHECK_FROM)} to yesterday, every column of <a href={sheetUrl}>Jay&apos;s sheet</a> that has an API
        number on the dashboard is compared with it. The dashboard keeps its API numbers; this page only shows where the two disagree.
        Checked after every sync; the dashboard's header shows how many are open.
      </p>

      <h2>Differences ({diffs.length})</h2>
      {diffs.length === 0 ? <p className="muted">None. Every compared number matches.</p> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Day</th><th>Column</th><th>Dashboard</th><th>Sheet</th><th>Difference</th><th>Seen since</th></tr></thead>
            <tbody>
              {diffs.map((r) => (
                <tr key={`${r.date}|${r.metric}`}>
                  <td>{shortDay(r.date)}</td>
                  <td>{metric(r.metric).label}</td>
                  <td>{value(r.metric, r.dash)}</td>
                  <td>{value(r.metric, r.sheet)}</td>
                  <td>{value(r.metric, (r.dash ?? 0) - (r.sheet ?? 0))}</td>
                  <td>{dateTime(r.first_seen_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2>Not filled in on the sheet</h2>
      {blanks.length === 0 ? <p className="muted">Nothing: the sheet has every day the dashboard has a number for.</p> : (
        <ul className="small">{blankLines(blanks as Flag[]).map((l) => <li key={l}>{l}</li>)}</ul>
      )}

      {fixed.length > 0 && (
        <>
          <h2>Fixed in the last two weeks ({fixed.length})</h2>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Day</th><th>Column</th><th>Dashboard</th><th>Sheet</th><th>Fixed</th></tr></thead>
              <tbody>
                {fixed.map((r) => (
                  <tr key={`${r.date}|${r.metric}`}>
                    <td>{shortDay(r.date)}</td>
                    <td>{metric(r.metric).label}</td>
                    <td>{value(r.metric, r.dash)}</td>
                    <td>{value(r.metric, r.sheet)}</td>
                    <td>{dateTime(r.resolved_at!)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <h2>What each side counts</h2>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Sheet column</th><th style={{ textAlign: "left" }}>Dashboard (API)</th></tr></thead>
          <tbody>
            {METRICS.map((m) => <tr key={m.key}><td>{m.label}</td><td style={{ textAlign: "left", whiteSpace: "normal" }}>{m.dash}</td></tr>)}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Not compared: $97 purchases (no API; the dashboard shows the sheet&apos;s number). A day with no Meta numbers or no Zoom report is
        not compared either, because the dashboard shows the sheet&apos;s spend or attendance for it. Differences are counted exactly,
        except ad spend (within $5 or 1%) and dollar amounts (within $1). A blank cell counts once the day is two days old.
      </p>
    </main>
  );
}
