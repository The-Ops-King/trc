// TEMPORARY, removed before this branch is finished: the store's rows with nothing in them that names a person, for building /v2
// away from the real data. Every text column is replaced by a salted label unless it is listed as a fixed word below; the same value
// always gets the same label, so the joins still work. Free text is dropped. Only the preview-only route uses this.
import { createHmac } from "node:crypto";
import type { TableDump } from "./store.ts";
import { INTERNAL_EMAIL, isTestOrTeam } from "./people.ts";

type How = "keep" | "id" | "email" | "name" | "phone" | "person" | "slot" | "closer" | "common" | "when" | "drop" | "there" | "calendar" | "source" | "runs" | "product";
/** Text columns by table. One that isn't here becomes a label. */
const HOW: Record<string, Record<string, How>> = {
  appointments: { kind: "keep", appointment_status: "keep", email: "email", meeting_url: "drop" },
  calendars: { name: "calendar", kind: "keep" },
  event_orders: { email: "email", source_name: "product" },
  ghl_contacts: { full_name: "name", email: "email", phone: "phone" },
  ghl_messages: { channel: "keep", direction: "keep", source: "common", status: "common" },
  ghl_payments: { processor: "keep", type: "keep", status: "keep" },
  kpi_targets: { name: "keep" },
  meta_ads: { status: "keep", thumbnail_url: "drop" },
  registrations: { email: "email", full_name: "name", phone: "phone", session_label: "drop", utm_source: "source", utm_medium: "common" },
  sales_calls: { external_id: "slot", closer: "closer", outcome: "keep", disposition: "keep", objection: "common", call_type: "keep", package: "common", pitched: "keep", payment_terms: "there", recording_url: "there" },
  setter_contact_fields: { attendance: "common", last_outcome: "common", next_call_due: "when", setter_session_at: "when", entry_reason: "common", full_name: "name", script_tags: "common" },
  sheet_check_flags: { metric: "keep", kind: "keep" },
  sync_runs: { trigger: "keep", detail: "runs" },
  sync_state: { source: "keep", cursor: "drop" },
  team: { email: "email", name: "name" },
  webinar_attendee_contacts: { person_key: "person", email_key: "email", how: "common", why: "drop" },
  whop_payments: { status: "keep", substatus: "keep", email: "email", product_title: "product", method: "keep", billing_reason: "keep" },
  zoom_attendees: { person_key: "person", email: "email", name: "name" },
  zoom_instances: { zoom_type: "keep", kind: "keep", topic: "drop" },
  welcome_status_writes: { status: "keep", evidence: "drop" },
};
/** Raw logs and lookup scratch the pages never read. */
const LEFT_OUT = new Set(["zoom_events", "ghl_name_lookups", "zoom_unmatched"]);
/** Times, not text. */
const TIME = /^\d{4}-\d\d-\d\d([T ][\d:.]+(Z|[+-]\d\d(:?\d\d)?)?)?$/;
/** The words in a product's name the page's rules look for (config.ts SALES_TRACKER); the rest of the name is a label. */
const PRODUCT_WORDS = /deposit|3[\s-]*day|invincible lender|4M Mastermind \+ 6 Month Ignite|Ignite MLO Academy \+ 4M|ignite|\b4M\b|mastermind|leap/gi;
const WORD = /^[a-z0-9_ .+-]{1,40}$/i;

export function maskRows(dump: TableDump, salt: string): TableDump {
  const hash = (kind: string, v: string) => createHmac("sha256", salt).update(`${kind}:${v}`).digest();
  const letters = (kind: string, v: string, n = 7) => [...hash(kind, v)].slice(0, n).map((b) => String.fromCharCode(97 + (b % 26))).join("");
  const label = (v: string) => `x${hash("id", v).toString("hex").slice(0, 16)}`;
  const word = (w: string) => { const l = letters("word", w.toLowerCase().normalize("NFKD").replace(/[^a-z]/g, "") || w); return l[0]!.toUpperCase() + l.slice(1); };
  const name = (v: string) => `${isTestOrTeam(null, v) ? "Test " : ""}${v.trim().split(/\s+/).map(word).join(" ")}`;
  const email = (v: string) => {
    const e = v.trim().toLowerCase();
    if (!e.includes("@")) return label(v);
    const l = letters("email", e, 14);
    return INTERNAL_EMAIL.test(e) ? `${l}@tiffanyrosecoaching.com` : isTestOrTeam(e, null) ? `test_${l}@masked.invalid` : `${l}@masked.invalid`;
  };
  const phone = (v: string) => { const d = v.replace(/\D/g, "").slice(-10); return `+1${[...hash("phone", d)].slice(0, 10).map((b) => b % 10).join("")}`; };
  const person = (v: string) => (v.startsWith("name:") ? `name:${name(v.slice(5)).toLowerCase()}` : v.includes("@") ? email(v) : label(v));

  const tables: Record<string, string> = {};
  for (const [t, json] of Object.entries(dump.tables)) {
    if (LEFT_OUT.has(t)) { tables[t] = "[]"; continue; }
    const rows = JSON.parse(json) as Array<Record<string, unknown>>;
    const how = HOW[t] ?? {};
    // a value used on fewer than three rows could be about one person, so it isn't shown even in a column of fixed words
    const seen = new Map<string, number>();
    for (const r of rows) for (const [c, v] of Object.entries(r)) for (const x of Array.isArray(v) ? v : [v]) if (typeof x === "string") { const k = `${c}|${x}`; seen.set(k, (seen.get(k) ?? 0) + 1); }
    const common = (c: string, v: string) => ((seen.get(`${c}|${v}`) ?? 0) >= 3 && !v.includes("@") && !/\d{7,}/.test(v) ? v : label(v.trim().toLowerCase().replace(/\s+/g, " ")));
    const one = (c: string, v: string): string | null => {
      const h = how[c];
      if (h === undefined) return TIME.test(v) ? v : label(v.trim());
      switch (h) {
        case "keep": return WORD.test(v) ? v : label(v);
        case "email": return email(v);
        case "name": return name(v);
        case "phone": return phone(v);
        case "person": return person(v);
        case "closer": return word(v).toLowerCase();
        case "slot": { const [a, b] = v.split("@"); const [id, held] = a!.split("#"); return `${label(id!)}${held ? "#held" : ""}${b && TIME.test(b) ? `@${b}` : ""}`; }
        case "common": return common(c, v);
        case "source": return /^(fb|ig|facebook|instagram|meta|google|youtube|tiktok|email|sms|manychat|organic|an|msg)$/i.test(v) ? v : label(v);
        case "when": return /^[\d\s/:.,+TZ-]+([AP]M)?$/i.test(v) ? v : "x";
        case "there": return "masked";
        case "calendar": { const m = /^((?:reschedule |dm )?leap welcome calls?|.*(?:ignite 1-on-1|game changer))(?:\s*-\s*(.+))?/i.exec(v); return m ? `${/ignite|game/i.test(m[1]!) ? "Ignite 1-on-1" : m[1]}${m[2] ? ` - ${m[2].split(/\s+/).map(word).join(" ")}` : ""}` : label(v); }
        case "product": return [...(v.match(PRODUCT_WORDS) ?? []), label(v)].join(" ");
        default: return null;
      }
    };
    tables[t] = JSON.stringify(rows.map((r) => Object.fromEntries(Object.entries(r).map(([c, v]) => {
      if (how[c] === "drop") return [c, typeof v === "string" ? null : v === null ? null : {}];
      if (how[c] === "runs") return [c, v && typeof v === "object" ? Object.fromEntries(Object.entries(v as Record<string, { ok?: boolean; detail?: { complete?: boolean } }>).map(([k, x]) => [k, { ok: x?.ok === true, detail: { complete: x?.detail?.complete !== false } }])) : v];
      if (typeof v === "string") return [c, one(c, v)];
      if (Array.isArray(v)) return [c, v.map((x) => (typeof x === "string" ? one(c, x) : null))];
      if (v && typeof v === "object") return [c, null];
      return [c, v];
    }))));
  }
  return { migrations: dump.migrations, tables };
}
