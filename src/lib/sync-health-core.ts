// What counts as a healthy sync, and when to raise the alarm. Pure: no database, no network (tested in sync-health-core.test.ts).
//
// Nov 23 – Nov 30, 2026: the partial tag write failed on every run (six deleted test contacts), every run was marked failed, and
// "Updated" stayed on Nov 23 for a week while the data itself kept syncing. Nobody was told. So: "Updated" means the data synced
// (write-back steps don't hold it back), and a step that keeps failing, or a sync that stops landing, raises an alert.

/**
 * Steps that do not read data for the page: the partial tag writes to GHL, the sheet check only compares (sheet-check.ts). Their
 * failure is alerted on but never makes the data look stale.
 */
// The setter steps (setter.ts) feed only the setter tab, which says itself when its calls and texts are behind: a failure there alerts
// but does not mark the webinar and sales numbers stale.
export const WRITE_BACK_STEPS = ["partial_tags", "sheet_check", "welcome_status", "webinar_tags", "ghl_messages", "setter_fields", "setter_tags"];

/** A step failing on this many syncs in a row raises an alert (one failed hour is usually GHL or the network having a moment). */
export const ALERT_AFTER_RUNS = 3;
/** No data sync for this long raises an alert; the page warns at the same age. */
export const STALE_AFTER_MS = 3 * 60 * 60 * 1000;
/** The hourly scheduler (Vercel Cron, vercel.json) is presumed stopped when its last run is older than this. */
export const SCHEDULER_LATE_MS = 2 * 60 * 60 * 1000;

export type StepResult = { ok: boolean; skipped?: string; error?: string };
export type RunDetail = Record<string, StepResult>;
export type Issue = { key: string; text: string };

/** Every step that reads data for the page succeeded. */
export function dataOk(detail: RunDetail | null | undefined): boolean {
  if (!detail) return false;
  return Object.entries(detail).every(([k, v]) => WRITE_BACK_STEPS.includes(k) || v.ok);
}

/**
 * The problems now open. `runs` are the newest finished runs, newest first. `lastDataOkAt` is the start of the newest run whose
 * data steps all succeeded; `lastHourlyAt` the start of the newest run the hourly scheduler made.
 */
export function findIssues(
  runs: Array<{ detail: RunDetail | null }>,
  lastDataOkAt: Date | null,
  lastHourlyAt: Date | null,
  now: Date,
  fmt: (d: Date) => string,
): Issue[] {
  const issues: Issue[] = [];
  const recent = runs.slice(0, ALERT_AFTER_RUNS);
  if (recent.length === ALERT_AFTER_RUNS) {
    const steps = new Set(recent.flatMap((r) => Object.keys(r.detail ?? {})));
    for (const step of [...steps].sort()) {
      if (recent.every((r) => r.detail?.[step] && !r.detail[step].ok)) {
        const error = recent[0]!.detail![step]!.error || "no error message";
        issues.push({ key: `step:${step}`, text: `${step} has failed on the last ${ALERT_AFTER_RUNS} syncs: ${error}` });
      }
    }
  }
  if (!lastDataOkAt || now.getTime() - lastDataOkAt.getTime() > STALE_AFTER_MS) {
    issues.push({ key: "stale", text: lastDataOkAt ? `The dashboard's data hasn't synced since ${fmt(lastDataOkAt)}.` : "The dashboard's data has never synced." });
  }
  if (!lastHourlyAt || now.getTime() - lastHourlyAt.getTime() > SCHEDULER_LATE_MS) {
    issues.push({ key: "scheduler", text: lastHourlyAt ? `The hourly sync hasn't run since ${fmt(lastHourlyAt)} (Vercel Cron, /api/cron/sync?source=hourly).` : "The hourly sync has never run (Vercel Cron, /api/cron/sync?source=hourly)." });
  }
  return issues;
}

/**
 * Compares the open issues with the ones already alerted on (key → ISO time first alerted). Each issue is alerted once when it
 * opens and once when it clears, never every hour in between.
 */
export function diffIssues(alerted: Record<string, string>, issues: Issue[], now: Date) {
  const openKeys = new Set(issues.map((i) => i.key));
  const opened = issues.filter((i) => !(i.key in alerted));
  const cleared = Object.keys(alerted).filter((k) => !openKeys.has(k));
  const next: Record<string, string> = {};
  for (const i of issues) next[i.key] = alerted[i.key] ?? now.toISOString();
  return { opened, cleared, next };
}
