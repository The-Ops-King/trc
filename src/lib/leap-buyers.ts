// Writes a Kajabi LEAP buyer to GHL (kajabi-core.ts decides what): the leap-buyer tag and "LEAP Buyer Date", on the buyer's
// contact found by email, or a new contact when GHL has none. Only with LEAP_BUYERS=live; otherwise a dry run that logs the write
// it would make. A failed write alerts (the sync alert channel) so a buyer is never missed in silence again, which is how the Zap
// that did this before failed.
import "server-only";
import * as ghl from "./ghl";
import { env } from "./env";
import { LEAP_BUYERS } from "./config";
import { leapAlertKey, leapAlertText, leapWriteFailureText, planLeapWrite, unreadableAlertText, type KajabiPurchase, type LeapWrite } from "./kajabi-core";

export type LeapResult = { mode: "live" | "dry-run"; email: string; write: LeapWrite; duplicates: number };

export async function recordLeapPurchase(g: ghl.GhlCreds, p: KajabiPurchase & { email: string }, opts: { live: boolean; now?: Date }): Promise<LeapResult> {
  const when = p.purchasedAt ?? opts.now ?? new Date();
  // GHL can hold the same email twice; the oldest contact is the person's own (the one their history is on), as GHL's own
  // duplicate rule keeps.
  const found = await ghl.contactsByEmail(g, p.email);
  const k = found[0];
  const write = planLeapWrite(k ? { id: k.id, tags: k.tags, date: k.fields[LEAP_BUYERS.dateFieldId] ?? null } : null, LEAP_BUYERS.tag, when);
  const result: LeapResult = { mode: opts.live ? "live" : "dry-run", email: p.email, write, duplicates: Math.max(0, found.length - 1) };
  if (!opts.live) return result;

  if (write.action === "create") {
    await ghl.createContact(g, {
      email: p.email, firstName: p.firstName, lastName: p.lastName, name: p.name, source: "Kajabi LEAP purchase",
      tags: [write.tag], fields: { [LEAP_BUYERS.dateFieldId]: write.date },
    });
  } else if (write.action === "update") {
    // The date first: a GHL workflow triggered by the tag then sees the date already filled.
    if (write.setDate) await ghl.setContactFields(g, write.contactId, { [LEAP_BUYERS.dateFieldId]: write.setDate });
    if (write.addTag) await ghl.addTags(g, write.contactId, [write.addTag]);
  }
  return result;
}

/**
 * Posts a failed LEAP write to the alert channel, or to the LEAP channel when no alert channel is set: the buyer's own post is there,
 * so whoever sees the buyer also sees that the tag is missing. A failure that could not be posted is logged. Never throws.
 */
export async function alertLeapFailure(p: KajabiPurchase, error: string) {
  const text = leapWriteFailureText(p, LEAP_BUYERS.tag, error);
  const url = env.slackAlertWebhookUrl() ?? env.slackLeapWebhookUrl();
  if (!url) return console.error(`[kajabi] no Slack webhook for this alert: ${text}`);
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`Slack webhook returned ${res.status}`);
  } catch (err) {
    console.error(`[kajabi] alert not posted (${err instanceof Error ? err.message : String(err)}): ${text}`);
  }
}

// Purchases already posted by this server instance. Kajabi can send a purchase again (a 503 from a failed GHL write invites it), and
// the post must not repeat. The dash keeps no database, so this is per instance: a resend that lands on a fresh instance can post a
// second time, which is the lesser failure than a buyer never posted.
const posted = new Set<string>();

export type LeapAlertResult = { mode: "live" | "dry-run" | "repeat" | "no-webhook"; text: string };

/**
 * Posts a LEAP buyer to #trc-sales-leap-purchase (Tyler 2026-12-14). Only with LEAP_ALERT=live and SLACK_LEAP_WEBHOOK_URL set;
 * otherwise logs the post it would make. Independent of the GHL write: a buyer is posted even when GHL fails. A failed post throws.
 */
export async function postLeapBuyerAlert(p: KajabiPurchase, opts: { live: boolean; webhookUrl: string | null }): Promise<LeapAlertResult> {
  const text = leapAlertText(p);
  const key = leapAlertKey(p);
  if (key !== null && posted.has(key)) return { mode: "repeat", text };
  const mode = await postToLeapChannel(text, opts);
  if (mode !== "live") return { mode, text };
  if (key !== null) posted.add(key);
  if (posted.size > 5000) posted.delete(posted.values().next().value as string);
  return { mode: "live", text };
}

/** Posts what Kajabi sent but we couldn't read to the same channel, where the people watching for buyers will see it. A failed post throws. */
export async function postUnreadableKajabi(body: unknown, opts: { live: boolean; webhookUrl: string | null }): Promise<LeapAlertResult> {
  const text = unreadableAlertText(body);
  return { mode: await postToLeapChannel(text, opts), text };
}

async function postToLeapChannel(text: string, opts: { live: boolean; webhookUrl: string | null }): Promise<"live" | "dry-run" | "no-webhook"> {
  if (!opts.live) return "dry-run";
  if (!opts.webhookUrl) return "no-webhook";
  // Bounded, so a hung Slack can't eat the route's 30 s and cost the GHL write after it.
  const res = await fetch(opts.webhookUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`Slack webhook returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return "live";
}

/** Posts a buyer the #trc-sales-leap-purchase post missed to the alert channel, so it is never lost to a log line. Never throws. */
export async function alertLeapPostFailure(p: KajabiPurchase, error: string) {
  const url = env.slackAlertWebhookUrl();
  if (!url) return;
  const text = `:warning: TRC dashboard: a LEAP buyer could not be posted to #trc-sales-leap-purchase: ${leapAlertText(p)} (${error.slice(0, 300)})`;
  await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(5000) }).catch(() => {});
}
