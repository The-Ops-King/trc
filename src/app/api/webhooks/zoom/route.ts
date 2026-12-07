import { after, NextResponse } from "next/server";
import { db, serial, storeKind } from "@/lib/db";
import { env } from "@/lib/env";
import { eventRow, rebuildDirty, urlValidationAnswer, zoomSignatureOk } from "@/lib/zoom-webhook";
import { saveZoomEvent } from "@/lib/zoom-ghl";

export const maxDuration = 30;

/**
 * Zoom "Webhook only" app endpoint: participant joined / left for meetings and webinars. Every request must carry Zoom's
 * signature (ZOOM_WEBHOOK_SECRET_TOKEN, the app's Secret Token). The request only stores the event (once: Zoom retries) and
 * answers; attendance is rebuilt after the answer (and again by the dashboard and the daily sync, see rebuildDirty). 2026-11-12:
 * rebuilding inside the request timed out when Zoom sent a burst of joins at the start of a webinar.
 */
export async function POST(request: Request) {
  const secret = env.zoomWebhookSecret();
  if (!secret) return NextResponse.json({ error: "ZOOM_WEBHOOK_SECRET_TOKEN is not set" }, { status: 503 });
  const raw = await request.text();
  if (!(await zoomSignatureOk(secret, raw, request.headers.get("x-zm-request-timestamp"), request.headers.get("x-zm-signature")))) {
    return NextResponse.json({ error: "bad signature" }, { status: 401 });
  }
  let body: { event?: string; payload?: { plainToken?: string } };
  try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: "bad json" }, { status: 400 }); }

  if (body.event === "endpoint.url_validation" && body.payload?.plainToken) {
    return NextResponse.json(await urlValidationAnswer(secret, body.payload.plainToken));
  }

  const parsed = eventRow(body as Parameters<typeof eventRow>[0]);
  if (!parsed) return NextResponse.json({ ok: true, ignored: body.event ?? null });
  const row = { ...parsed, received_at: new Date() };
  const g = env.ghl();
  // Without a database of its own (memory mode) GHL is where the event is kept (zoom-ghl.ts), and the hourly sync reads it from there.
  // A failed save answers Zoom with an error, so Zoom sends the event again.
  if (storeKind() === "memory") {
    if (!g) return NextResponse.json({ error: "GHL is not configured" }, { status: 503 });
    try {
      await saveZoomEvent(g, row, 2);
    } catch (err) {
      console.error(`[zoom webhook] GHL save failed: ${err instanceof Error ? err.message : String(err)}`);
      return NextResponse.json({ error: "could not save the event" }, { status: 503 });
    }
    return NextResponse.json({ ok: true });
  }
  // On Supabase: stored here as before, and in GHL too after the answer, so GHL has every event by the switch (the shadow run copies
  // any it missed).
  const sql = db();
  await serial(() => sql`insert into trc.zoom_events ${sql(row)} on conflict (event, instance_uuid, participant_key, at) do nothing`);
  after(() => serial(() => rebuildDirty(sql, 5)).catch((err) => console.error(`[zoom webhook] rebuild: ${err instanceof Error ? err.message : String(err)}`)));
  if (g) after(() => saveZoomEvent(g, row).then(() => {}, (err) => console.error(`[zoom webhook] GHL save failed (the shadow run copies it later): ${err instanceof Error ? err.message : String(err)}`)));
  return NextResponse.json({ ok: true });
}
