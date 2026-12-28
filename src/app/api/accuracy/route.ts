import { NextResponse } from "next/server";
import { hasSession } from "@/lib/guard";
import { db, ready, serial } from "@/lib/db";
import { accuracyRuns } from "@/lib/recount";
import { syncNow } from "@/lib/run-sync";

export const maxDuration = 800;

/** GET /api/accuracy (signed in): the newest accuracy check as JSON. */
export async function GET() {
  if (!(await hasSession())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  await ready();
  return NextResponse.json({ run: (await serial(() => accuracyRuns(db())))[0] ?? null });
}

/** POST /api/accuracy (signed in): runs the check now, as the nightly one does. It reads the sources and writes only this dashboard's own store. */
export async function POST() {
  if (!(await hasSession())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { ok, skipped, results } = await syncNow("recount", 700_000);
  return NextResponse.json({ ok, ...(skipped ? { skipped } : {}), results });
}
