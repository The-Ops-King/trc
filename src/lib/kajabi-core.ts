// Kajabi Leap purchases (Tyler, 2026-12-08). LEAP is TRC's $97/month offer, sold on Kajabi. Until about 11/25 a Zap tagged each
// buyer leap-buyer in GHL and filled the contact field "LEAP Buyer Date"; the Zap stopped and every buyer since was missed (none of
// the 15 Dec 1/3 buyers on Nikki's Kajabi sheet carry either). Kajabi's own purchase webhook now posts here instead (route
// api/webhooks/kajabi/[token]), and leap-buyers.ts writes the same two things the Zap did, so the GHL workflows and the engine that
// read them carry on unchanged.
//
// Pure, for the tests: no "server-only" import.

/** What one Kajabi purchase webhook says, whichever of Kajabi's two payload shapes it came in. */
export type KajabiPurchase = {
  purchaseId: string | null;
  offerId: string | null;
  offerTitle: string | null;
  /** Null when Kajabi sent none: the buyer is still posted, but GHL has nothing to find them by. */
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  name: string | null;
  /** When Kajabi says it was bought; null when the payload has no time (the offer's own webhook), then the time it arrived is used. */
  purchasedAt: Date | null;
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);
const date = (v: unknown): Date | null => {
  const s = str(v);
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
};

/**
 * One purchase from a webhook body, or null when it is not a purchase. A purchase with no buyer email still comes back (email null).
 *
 * Kajabi sends two shapes:
 * - an offer's (or the site's checkout) Purchase webhook: `{ id, offer: { id, title }, member: { email, name, first_name, last_name } }`
 * - a webhook made through the Public API (`purchase` event): JSON:API resources, `[{ type: "purchases", relationships: { offer,
 *   customer } }, { type: "offers", attributes: { title } }, { type: "customers", attributes: { email, name } }]`, bare or under `data`.
 */
export function parseKajabiPurchase(body: unknown): KajabiPurchase | null {
  if (isObj(body) && isObj(body.member)) {
    const m = body.member, o = isObj(body.offer) ? body.offer : {};
    const email = str(m.email)?.toLowerCase() ?? null;
    const tx = isObj(body.payment_transaction) ? body.payment_transaction : {};
    return {
      purchaseId: str(body.id), offerId: str(o.id), offerTitle: str(o.title) ?? str(o.internal_title),
      email, firstName: str(m.first_name), lastName: str(m.last_name), name: str(m.name),
      purchasedAt: date(tx.created_at) ?? date(body.created_at),
    };
  }
  const items = Array.isArray(body) ? body : isObj(body) && Array.isArray(body.data) ? body.data : null;
  if (!items) return null;
  const resources = items.filter(isObj);
  const purchase = resources.find((r) => r.type === "purchases");
  if (!purchase) return null;
  const rel = isObj(purchase.relationships) ? purchase.relationships : {};
  const relId = (k: string) => { const r = rel[k]; return isObj(r) && isObj(r.data) ? str(r.data.id) : null; };
  const find = (type: string, id: string | null) => resources.find((r) => r.type === type && (id === null || str(r.id) === id));
  const offer = find("offers", relId("offer")), customer = find("customers", relId("customer"));
  const oa = offer && isObj(offer.attributes) ? offer.attributes : {};
  const ca = customer && isObj(customer.attributes) ? customer.attributes : {};
  const pa = isObj(purchase.attributes) ? purchase.attributes : {};
  const email = str(ca.email)?.toLowerCase() ?? null;
  const name = str(ca.name);
  const [first, ...rest] = (name ?? "").split(/\s+/).filter(Boolean);
  return {
    purchaseId: str(purchase.id), offerId: relId("offer"), offerTitle: str(oa.title) ?? str(oa.internal_title),
    email, firstName: first ?? null, lastName: rest.length ? rest.join(" ") : null, name,
    purchasedAt: date(pa.created_at),
  };
}

/**
 * Whether the purchase is of LEAP. A configured list of Kajabi offer ids wins (KAJABI_LEAP_OFFER_IDS); without one, any offer whose
 * title says LEAP as a word. Neither is written into the code as an id, so a new LEAP offer counts without a change here.
 */
export function isLeapOffer(p: Pick<KajabiPurchase, "offerId" | "offerTitle">, offerIds: ReadonlyArray<string>): boolean {
  if (offerIds.length) return p.offerId !== null && offerIds.includes(p.offerId);
  return /\bleap\b/i.test(p.offerTitle ?? "");
}

/**
 * The "LEAP Buyer Date" value as the Zap wrote it: M/D/YYYY HH:mm in Pacific time (e.g. "11/25/2026 11:44" for a buyer during the
 * 11 AM PT webinar). A text field in GHL, so the format is what keeps old and new values comparable.
 */
export function leapBuyerDate(d: Date): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles", year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${parts.month}/${parts.day}/${parts.year} ${parts.hour}:${parts.minute}`;
}

/** Compares the URL's token with the configured one in constant time. Kajabi does not sign its webhooks, so the URL is the secret. */
export function tokenOk(expected: string | null, got: string | null): boolean {
  if (!expected || !got) return false;
  const a = new TextEncoder().encode(expected), b = new TextEncoder().encode(got);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/** What to write for one buyer, given their GHL contact as it is (null: GHL has no contact with that email). */
export type LeapWrite =
  | { action: "create"; tag: string; date: string }
  | { action: "update"; contactId: string; addTag: string | null; setDate: string | null }
  | { action: "none"; contactId: string };

/**
 * Add the tag if it is missing; fill the date only if it is empty, so a buyer's first purchase date is never overwritten by a
 * renewal or a second purchase (the field has always meant when they first bought).
 */
export function planLeapWrite(contact: { id: string; tags: string[]; date: string | null } | null, tag: string, when: Date): LeapWrite {
  const d = leapBuyerDate(when);
  if (!contact) return { action: "create", tag, date: d };
  const addTag = contact.tags.some((t) => t.toLowerCase() === tag.toLowerCase()) ? null : tag;
  const setDate = contact.date && contact.date.trim() ? null : d;
  return addTag || setDate ? { action: "update", contactId: contact.id, addTag, setDate } : { action: "none", contactId: contact.id };
}

/**
 * The #trc-sales-leap-purchase post for a LEAP buyer (Tyler 2026-12-14: ":MONEY: New leap buyer: F_name L_name, email", no
 * mentions, every buyer). A purchase with no email says so instead of going unposted. Slack's control characters in the name are escaped so a buyer's name can never ping or format.
 */
export function leapAlertText(p: Pick<KajabiPurchase, "firstName" | "lastName" | "name" | "email">): string {
  const full = [p.firstName, p.lastName].map((s) => (s ?? "").trim()).filter(Boolean).join(" ") || (p.name ?? "").trim() || "(no name)";
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `:moneybag: New leap buyer: ${esc(full)}, ${p.email ? esc(p.email) : "(no email from Kajabi)"}`;
}

/** The key one purchase is posted under, so Kajabi sending the same purchase again does not post twice. Null when
 *  nothing tells it apart (no purchase id, no email): it is then always posted, since two such buyers would share a key. */
export function leapAlertKey(p: Pick<KajabiPurchase, "purchaseId" | "email" | "offerId">): string | null {
  return p.purchaseId ? `purchase:${p.purchaseId}` : p.email === null ? null : `buyer:${p.email}:${p.offerId ?? "?"}`;
}
