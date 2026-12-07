import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/auth";
import { syncNow } from "@/lib/run-sync";
import { ready, storeKind } from "@/lib/db";
import { postDailyReport } from "@/lib/slack";

// 800: in memory mode a sync with no saved copy reads every source back to August (store.ts).
export const maxDuration = 800;

// Called by Vercel Cron (vercel.json), which sends "Authorization: Bearer $CRON_SECRET": every hour with ?source=hourly, and once a
// day without it, which also posts the Slack report. On Supabase the hour was kept by the database's scheduler (scripts/schedule.mjs).
export async function GET(request: Request) {
  const secret = env.cronSecret();
  const auth = request.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const hourly = new URL(request.url).searchParams.get("source") === "hourly";
  // The hour is kept by whichever scheduler belongs to the store: Supabase's pg_cron job on Supabase, Vercel Cron (via=vercel) in
  // memory mode. The other one's call is answered and ignored, so the two never both run the hour.
  const viaVercel = new URL(request.url).searchParams.get("via") === "vercel";
  if (hourly && viaVercel !== (storeKind() === "memory")) {
    return NextResponse.json({ ok: true, skipped: `the hourly sync is run by ${storeKind() === "memory" ? "Vercel Cron" : "Supabase's scheduler"} for this store` });
  }
  const sync = await syncNow(hourly ? "hourly" : "cron", storeKind() === "memory" ? 700_000 : 270_000);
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
