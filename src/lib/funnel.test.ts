import { test } from "node:test";
import assert from "node:assert/strict";
import { attendedPeople, buyersFromCalls, cashByPerson, funnelFromRows, type HtPayment, type HtPurchase, type WelcomeCall } from "./funnel.ts";

const call = (o: Partial<WelcomeCall>): WelcomeCall => ({ id: "a", email_key: "a@x.com", contact_id: null, name: null, start_at: new Date("2026-11-05T17:00Z"),
  attended: true, host_user_id: null, bought_group: null, bought_at: null, bought_cash: null, ...o });
const buy = (o: Partial<HtPurchase>): HtPurchase => ({ email_key: "a@x.com", contact_id: null, name: null, product_group: "ignite",
  first_paid_at: new Date("2026-11-06T00:00Z"), cash_usd: 5000, payment_type: "pif", shop_pay: false, stripe: false, call_at: null, call_host_user_id: null, ...o });
const pay = (o: Partial<HtPayment>): HtPayment => ({ id: "p", email_key: "a@x.com", contact_id: null, name: null, product_group: "ignite",
  paid_at: new Date("2026-11-06T00:00Z"), net_usd: 0, source: "whop", method: "card", payment_type: "pif", closer: null, call_at: null, ...o });

test("funnel: each person once, a call with no email nowhere, the popups' rows are the cards' counts", () => {
  const calls = [
    call({ id: "1", email_key: "ann", attended: true, start_at: new Date("2026-11-07T17:00Z") }),
    call({ id: "2", email_key: "ann", attended: true, start_at: new Date("2026-11-05T17:00Z"), name: "Ann", bought_group: "ignite", bought_at: new Date("2026-11-06T00:00Z"), bought_cash: 5000 }),
    call({ id: "3", email_key: "bo", attended: false }),
    call({ id: "4", email_key: "cy", attended: null }),
    call({ id: "5", email_key: null, attended: true }),
  ];
  const purchases = [
    buy({ email_key: "ann", call_at: new Date("2026-11-05T17:00Z") }),
    buy({ email_key: "ann", product_group: "mastermind", payment_type: "payment_plan", call_at: new Date("2026-11-05T17:00Z"), first_paid_at: new Date("2026-11-09T00:00Z") }),
    buy({ email_key: "hal", payment_type: "third_party_financing" }),
  ];
  const payments = [pay({ net_usd: 0.1 }), pay({ net_usd: 0.2 }), pay({ net_usd: 2999.7 })];
  const f = funnelFromRows({ calls, purchases, payments });
  assert.deepEqual(f, { onb_booked: 3, onb_attended: 1, onb_unknown: 1, ht_buyers: 2, ht_after_onb_attended: 1, ht_cash: 3000,
    ht_purchases: 3, ht_pif: 1, ht_financing: 1, ht_plan: 1 });
  const [ann] = attendedPeople(calls);
  assert.equal(ann!.calls[0]!.id, "2");                 // earliest first
  assert.equal(ann!.name, "Ann");
  assert.deepEqual(ann!.bought, { group: "ignite", at: new Date("2026-11-06T00:00Z"), cash: 5000 });
  const [b] = buyersFromCalls(purchases);
  assert.equal(b!.purchases.length, 2);
  assert.equal(b!.cash, 10000);
  assert.deepEqual(funnelFromRows({ calls: [], purchases: [], payments: [] }), { onb_booked: 0, onb_attended: 0, onb_unknown: 0, ht_buyers: 0,
    ht_after_onb_attended: 0, ht_cash: 0, ht_purchases: 0, ht_pif: 0, ht_financing: 0, ht_plan: 0 });
});

test("cashByPerson: one row per buyer, adds up to ht_cash, refunded-to-zero buyers left out, largest first", () => {
  const payments = [
    pay({ id: "1", email_key: "jin", name: "Jin Yu", net_usd: 9997 }),
    pay({ id: "2", email_key: "amy", contact_id: "c1", net_usd: 2000 }),
    pay({ id: "3", email_key: "amy", name: "Amy", net_usd: 3000 }),
    pay({ id: "4", email_key: "ref", name: "Refunded", net_usd: 500 }),
    pay({ id: "5", email_key: "ref", name: "Refunded", net_usd: -500 }),
  ];
  const people = cashByPerson(payments);
  assert.deepEqual(people.map((p) => [p.name, p.cash, p.contact_id]), [["Jin Yu", 9997, null], ["Amy", 5000, "c1"]]);
  assert.equal(people.reduce((a, p) => a + p.cash, 0), funnelFromRows({ calls: [], purchases: [], payments }).ht_cash);
});
