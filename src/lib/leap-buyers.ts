// Writes a Kajabi LEAP buyer to GHL (kajabi-core.ts decides what): the leap-buyer tag and "LEAP Buyer Date", on the buyer's
// contact found by email, or a new contact when GHL has none. Only with LEAP_BUYERS=live; otherwise a dry run that logs the write
// it would make. A failed write alerts (the sync alert channel) so a buyer is never missed in silence again, which is how the Zap
// that did this before failed.
import "server-only";
import * as ghl from "./ghl";
import { env } from "./env";
import { LEAP_BUYERS } from "./config";
import { planLeapWrite, type KajabiPurchase, type LeapWrite } from "./kajabi-core";

export type LeapResult = { mode: "live" | "dry-run"; email: string; write: LeapWrite; duplicates: number };

export async function recordLeapPurchase(g: ghl.GhlCreds, p: KajabiPurchase, opts: { live: boolean; now?: Date }): Promise<LeapResult> {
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

/** Posts a failed LEAP write to the alert channel. Never throws. */
export async function alertLeapFailure(p: KajabiPurchase, error: string) {
  const url = env.slackAlertWebhookUrl();
  if (!url) return;
  const text = `:warning: TRC dashboard: a Kajabi LEAP purchase could not be written to GHL (${p.email}, offer "${p.offerTitle ?? p.offerId ?? "?"}"). `
    + `They need the ${LEAP_BUYERS.tag} tag and LEAP Buyer Date by hand. Error: ${error.slice(0, 300)}`;
  await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) }).catch(() => {});
}
