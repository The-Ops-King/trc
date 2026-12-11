// One GHL Payment record (custom_objects.trc_payment, written by the engine) as a trc.ghl_payments row. No "server-only", so the tests
// can use it.
import type { ObjectRecord } from "./ghl";

const str = (v: unknown) => (v === null || v === undefined || v === "" ? null : String(v));
const num = (v: unknown) => { const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/[$,]/g, "")); return Number.isFinite(n) && String(v ?? "") !== "" ? n : null; };
const when = (v: unknown) => { if (v === null || v === undefined || v === "") return null; const d = new Date(typeof v === "number" ? v : String(v)); return Number.isNaN(d.getTime()) ? null : d; };

export function ghlPaymentRow(r: ObjectRecord) {
  const p = r.properties ?? {};
  return {
    id: r.id,
    transaction_id: str(p.transaction_id),
    processor: str(p.processor)?.toLowerCase() ?? null,
    type: str(Array.isArray(p.type) ? p.type[0] : p.type)?.toLowerCase() ?? null,
    status: str(Array.isArray(p.status) ? p.status[0] : p.status)?.toLowerCase() ?? null,
    amount: num(p.amount),
    occurred_at: when(p.occurred_at),
    contact_id: str(p.contact_id),
  };
}

