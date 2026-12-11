// Migration 025 (2026-12-11) on the in-memory store: high ticket by amount, and Shop Pay sales read from GHL's Payment records (not
// from Sales Calls), so a Whop sale whose Sales Call says "Shop Pay" counts once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openStore } from "./store.ts";
import { ghlPaymentRow } from "./ghl-payments.ts";

const at = (s: string) => new Date(s);
const whop = (id: string, email: string, title: string, product: string, usd: number, paid: string) => ({
  id, status: "paid", email, product_id: product, product_title: title, method: "card", created_at: at(paid), paid_at: at(paid), total_usd: usd,
});

test("high ticket by amount; Shop Pay from GHL Payment records; a Sales Call never makes a payment", async () => {
  const store = await openStore(null);
  const { sql } = store;
  try {
    await sql.begin(async (tx) => {
      await tx`insert into trc.whop_payments ${tx([
        whop("w1", "chris@x.com", "Clarity Investment with Coaching", "prod_clarity", 8888, "2026-12-11T09:57:00Z"),   // high ticket by amount
        whop("w2", "dee@x.com", "Clarity Investment with Coaching", "prod_clarity", 500, "2026-12-09T10:00:00Z"),     // an installment of it
        whop("w3", "lupita@x.com", "4M Mastermind", "prod_4m", 7777, "2026-12-08T09:42:00Z"),                         // named by title
        whop("w4", "leap@x.com", "LEAP", "prod_leap", 97, "2026-12-08T10:00:00Z"),                                     // not high ticket
      ])}`;
      await tx`insert into trc.ghl_contacts ${tx([
        { contact_id: "C_JAMIE", email: "Jamie@X.com" }, { contact_id: "C_LUPITA", email: "lupita@x.com" }, { contact_id: "C_ANN", email: "ann@x.com" },
      ])}`;
      // Lupita's Sales Call says Shop Pay (she paid on Whop): before 025 this was a second purchase
      await tx`insert into trc.sales_calls ${tx([
        { id: "sc1", external_id: "a1@x", appointment_id: "a1", contact_id: "C_LUPITA", slot_at: at("2026-12-07T20:00:00Z"), disposition: "closed_won", cash_collected: 7777, payment_terms: "Shop Pay", package: null },
        { id: "sc2", external_id: "a2@x", appointment_id: "a2", contact_id: "C_JAMIE", slot_at: at("2026-12-07T20:00:00Z"), disposition: "closed_won", cash_collected: 9997, payment_terms: "Shop Pay", package: "ignite" },
      ])}`;
      await tx`insert into trc.ghl_payments ${tx([
        ghlPaymentRow({ id: "gp1", properties: { processor: "shopify", type: "paid_in_full", status: "succeeded", amount: 9997, occurred_at: "2026-12-07T23:36:22Z", contact_id: "C_JAMIE", transaction_id: "194202" } }),
        ghlPaymentRow({ id: "gp2", properties: { processor: "whop", type: "paid_in_full", status: "succeeded", amount: 7777, occurred_at: "2026-12-08T09:42:40Z", contact_id: "C_LUPITA", transaction_id: "pay_x" } }),
        ghlPaymentRow({ id: "gp3", properties: { processor: "shopify", type: "deposit", status: "succeeded", amount: "$2,000", occurred_at: "2026-12-09T18:00:00Z", contact_id: "C_ANN", transaction_id: "194300" } }),
        ghlPaymentRow({ id: "gp4", properties: { processor: "shopify", type: "paid_in_full", status: "failed", amount: 9997, occurred_at: "2026-12-09T18:00:00Z", contact_id: "C_ANN", transaction_id: "194301" } }),
      ])}`;
    });
    const pp = await sql<{ id: string; email_key: string; product_group: string; source: string; net_usd: number }[]>`
      select id, email_key, product_group, source, net_usd from trc.paid_payments order by id`;
    const group = Object.fromEntries(pp.map((p) => [p.id, p.product_group]));
    assert.equal(group.w1, "high_ticket");
    assert.equal(group.w2, "high_ticket");          // the product has a $1,000+ payment, so its installments count too
    assert.equal(group.w3, "mastermind");
    assert.equal(group.w4, "other");
    assert.equal(group["ghl_payment:gp1"], "ignite");  // the Sales Call names the package
    assert.equal(group["ghl_payment:gp3"], "high_ticket");
    assert.ok(!("ghl_payment:gp2" in group), "a Whop Payment record is not read: Whop comes from Whop");
    assert.ok(!("ghl_payment:gp4" in group), "a failed payment never counts");
    assert.ok(!pp.some((p) => p.id.startsWith("sales_call:")), "a Sales Call never makes a payment");
    assert.equal(pp.find((p) => p.id === "ghl_payment:gp1")!.email_key, "jamie@x.com");

    const ht = await sql<{ email_key: string; payment_type: string }[]>`
      select email_key, payment_type from trc.purchases where trc.is_high_ticket(product_group) order by email_key`;
    assert.deepEqual(ht.map((h) => h.email_key), ["ann@x.com", "chris@x.com", "dee@x.com", "jamie@x.com", "lupita@x.com"]);  // Lupita once
    assert.equal(ht.find((h) => h.email_key === "ann@x.com")!.payment_type, "payment_plan");   // a deposit: the rest is owed
    assert.equal(ht.find((h) => h.email_key === "jamie@x.com")!.payment_type, "pif");
  } finally {
    await store.close();
  }
});
