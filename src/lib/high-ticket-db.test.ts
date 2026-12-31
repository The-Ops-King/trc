// Migration 025 (2026-12-11) on the in-memory store: high ticket by amount, and Shop Pay sales read from GHL's Payment records (not
// from Sales Calls), so a Whop sale whose Sales Call says "Shop Pay" counts once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openStore } from "./store.ts";
import { ghlPaymentRow } from "./ghl-payments.ts";
import { htPayments, htPurchases } from "./funnel-sql.ts";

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
        { contact_id: "C_BEA", email: "bea@x.com" }, { contact_id: "C_RON", email: "ron@x.com" },
      ])}`;
      // Chris paid Whop as chris@x.com; his GHL contact has another email (12/11)
      await tx`insert into trc.ghl_contacts ${tx({ contact_id: "C_CHRIS", email: "cailes@y.com", full_name: "Chris Ailes" })}`;
      // Lupita's Sales Call says Shop Pay (she paid on Whop): before 025 this was a second purchase
      await tx`insert into trc.sales_calls ${tx([
        { id: "sc1", external_id: "a1@x", appointment_id: "a1", contact_id: "C_LUPITA", slot_at: at("2026-12-07T20:00:00Z"), disposition: "closed_won", cash_collected: 7777, payment_terms: "Shop Pay", package: null },
        { id: "sc2", external_id: "a2@x", appointment_id: "a2", contact_id: "C_JAMIE", slot_at: at("2026-12-07T20:00:00Z"), disposition: "closed_won", cash_collected: 9997, payment_terms: "Shop Pay", package: "ignite" },
        // a later call about another package does not relabel the earlier payment
        { id: "sc3", external_id: "a3@x", appointment_id: "a3", contact_id: "C_JAMIE", slot_at: at("2026-12-20T20:00:00Z"), disposition: "closed_won", cash_collected: 1, payment_terms: "Shop Pay", package: "4m" },
        // Bea's closer closed her: her $500 deposit is high ticket
        { id: "sc4", external_id: "a4@x", appointment_id: "a4", contact_id: "C_BEA", slot_at: at("2026-12-09T17:00:00Z"), disposition: "deposit", cash_collected: 500, payment_terms: "Shop Pay Installments", package: null },
      ])}`;
      await tx`insert into trc.ghl_payments ${tx(([
        ghlPaymentRow({ id: "gp1", properties: { processor: "shopify", type: "paid_in_full", status: "succeeded", amount: 9997, occurred_at: "2026-12-07T23:36:22Z", contact_id: "C_JAMIE", transaction_id: "194202" } }),
        ghlPaymentRow({ id: "gp2", properties: { processor: "whop", type: "paid_in_full", status: "succeeded", amount: 7777, occurred_at: "2026-12-08T09:42:40Z", contact_id: "C_LUPITA", transaction_id: "pay_x" } }),
        ghlPaymentRow({ id: "gp3", properties: { processor: "shopify", type: "deposit", status: "succeeded", amount: "$2,000", occurred_at: "2026-12-09T18:00:00Z", contact_id: "C_ANN", transaction_id: "194300" } }),
        ghlPaymentRow({ id: "gp4", properties: { processor: "shopify", type: "paid_in_full", status: "failed", amount: 9997, occurred_at: "2026-12-09T18:00:00Z", contact_id: "C_ANN", transaction_id: "194301" } }),
        ghlPaymentRow({ id: "gp5", properties: { processor: ["shopify"], type: ["deposit"], status: ["succeeded"], amount: { currency: "USD", value: 500 }, occurred_at: "2026-12-09", contact_id: "C_BEA", transaction_id: "194400" } }),
        // Ron paid $9,997 and was refunded in full (the refund is its own record, negative): he no longer counts
        ghlPaymentRow({ id: "gp6", properties: { processor: "shopify", type: "Paid In Full", status: "succeeded", amount: "9997", occurred_at: "2026-12-05T18:00:00Z", contact_id: "C_RON", transaction_id: "194500" } }),
        ghlPaymentRow({ id: "gp7", properties: { processor: "shopify", type: "refund", status: "refunded", amount: -9997, occurred_at: "2026-12-06T18:00:00Z", contact_id: "C_RON", transaction_id: "r194500" } }),
        // a relay under another processor name is not read (it could be a Whop payment)
        ghlPaymentRow({ id: "gp8", properties: { processor: "zapier", type: "paid_in_full", status: "succeeded", amount: 7777, occurred_at: "2026-12-08T09:42:40Z", contact_id: "C_LUPITA", transaction_id: "z1" } }),
        // the engine linked Chris's Whop payment to his contact
        ghlPaymentRow({ id: "gp10", properties: { processor: "whop", type: "paid_in_full", status: "succeeded", amount: 8888, occurred_at: "2026-12-11T09:57:00Z", contact_id: "C_CHRIS", transaction_id: "w1" } }),
        // a team member's test order (flagged by the sync) is not read
        { ...ghlPaymentRow({ id: "gp9", properties: { processor: "shopify", type: "paid_in_full", status: "succeeded", amount: 9997, occurred_at: "2026-12-08T09:42:40Z", contact_id: "C_ANN", transaction_id: "t1" } }), excluded: true },
      ] as Array<ReturnType<typeof ghlPaymentRow> & { excluded?: boolean }>).map((r) => ({ excluded: false, ...r })))}`;   // every row names every column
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
    assert.equal(group["ghl_payment:gp5"], "high_ticket");   // under $1,000, but a closer closed her
    assert.ok(!("ghl_payment:gp6" in group), "a payment refunded in full no longer counts");
    assert.ok(!("ghl_payment:gp8" in group) && !("ghl_payment:gp9" in group), "no relay, no team test order");
    const bea = await sql<{ method: string; paid_at: Date }[]>`select method, paid_at from trc.paid_payments where id = 'ghl_payment:gp5'`;
    assert.equal(bea[0]!.method, "shop_pay_installments");
    assert.equal(bea[0]!.paid_at.toISOString(), "2026-12-09T20:00:00.000Z");   // a date-only day is noon Pacific

    const ht = await sql<{ email_key: string; payment_type: string }[]>`
      select email_key, payment_type from trc.purchases where trc.is_high_ticket(product_group) order by email_key`;
    assert.deepEqual(ht.map((h) => h.email_key), ["ann@x.com", "bea@x.com", "chris@x.com", "dee@x.com", "jamie@x.com", "lupita@x.com"]);  // Lupita once
    assert.equal(ht.find((h) => h.email_key === "ann@x.com")!.payment_type, "payment_plan");   // a deposit: the rest is owed
    assert.equal(ht.find((h) => h.email_key === "jamie@x.com")!.payment_type, "pif");

    // a Whop buyer is the contact the engine linked their payment to, even when Whop has another email: name and GHL link
    const from = at("2026-12-01T00:00:00Z"), to = at("2026-12-31T00:00:00Z");
    const chrisBuy = (await htPurchases(sql, from, to, null)).find((b) => b.email_key === "chris@x.com");
    assert.equal(chrisBuy?.contact_id, "C_CHRIS");
    assert.equal(chrisBuy?.name, "Chris Ailes");
    const chrisPay = (await htPayments(sql, from, to)).find((p) => p.email_key === "chris@x.com");
    assert.equal(chrisPay?.contact_id, "C_CHRIS");
  } finally {
    await store.close();
  }
});

test("migration 026: Tiffany's Stripe sales count as their own source; a Stripe refund comes off Stripe only (James 12/18)", async () => {
  const store = await openStore(null);
  const { sql } = store;
  try {
    await sql.begin(async (tx) => {
      await tx`insert into trc.ghl_contacts ${tx([{ contact_id: "C_ABBY", email: "abby@x.com" }, { contact_id: "C_OJ", email: "oj@x.com" }])}`;
      await tx`insert into trc.ghl_payments ${tx(([
        ghlPaymentRow({ id: "s1", properties: { processor: "stripe", type: "paid_in_full", status: "succeeded", amount: 12000, occurred_at: "2026-12-17T21:30:00Z", contact_id: "C_ABBY", transaction_id: "ch_abby" } }),
        ghlPaymentRow({ id: "s2", properties: { processor: "stripe", type: "deposit", status: "succeeded", amount: 2000, occurred_at: "2026-12-17T20:30:00Z", contact_id: "C_OJ", transaction_id: "ch_oj" } }),
        ghlPaymentRow({ id: "s3", properties: { processor: "shopify", type: "refund", status: "refunded", amount: -2000, occurred_at: "2026-12-18T20:30:00Z", contact_id: "C_OJ", transaction_id: "r_oj" } }),
      ]).map((r) => ({ ...r })))}`;
    });
    const rows = await sql<Array<{ id: string; source: string; method: string; net_usd: string; product_group: string }>>`
      select id, source, method, net_usd, product_group from trc.paid_payments where id like 'ghl_payment:s%' order by id`;
    assert.deepEqual(rows.map((r) => [r.id, r.source, r.method, Number(r.net_usd)]), [
      ["ghl_payment:s1", "stripe", "stripe", 12000],
      ["ghl_payment:s2", "stripe", "stripe", 2000],          // a Shopify refund never comes off a Stripe payment
    ]);
    assert.equal(rows[0]!.product_group, "high_ticket");
    const types = await sql<Array<{ email_key: string; payment_type: string }>>`select email_key, payment_type from trc.purchases where email_key in ('abby@x.com', 'oj@x.com') order by email_key`;
    assert.deepEqual(types.map((t) => [t.email_key, t.payment_type]), [["abby@x.com", "pif"], ["oj@x.com", "payment_plan"]]);   // a Stripe deposit leaves a balance due
  } finally { await store.close?.(); }
});

test("a financed Whop sale counts on the day it was accepted, while it clears too, and comes off if it fails (Tyler 2026-12-31)", async () => {
  const store = await openStore(null);
  const { sql } = store;
  try {
    const row = (id: string, method: string, status: string, substatus: string, created: string, paid: string | null) => ({
      id, status, substatus, email: `${id}@x.com`, product_id: "prod_4m", product_title: "4M-MASTERMIND", method, created_at: at(created), paid_at: paid ? at(paid) : null, total_usd: 9997 });
    await sql`insert into trc.whop_payments ${sql([
      row("royal", "claritypay", "paid", "succeeded", "2026-12-31T00:04:25Z", "2026-12-31T09:34:00Z"),    // accepted Dec 30, 4 PM Pacific; cleared Dec 31
      row("clearing", "claritypay", "open", "pending", "2027-01-01T01:00:00Z", null),                     // accepted Dec 31, not cleared
      row("unsaid", "claritypay", "open", "pending", "2027-01-01T01:00:00Z", null),                       // no Payment record: not counted yet
      row("refused", "claritypay", "open", "pending", "2027-01-01T01:00:00Z", null),                      // its record turned failed
      row("whopno", "claritypay", "open", "failed", "2027-01-01T01:00:00Z", null),                        // Whop says failed before GHL does
      row("card", "card", "paid", "succeeded", "2026-12-31T00:04:25Z", "2026-12-31T09:34:00Z"),           // not financed: Whop's own date stands
      row("early", "splitit", "paid", "succeeded", "2026-12-20T20:00:00Z", "2026-12-21T09:00:00Z"),       // a record dated before its checkout
      row("late", "splitit", "paid", "succeeded", "2026-12-20T20:00:00Z", "2026-12-21T09:00:00Z"),        // a record dated after it was paid
    ])}`;
    const gp = (tx: string, status: string, on: string) => ({ ...ghlPaymentRow({ id: `g-${tx}`, properties: { processor: "whop", type: "paid_in_full", status, amount: status === "failed" ? 0 : 9997, occurred_at: on, contact_id: `C_${tx}`, transaction_id: tx } }) });
    await sql`insert into trc.ghl_payments ${sql([
      gp("royal", "succeeded", "2026-12-31T00:04:25Z"), gp("clearing", "succeeded", "2027-01-01T01:00:00Z"), gp("refused", "failed", "2027-01-01T01:00:00Z"),
      gp("whopno", "succeeded", "2027-01-01T01:00:00Z"), gp("card", "succeeded", "2026-12-31T00:04:25Z"), gp("early", "succeeded", "2026-11-01T00:00:00Z"), gp("late", "succeeded", "2027-01-05T00:00:00Z"),
    ])}`;
    const got = Object.fromEntries((await sql<{ id: string; paid_at: Date }[]>`select id, paid_at from trc.paid_payments`).map((p) => [p.id, p.paid_at.toISOString()]));
    assert.deepEqual(got, {
      royal: "2026-12-31T00:04:25.000Z", clearing: "2027-01-01T01:00:00.000Z", card: "2026-12-31T09:34:00.000Z",
      early: "2026-12-20T20:00:00.000Z", late: "2026-12-21T09:00:00.000Z",
    });
    const first = await sql<{ first_paid_at: Date }[]>`select first_paid_at from trc.purchases where email_key = 'royal@x.com'`;
    assert.equal(first[0]!.first_paid_at.toISOString(), "2026-12-31T00:04:25.000Z");
  } finally {
    await store.close();
  }
});
