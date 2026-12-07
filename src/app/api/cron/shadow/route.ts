import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/auth";
import { runShadow } from "@/lib/shadow";

// The longest a function may run here (Fluid compute, Pro). The first run reads every source back to August.
export const maxDuration = 800;

/**
 * Hourly (vercel.json), Bearer CRON_SECRET: the shadow run (shadow.ts). Builds the in-memory copy from the APIs with every write to
 * GHL and Slack off, and compares every dashboard number with Supabase's. Reads only, apart from its own copy in the runtime cache.
 */
export async function GET(request: Request) {
  const secret = env.cronSecret();
  if (!secret || !safeEqual(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const report = await runShadow(600_000);
    return NextResponse.json(report);
  } catch (err) {
    const message = err instanceof Error ? err.stack ?? err.message : String(err);
    console.error(`[shadow] failed: ${message}`);
    return NextResponse.json({ ok: false, error: message.split("\n")[0] }, { status: 500 });
  }
}
