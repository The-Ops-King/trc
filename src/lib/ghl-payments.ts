// One GHL Payment record (custom_objects.trc_payment, written by the engine for every payment it receives) as a trc.ghl_payments
// row, read the way the engine reads its own records (Backend-in-a-box ghl-metrics.ts paymentOf, D75): a picklist may come back as
// an array, a money field as text ("$1,500") or as MONETORY's { currency, value }, the day is occurred_at else when the record was
// made, and a refund is written as its own record with a negative amount. No "server-only", so the tests can use it.
import type { ObjectRecord } from "./ghl";

const text = (v: unknown): string => {
  const x = Array.isArray(v) ? v[0] : v;
  return x === null || x === undefined ? "" : String(x).trim();
};
const key = (v: unknown) => text(v).toLowerCase().replace(/[\s-]+/g, "_") || null;
export function amountOf(v: unknown): number | null {
  const x = v && typeof v === "object" && !Array.isArray(v) && "value" in v ? (v as { value: unknown }).value : v;
  const s = text(x).replace(/[$,\s]/g, "");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
/** A date-only value is that day at noon Pacific (the dash's day), so it never lands on the day before. */
function when(v: unknown, fallback?: string): Date | null {
  const s = text(v);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T12:00:00-08:00`) : s ? new Date(/^\d+$/.test(s) ? Number(s) : s) : null;
  if (d && !Number.isNaN(d.getTime())) return d;
  const f = fallback ? new Date(fallback) : null;
  return f && !Number.isNaN(f.getTime()) ? f : null;
}

export function ghlPaymentRow(r: ObjectRecord) {
  const p = r.properties ?? {};
  return {
    id: r.id,
    transaction_id: text(p.transaction_id) || null,
    processor: key(p.processor),
    type: key(p.type),
    status: key(p.status),
    amount: amountOf(p.amount),
    occurred_at: when(p.occurred_at, r.createdAt),
    contact_id: text(p.contact_id) || null,
  };
}
