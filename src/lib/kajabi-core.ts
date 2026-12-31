// Kajabi Leap purchases (Tyler, 2026-12-08). LEAP is TRC's $97/month offer, sold on Kajabi. Until about 11/25 a Zap tagged each
// buyer leap-buyer in GHL and filled the contact field "LEAP Buyer Date"; the Zap stopped and every buyer since was missed (none of
// the 15 Dec 1/3 buyers on Nikki's Kajabi sheet carry either). Kajabi's own purchase webhook now posts here instead (route
// api/webhooks/kajabi/[token]), and leap-buyers.ts writes the same two things the Zap did, so the GHL workflows and the engine that
// read them carry on unchanged.
//
// Pure, for the tests: no "server-only" import.

const slackEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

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
 * Kajabi's live webhook wraps the purchase: `{ id, event, payload }`, where id is the delivery's own (never the purchase's). The
 * first 13 live purchases (12/30) were all lost because only the bare shapes below were read. An event that isn't a purchase (e.g.
 * payment_succeeded, which also fires on renewals) is not read as one. The purchase itself comes in two shapes:
 * - an offer's (or the site's checkout) Purchase webhook: `{ id, offer: { id, title }, member: { email, name, first_name, last_name } }`
 * - a webhook made through the Public API (`purchase` event): JSON:API resources, `[{ type: "purchases", relationships: { offer,
 *   customer } }, { type: "offers", attributes: { title } }, { type: "customers", attributes: { email, name } }]`, bare or under `data`.
 */
export function parseKajabiPurchase(body: unknown): KajabiPurchase | null {
  const w = kajabiEnvelope(body);
  if (w) return /purchase/i.test(w.event) ? parseKajabiPurchase(w.payload) : null;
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
  // Kajabi's sample has `offer: {data: {}}`, its schema `offers: {data: [{}]}`: either is read.
  const relId = (k: string) => {
    const r = rel[k] ?? rel[`${k}s`], d = isObj(r) ? (Array.isArray(r.data) ? r.data[0] : r.data) : null;
    return isObj(d) ? str(d.id) : null;
  };
  const find = (type: string, id: string | null) => resources.find((r) => r.type === type && (id === null || str(r.id) === id));
  const offer = find("offers", relId("offer")), customer = find("customers", relId("customer"));
  const oa = offer && isObj(offer.attributes) ? offer.attributes : {};
  const ca = customer && isObj(customer.attributes) ? customer.attributes : {};
  const pa = isObj(purchase.attributes) ? purchase.attributes : {};
  const email = str(ca.email)?.toLowerCase() ?? null;
  const name = str(ca.name);
  const [first, ...rest] = (name ?? "").split(/\s+/).filter(Boolean);
  return {
    purchaseId: str(purchase.id), offerId: relId("offer") ?? (offer ? str(offer.id) : null), offerTitle: str(oa.title) ?? str(oa.internal_title),
    email, firstName: first ?? null, lastName: rest.length ? rest.join(" ") : null, name,
    purchasedAt: date(pa.created_at),
  };
}

/** The wrapper Kajabi's live webhooks put around what they send, or null when the body isn't wrapped. */
function kajabiEnvelope(body: unknown): { event: string; payload: unknown } | null {
  if (!isObj(body) || !("payload" in body)) return null;
  return { event: str(body.event) ?? "", payload: body.payload };
}

/**
 * What an unreadable body looked like, for the log: event, resource types and field names only, never values (a body can carry a
 * buyer's name, address and phone).
 */
export function kajabiShape(body: unknown): string {
  const one = (v: unknown): string => {
    if (Array.isArray(v)) return `[${v.map(one).join("; ")}]`;
    if (!isObj(v)) return typeof v;
    const attrs = isObj(v.attributes) ? ` attributes(${Object.keys(v.attributes).join(",")})` : "";
    return `${typeof v.type === "string" ? `${v.type} ` : ""}{${Object.keys(v).join(",")}}${attrs}`;
  };
  const w = kajabiEnvelope(body);
  return w ? `event "${w.event}" payload ${one(w.payload)}` : one(body);
}

/**
 * The post for a body from Kajabi that could not be read as a purchase, so a buyer is never lost to a log line again. It names whoever
 * the body names, wherever they are in it, so someone can look them up in Kajabi.
 */
export function unreadableAlertText(body: unknown): string {
  const found: { name: string | null; email: string | null } = { name: null, email: null };
  const walk = (v: unknown, depth: number) => {
    if (depth > 6 || found.email) return;
    if (Array.isArray(v)) { v.forEach((x) => walk(x, depth + 1)); return; }
    if (!isObj(v)) return;
    const e = str(v.email);
    if (e) { found.email = e.toLowerCase(); found.name = str(v.name) ?? ([str(v.first_name), str(v.last_name)].filter(Boolean).join(" ") || null); return; }
    Object.values(v).forEach((x) => walk(x, depth + 1));
  };
  walk(body, 0);
  const who = [found.name, found.email].filter((s): s is string => !!s).map(slackEscape).join(", ") || "no name or email in it";
  const event = kajabiEnvelope(body)?.event || "no event name";
  return `:warning: Kajabi sent something we couldn't read as a purchase (${slackEscape(event)}): ${who}. Check Kajabi to see if it's a Leap buyer.`;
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
  return `:moneybag: New leap buyer: ${slackEscape(full)}, ${p.email ? slackEscape(p.email) : "(no email from Kajabi)"}`;
}

/** The post for a LEAP buyer GHL would not take: who, and what to add by hand. */
export function leapWriteFailureText(p: Pick<KajabiPurchase, "firstName" | "lastName" | "name" | "email">, tag: string, error: string): string {
  const full = [p.firstName, p.lastName].map((s) => (s ?? "").trim()).filter(Boolean).join(" ") || (p.name ?? "").trim() || "(no name)";
  return `:warning: Leap buyer not tagged in GHL: ${slackEscape(full)}, ${p.email ? slackEscape(p.email) : "(no email from Kajabi)"}. `
    + `Add the ${tag} tag and LEAP Buyer Date by hand. Error: ${slackEscape(error.slice(0, 300))}`;
}

/** The key one purchase is posted under, so Kajabi sending the same purchase again does not post twice. Null when
 *  nothing tells it apart (no purchase id, no email): it is then always posted, since two such buyers would share a key. */
export function leapAlertKey(p: Pick<KajabiPurchase, "purchaseId" | "email" | "offerId">): string | null {
  return p.purchaseId ? `purchase:${p.purchaseId}` : p.email === null ? null : `buyer:${p.email}:${p.offerId ?? "?"}`;
}
