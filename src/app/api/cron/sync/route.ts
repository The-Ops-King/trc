import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/auth";
import { syncNow } from "@/lib/run-sync";
import { ready } from "@/lib/db";
import { postDailyReport } from "@/lib/slack";

// 800: in memory mode a sync with no saved copy reads every source back to August (store.ts).
export const maxDuration = 800;

// Called by Vercel Cron (vercel.json), which sends "Authorization: Bearer $CRON_SECRET": every hour with ?source=hourly, and once a
// day without it, which also posts the Slack report; every 5 minutes with ?source=payments (the payments only);
// and every night with ?source=recount (the accuracy check).
export async function GET(request: Request) {
  const secret = env.cronSecret();
  const auth = request.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const source = new URL(request.url).searchParams.get("source");
  // every 5 minutes: only the payments (Whop, GHL's Payment and Sales Call records), so a sale shows within minutes, not the hour
  if (source === "payments") {
    const sync = await syncNow("payments", 120_000);
    return NextResponse.json({ ok: sync.ok, ...(sync.skipped ? { skipped: sync.skipped } : {}), results: sync.results });
  }
  // every night: every source read whole again and the page's numbers counted a second way (recount.ts)
  if (source === "recount") {
    const sync = await syncNow("recount", 700_000);
    return NextResponse.json({ ok: sync.ok, ...(sync.skipped ? { skipped: sync.skipped } : {}), results: sync.results });
  }
  const hourly = source === "hourly";
  const sync = await syncNow(hourly ? "hourly" : "cron", 700_000);
  if (sync.skipped) return NextResponse.json({ ok: true, skipped: sync.skipped });
  let slack: string = hourly ? "hourly run: no report" : "not configured";
  if (!hourly && env.slackWebhookUrl()) {
    try {
      await ready();
      await postDailyReport(sync.ok);
      slack = "sent";
    } catch (err) {
      slack = `failed: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  return NextResponse.json({ ok: sync.ok, slack, results: sync.results });
}
