import { test } from "node:test";
import assert from "node:assert/strict";
import { isLeapOffer, leapBuyerDate, parseKajabiPurchase, planLeapWrite, tokenOk } from "./kajabi-core.ts";

test("offer Purchase webhook shape: buyer, offer and no time", () => {
  const p = parseKajabiPurchase({
    id: 991, offer: { id: 2149562833, title: "LEAP Membership" },
    member: { id: 5, email: " Buyer@Example.com ", name: "Ann Buyer", first_name: "Ann", last_name: "Buyer" },
  });
  assert.deepEqual(p, {
    purchaseId: "991", offerId: "2149562833", offerTitle: "LEAP Membership", email: "buyer@example.com",
    firstName: "Ann", lastName: "Buyer", name: "Ann Buyer", purchasedAt: null,
  });
});

test("Public API purchase event shape (Kajabi's sample), bare or under data", () => {
  const resources = [
    { id: "7", type: "purchases", attributes: { amount_in_cents: 9700, created_at: "2026-12-03T19:44:10.000Z" },
      relationships: { customer: { data: { id: "3", type: "customers" } }, offer: { data: { id: "9", type: "offers" } }, products: { data: [] } } },
    { id: "9", type: "offers", attributes: { title: "LEAP" } },
    { id: "3", type: "customers", attributes: { name: "Jo Van Dyke", email: "JO@x.com" } },
  ];
  for (const body of [resources, { data: resources }]) {
    const p = parseKajabiPurchase(body)!;
    assert.equal(p.email, "jo@x.com");
    assert.equal(p.offerId, "9");
    assert.equal(p.offerTitle, "LEAP");
    assert.equal(p.firstName, "Jo");
    assert.equal(p.lastName, "Van Dyke");
    assert.equal(p.purchasedAt?.toISOString(), "2026-12-03T19:44:10.000Z");
  }
});

test("a purchase with no email is still a purchase, in both shapes", () => {
  const a = parseKajabiPurchase({ id: 1, offer: { id: 9, title: "LEAP" }, member: { name: "Ann Buyer", email: " " } })!;
  assert.equal(a.email, null);
  assert.equal(a.offerId, "9");
  assert.equal(a.name, "Ann Buyer");
  const b = parseKajabiPurchase([
    { id: "7", type: "purchases", relationships: { customer: { data: { id: "3" } }, offer: { data: { id: "9" } } } },
    { id: "3", type: "customers", attributes: { name: "Jo Van Dyke" } },
  ])!;
  assert.equal(b.email, null);
  assert.equal(b.offerId, "9");
});

test("Kajabi's live wrapper {id, event, payload}: both purchase shapes are read, the delivery id is not the purchase id", () => {
  const resources = [
    { id: "7", type: "purchases", attributes: { created_at: "2026-12-30T17:43:08.000Z" }, relationships: { customer: { data: { id: "3" } }, offer: { data: { id: "2149562833" } } } },
    { id: "2149562833", type: "offers", attributes: { title: "L.E.A.P - Lender Empowerment and Progress" } },
    { id: "3", type: "customers", attributes: { name: "Jo Van Dyke", email: "JO@x.com" } },
  ];
  const flat = { id: 7, offer: { id: 2149562833, title: "L.E.A.P" }, member: { email: "jo@x.com", first_name: "Jo", last_name: "Van Dyke" } };
  for (const payload of [resources, flat]) {
    const p = parseKajabiPurchase({ id: "6f1c2a4e-delivery", event: "purchase", payload })!;
    assert.equal(p.purchaseId, "7");
    assert.equal(p.email, "jo@x.com");
    assert.equal(p.offerId, "2149562833");
    assert.equal(p.lastName, "Van Dyke");
    assert.equal(isLeapOffer(p, ["2149562833"]), true);
  }
  assert.equal(parseKajabiPurchase({ id: "d", event: "payment_succeeded", payload: flat }), null);   // fires on renewals too
  assert.equal(parseKajabiPurchase({ id: "d", event: "purchase", payload: null }), null);
});

test("an unreadable body: the post names the buyer, the log has no values", async () => {
  const { unreadableAlertText, kajabiShape } = await import("./kajabi-core.ts");
  const body = { id: "d", event: "order_created", payload: [{ id: "1", type: "orders", attributes: { order_number: "88" } }, { id: "3", type: "customers", attributes: { name: "Jo <b>", email: "Jo@x.com" } }] };
  assert.equal(unreadableAlertText(body), ":warning: Kajabi sent something we couldn't read as a purchase (order_created): Jo &lt;b&gt;, jo@x.com. Check Kajabi to see if it's a Leap buyer.");
  assert.match(unreadableAlertText({ a: 1 }), /no event name\): no name or email in it/);
  const shape = kajabiShape(body);
  assert.match(shape, /event "order_created" payload \[orders \{id,type,attributes\} attributes\(order_number\)/);
  assert.doesNotMatch(shape, /jo@x|88/i);
});

test("not a purchase: null", () => {
  assert.equal(parseKajabiPurchase([{ type: "contacts", attributes: { email: "a@b.c" } }]), null);
  assert.equal(parseKajabiPurchase("nope"), null);
  assert.equal(parseKajabiPurchase(null), null);
});

test("LEAP offer: configured ids win, else LEAP as a word in the title", () => {
  assert.equal(isLeapOffer({ offerId: "1", offerTitle: "LEAP Membership" }, []), true);
  assert.equal(isLeapOffer({ offerId: "1", offerTitle: "Leap - $97/mo" }, []), true);
  assert.equal(isLeapOffer({ offerId: "1", offerTitle: "Leapfrog Course" }, []), false);
  assert.equal(isLeapOffer({ offerId: "1", offerTitle: "Ignite" }, []), false);
  assert.equal(isLeapOffer({ offerId: "2", offerTitle: "LEAP" }, ["1"]), false);
  assert.equal(isLeapOffer({ offerId: "1", offerTitle: "Anything" }, ["1"]), true);
});

test("LEAP Buyer Date: the Zap's format, Pacific time", () => {
  assert.equal(leapBuyerDate(new Date("2026-11-25T19:44:00Z")), "11/25/2026 11:44");   // PST
  assert.equal(leapBuyerDate(new Date("2026-12-01T17:05:00Z")), "12/1/2026 09:05");
  assert.equal(leapBuyerDate(new Date("2026-07-01T16:00:00Z")), "7/1/2026 09:00");     // PDT
});

test("plan: create, add only what is missing, never overwrite a first purchase date", () => {
  const at = new Date("2026-12-03T19:44:00Z");
  assert.deepEqual(planLeapWrite(null, "leap-buyer", at), { action: "create", tag: "leap-buyer", date: "12/3/2026 11:44" });
  assert.deepEqual(planLeapWrite({ id: "c", tags: ["attended"], date: null }, "leap-buyer", at),
    { action: "update", contactId: "c", addTag: "leap-buyer", setDate: "12/3/2026 11:44" });
  assert.deepEqual(planLeapWrite({ id: "c", tags: ["Leap-Buyer"], date: "" }, "leap-buyer", at),
    { action: "update", contactId: "c", addTag: null, setDate: "12/3/2026 11:44" });
  assert.deepEqual(planLeapWrite({ id: "c", tags: [], date: "6/25/2026 11:46" }, "leap-buyer", at),
    { action: "update", contactId: "c", addTag: "leap-buyer", setDate: null });
  assert.deepEqual(planLeapWrite({ id: "c", tags: ["leap-buyer"], date: "6/25/2026 11:46" }, "leap-buyer", at), { action: "none", contactId: "c" });
});

test("token: exact match only", () => {
  assert.equal(tokenOk("abc123", "abc123"), true);
  assert.equal(tokenOk("abc123", "abc124"), false);
  assert.equal(tokenOk("abc123", "abc1234"), false);
  assert.equal(tokenOk(null, "abc"), false);
  assert.equal(tokenOk("abc", null), false);
});

test("buyer alert text: Tyler's format, names escaped, fallbacks", async () => {
  const { leapAlertText, leapAlertKey } = await import("./kajabi-core.ts");
  assert.equal(leapAlertText({ firstName: "Ann", lastName: "Buyer", name: "x", email: "ann@x.com" }), ":moneybag: New leap buyer: Ann Buyer, ann@x.com");
  assert.equal(leapAlertText({ firstName: null, lastName: null, name: "Jo Van Dyke", email: "jo@x.com" }), ":moneybag: New leap buyer: Jo Van Dyke, jo@x.com");
  assert.equal(leapAlertText({ firstName: " ", lastName: null, name: null, email: "a@x.com" }), ":moneybag: New leap buyer: (no name), a@x.com");
  assert.equal(leapAlertText({ firstName: "<!channel>", lastName: "&", name: null, email: "a@x.com" }), ":moneybag: New leap buyer: &lt;!channel&gt; &amp;, a@x.com");
  assert.equal(leapAlertText({ firstName: "Ann", lastName: "Buyer", name: null, email: null }), ":moneybag: New leap buyer: Ann Buyer, (no email from Kajabi)");
  assert.equal(leapAlertKey({ purchaseId: "991", email: null, offerId: "9" }), "purchase:991");
  assert.equal(leapAlertKey({ purchaseId: null, email: null, offerId: "9" }), null);
  assert.equal(leapAlertKey({ purchaseId: "991", email: "a@x.com", offerId: "9" }), "purchase:991");
  assert.equal(leapAlertKey({ purchaseId: null, email: "a@x.com", offerId: "9" }), "buyer:a@x.com:9");
});

test("a buyer GHL would not take is named, with what to add by hand", async () => {
  const { leapWriteFailureText } = await import("./kajabi-core.ts");
  const t = leapWriteFailureText({ firstName: "Ann", lastName: "<!channel>", name: null, email: "ann@x.com" }, "leap-buyer", "GHL 500 <b>");
  assert.equal(t, ":warning: Leap buyer not tagged in GHL: Ann &lt;!channel&gt;, ann@x.com. Add the leap-buyer tag and LEAP Buyer Date by hand. Error: GHL 500 &lt;b&gt;");
});
