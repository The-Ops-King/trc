import { redirect } from "next/navigation";
import { hasSession } from "@/lib/guard";
import { db, ready, serial } from "@/lib/db";
import { accuracyRuns } from "@/lib/recount";
import { summary, type Check } from "@/lib/recount-core";
import { dateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

const SAYS = { match: "Matches", off: "Off", cant: "Not checked" } as const;
const Lines = ({ title, lines }: { title: string; lines: string[] }) => (lines.length ? (
  <>
    <p className="small"><b>{title}</b></p>
    <ul className="small" style={{ overflowWrap: "anywhere" }}>{lines.map((l) => <li key={l}>{l}</li>)}</ul>
  </>
) : null);

/** The newest nightly accuracy check: each main number counted a second way against its source (recount.ts). */
export default async function AccuracyPage() {
  if (!(await hasSession())) redirect("/login");
  await ready();
  const runs = await serial(() => accuracyRuns(db(), 14));
  const run = runs[0];
  return (
    <main>
      <p className="small"><a href="/">← Dashboard</a></p>
      <h1>Accuracy check</h1>
      <p className="muted small">
        Every night the dashboard reads GHL, Whop and Meta again from the start, corrects what it had stored, and counts its last-30-day
        numbers a second way. Stripe&apos;s own charges are read too, to find sales nobody linked to a buyer. Attendance comes from the joins Zoom sends as people enter, which are kept in GHL: Zoom itself can&apos;t be
        asked again, so a webinar it reported nothing for is listed below. This page says where the two counts agree and names the
        records where they don&apos;t.
      </p>
      {!run ? <p>The first check hasn&apos;t run yet. It runs every night at about 2:30 AM Pacific.</p> : (
        <>
          <p>Last checked {dateTime(run.at)}: {summary(run.checks).text}.</p>
          {run.checks.map((c: Check) => (
            <section key={c.key}>
              <h2>{c.label} <span className={`pill${c.status === "match" ? "" : " warn"}`}>{SAYS[c.status]}</span></h2>
              <p className="muted small">{c.detail}</p>
              <Lines title="Doesn't match" lines={c.items} />
              <Lines title="Corrected from the source by this check" lines={c.fixed} />
              <Lines title="Worth knowing" lines={c.notes} />
            </section>
          ))}
          {runs.length > 1 && (
            <>
              <h2>Earlier checks</h2>
              <ul className="small">{runs.slice(1).map((r) => <li key={+r.at}>{dateTime(r.at)}: {summary(r.checks).text}</li>)}</ul>
            </>
          )}
        </>
      )}
    </main>
  );
}
