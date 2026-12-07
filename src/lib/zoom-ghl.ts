// Zoom events in GHL (see zoom-ghl-core.ts): making the object, saving one event, reading them back, and copying the events the
// webhook kept in Supabase before 2026-12-07. Needs the PIT scopes objects/schema.readonly + .write and objects/record.readonly
// + .write.
import "server-only";
import type { GhlCreds } from "./ghl";
import { fetchJson, HttpError } from "./http";
import { eventKey, fromRecord, toProperties, ZOOM_OBJECT, ZOOM_OBJECT_KEY, type ZoomEventRow } from "./zoom-ghl-core";

const BASE = "https://services.leadconnectorhq.com";
const headers = (c: GhlCreds) => ({ Authorization: `Bearer ${c.token}`, Version: "2021-07-28", "Content-Type": "application/json" });

let ensured = false;

/**
 * Makes the object and any of its fields that are missing; never renames, changes or deletes anything. Once per server once it is
 * all there. Says what it made.
 */
export async function ensureZoomObject(c: GhlCreds): Promise<{ created: boolean; fieldsAdded: string[] }> {
  if (ensured) return { created: false, fieldsAdded: [] };
  const list = await fetchJson<{ objects?: Array<{ key: string }> }>(`${BASE}/objects/?locationId=${encodeURIComponent(c.locationId)}`, { headers: headers(c) });
  const exists = (list.objects ?? []).some((o) => o.key.toLowerCase() === ZOOM_OBJECT_KEY);
  if (!exists) {
    await fetchJson(`${BASE}/objects/`, {
      method: "POST", headers: headers(c),
      body: JSON.stringify({
        locationId: c.locationId, key: ZOOM_OBJECT_KEY, labels: ZOOM_OBJECT.labels, description: ZOOM_OBJECT.description,
        primaryDisplayPropertyDetails: { key: `${ZOOM_OBJECT_KEY}.${ZOOM_OBJECT.primary.key}`, name: ZOOM_OBJECT.primary.name, dataType: "TEXT" },
      }),
    }, 1);
  }
  const got = await fetchJson<{ fields?: Array<{ fieldKey: string; parentId?: string }>; folders?: Array<{ id: string }> }>(
    `${BASE}/custom-fields/object-key/${encodeURIComponent(ZOOM_OBJECT_KEY)}?locationId=${encodeURIComponent(c.locationId)}`, { headers: headers(c) });
  const have = new Set((got.fields ?? []).map((f) => f.fieldKey.toLowerCase()));
  const missing = ZOOM_OBJECT.fields.filter((f) => !have.has(`${ZOOM_OBJECT_KEY}.${f.key}`));
  if (missing.length) {
    const parentId = got.folders?.[0]?.id ?? got.fields?.find((f) => f.parentId)?.parentId;
    if (!parentId) throw new Error(`${ZOOM_OBJECT_KEY}: GHL gave no field folder to add fields to`);
    for (const f of missing) {
      await fetchJson(`${BASE}/custom-fields/`, {
        method: "POST", headers: headers(c),
        body: JSON.stringify({ locationId: c.locationId, name: f.name, dataType: "TEXT", fieldKey: `${ZOOM_OBJECT_KEY}.${f.key}`, objectKey: ZOOM_OBJECT_KEY, parentId, showInForms: true }),
      }, 1);
    }
  }
  ensured = true;
  return { created: !exists, fieldsAdded: missing.map((f) => f.key) };
}

/** Saves one event as a record. `attempts` 1 fails at once (the webhook then answers Zoom with an error and Zoom sends it again). */
export async function saveZoomEvent(c: GhlCreds, row: ZoomEventRow, attempts = 3): Promise<string> {
  const r = await fetchJson<{ record?: { id?: string }; id?: string }>(`${BASE}/objects/${encodeURIComponent(ZOOM_OBJECT_KEY)}/records`, {
    method: "POST", headers: headers(c), body: JSON.stringify({ locationId: c.locationId, properties: toProperties(row) }),
  }, attempts);
  return r.record?.id ?? r.id ?? "";
}

type RawRecord = { id: string; properties?: Record<string, unknown>; createdAt?: string; searchAfter?: unknown[] };

/**
 * The events in GHL, newest record first (GHL's record search returns records by creation, newest first). With `sinceMs`, stops at
 * the first page that reaches back past it, so an hourly read is one page; without, reads them all. `newestMs` is the newest record's
 * creation, the next read's `sinceMs` (less a margin: see sync.ts).
 */
export async function readZoomEvents(c: GhlCreds, opts: { sinceMs?: number; max?: number } = {}): Promise<{ rows: ZoomEventRow[]; records: number; skipped: number; pages: number; newestMs: number | null }> {
  const max = opts.max ?? 500_000, pageLimit = 100;
  const rows: ZoomEventRow[] = [];
  let searchAfter: unknown[] = [], records = 0, skipped = 0, pages = 0, newestMs: number | null = null;
  for (;;) {
    let r: { records?: RawRecord[] };
    try {
      r = await fetchJson<{ records?: RawRecord[] }>(`${BASE}/objects/${encodeURIComponent(ZOOM_OBJECT_KEY)}/records/search`, {
        method: "POST", headers: headers(c), body: JSON.stringify({ locationId: c.locationId, page: 1, pageLimit, query: "", searchAfter }),
      });
    } catch (err) {
      // the object not made yet: nothing to read
      if (err instanceof HttpError && pages === 0 && (err.status === 404 || /not found/i.test(err.body ?? ""))) return { rows, records, skipped, pages, newestMs };
      throw err;
    }
    pages++;
    const batch = r.records ?? [];
    let oldestMs = Infinity;
    for (const rec of batch) {
      records++;
      const created = rec.createdAt ? Date.parse(rec.createdAt) : NaN;
      if (Number.isFinite(created)) { newestMs = Math.max(newestMs ?? created, created); oldestMs = Math.min(oldestMs, created); }
      const row = fromRecord(rec);
      if (row) rows.push(row); else skipped++;
    }
    if (batch.length < pageLimit) break;
    if (opts.sinceMs !== undefined && oldestMs < opts.sinceMs) break;
    const last = batch[batch.length - 1]!;
    if (!last.searchAfter?.length) throw new Error(`GHL record search for ${ZOOM_OBJECT_KEY} gave a full page with no searchAfter`);
    searchAfter = last.searchAfter;
    if (records > max) throw new Error(`GHL record search for ${ZOOM_OBJECT_KEY} passed ${max} records; stopped`);
  }
  return { rows, records, skipped, pages, newestMs };
}

/**
 * Copies into GHL every event in `rows` that GHL doesn't have yet (by eventKey), a few at a time, until `deadline`; the next run
 * carries on. Returns how many were made, how many were already there and how many are left.
 */
export async function copyMissingEvents(c: GhlCreds, rows: ZoomEventRow[], deadline: number): Promise<{ inGhl: number; created: number; left: number; failed: number; error?: string }> {
  const inGhl = new Set((await readZoomEvents(c)).rows.map(eventKey));
  const todo = rows.filter((r) => !inGhl.has(eventKey(r)));
  // the same event can be twice in `rows` only if its key is: one is enough
  const unique = [...new Map(todo.map((r) => [eventKey(r), r])).values()];
  let next = 0, created = 0, failed = 0, error: string | undefined;
  const worker = async () => {
    while (next < unique.length && Date.now() < deadline) {
      const row = unique[next++]!;
      try { await saveZoomEvent(c, row); created++; } catch (err) { failed++; error ??= err instanceof Error ? err.message : String(err); }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return { inGhl: inGhl.size, created, left: unique.length - created, failed, ...(error ? { error: error.slice(0, 300) } : {}) };
}
