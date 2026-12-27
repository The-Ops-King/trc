// Everything /v2 shows, read from the dashboard's own copy. Read-only: it never syncs and never writes.
import { NextResponse } from "next/server";
import { BACKFILL_START, SALES_TRACKER } from "@/lib/config";
import { db, ready, serial } from "@/lib/db";
import { hasSession } from "@/lib/guard";
import { lastDataSyncAt } from "@/lib/sync-health";
import { buildModel } from "@/lib/v2/model";
import { problemsIn, readAll } from "@/lib/v2/source";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const headers = { "Cache-Control": "no-store" };

export async function GET() {
  if (!(await hasSession())) return NextResponse.json({ error: "Not signed in" }, { status: 401, headers });
  try {
    await ready();
    const { raw, readAt, problems } = await serial(async () => ({ raw: await readAll(db()), readAt: await lastDataSyncAt(db()), problems: await problemsIn(db()) }));
    // no sync yet means no data, which must never read as zeros
    if (!readAt) return NextResponse.json({ error: "Nothing has been synced yet. The numbers come in with the next sync." }, { status: 503, headers });
    const model = buildModel(raw, { now: new Date(), readAt: readAt.toISOString(), eventWindowDays: SALES_TRACKER.eventWindowDays, start: BACKFILL_START });
    return NextResponse.json({ ...model, problems }, { headers });
  } catch (err) {
    console.error(`[v2] ${err instanceof Error ? err.message : String(err)}`);
    return NextResponse.json({ error: "The cause is in the Vercel logs under [v2]." }, { status: 500, headers });
  }
}
