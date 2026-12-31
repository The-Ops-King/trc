import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { isLeapOffer, kajabiShape, parseKajabiPurchase, tokenOk } from "@/lib/kajabi-core";
import { alertLeapFailure, alertLeapPostFailure, postLeapBuyerAlert, postUnreadableKajabi, recordLeapPurchase } from "@/lib/leap-buyers";

export const maxDuration = 30;

/**
 * Kajabi purchase webhook (the LEAP offer's, or the site's checkout webhook): each LEAP buyer gets the leap-buyer tag and LEAP Buyer
 * Date in GHL (leap-buyers.ts). Kajabi does not sign its webhooks, so the path carries a secret (KAJABI_WEBHOOK_TOKEN). Purchases of
 * other offers are acknowledged and left alone. A failed GHL write answers 503 (so Kajabi may send it again) and alerts.
 * Every LEAP buyer is also posted to #trc-sales-leap-purchase (postLeapBuyerAlert), before and regardless of the GHL write.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!tokenOk(env.kajabiWebhookToken(), token)) return NextResponse.json({ error: "not found" }, { status: 404 });

  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "bad json" }, { status: 400 }); }
  const p = parseKajabiPurchase(body);
  if (!p) {
    // Only the shape is logged, never values: a body can carry a buyer's name, address and phone. The post names the buyer, so none is
    // lost the way the first 13 live ones were.
    console.error(`[kajabi] could not read as a purchase: ${kajabiShape(body)}`);
    try {
      const a = await postUnreadableKajabi(body, { live: env.leapAlertLive(), webhookUrl: env.slackLeapWebhookUrl() });
      console.log(`[kajabi] unreadable body alert ${a.mode}`);
    } catch (err) {
      console.error(`[kajabi] unreadable body alert failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    return NextResponse.json({ ok: true, ignored: "not a purchase" });
  }
  if (!isLeapOffer(p, env.kajabiLeapOfferIds())) {
    console.log(`[kajabi] not LEAP: offer ${p.offerId ?? "?"} "${p.offerTitle ?? ""}" (${p.email ?? "no email"})`);
    return NextResponse.json({ ok: true, ignored: "not a LEAP offer", offer: p.offerTitle });
  }

  // The buyer post comes first and never blocks the GHL write: a Slack outage must not lose the tag, nor GHL the post.
  try {
    const a = await postLeapBuyerAlert(p, { live: env.leapAlertLive(), webhookUrl: env.slackLeapWebhookUrl() });
    console.log(`[kajabi] LEAP alert ${a.mode}: ${a.text}`);
    if (a.mode === "no-webhook") {
      console.error("[kajabi] LEAP_ALERT=live but SLACK_LEAP_WEBHOOK_URL is not set: buyer not posted");
      await alertLeapPostFailure(p, "SLACK_LEAP_WEBHOOK_URL is not set");
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[kajabi] LEAP alert failed for ${p.email ?? "a buyer with no email"}: ${msg}`);
    await alertLeapPostFailure(p, msg);
  }

  // GHL contacts are found by email, so without one there is no contact to tag. The post above already says the email is missing.
  const email = p.email;
  if (email === null) {
    console.warn(`[kajabi] LEAP purchase ${p.purchaseId ?? "?"} came with no email: posted, not written to GHL`);
    return NextResponse.json({ ok: true, ghl: "skipped: no buyer email" });
  }

  const g = env.ghl();
  if (!g) {
    await alertLeapFailure(p, "GHL is not configured on the dashboard");
    return NextResponse.json({ error: "GHL is not configured" }, { status: 503 });
  }
  try {
    const r = await recordLeapPurchase(g, { ...p, email }, { live: env.leapBuyersLive() });
    console.log(`[kajabi] LEAP ${r.mode} ${p.email} offer "${p.offerTitle ?? p.offerId}": ${JSON.stringify(r.write)}${r.duplicates ? ` (${r.duplicates} duplicate contact(s) left alone)` : ""}`);
    return NextResponse.json({ ok: true, ...r });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[kajabi] LEAP write failed for ${p.email}: ${msg}`);
    await alertLeapFailure(p, msg);
    return NextResponse.json({ error: "could not write the buyer to GHL" }, { status: 503 });
  }
}
