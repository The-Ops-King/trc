'use strict';

// Minimal GoHighLevel (LeadConnector) API v2 client. All config comes from process.env.

const BASE = 'https://services.leadconnectorhq.com';
const VERSION = '2021-07-28';
const TIMEOUT_MS = 5000;

function headers() {
  return {
    Authorization: 'Bearer ' + (process.env.GHL_TOKEN || ''),
    Version: VERSION,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
}

async function request(method, path, body) {
  if (!process.env.GHL_TOKEN) throw new Error('GHL_TOKEN is not set');
  const res = await fetch(BASE + path, {
    method,
    headers: headers(),
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  if (!res.ok) {
    // Log status only; never log the token or full payloads.
    throw new Error(`GHL ${method} ${path.split('?')[0]} failed: HTTP ${res.status}`);
  }
  return text ? JSON.parse(text) : {};
}

async function getContact(contactId) {
  const data = await request('GET', '/contacts/' + encodeURIComponent(contactId));
  return data && data.contact ? data.contact : null;
}

async function addTags(contactId, tags) {
  return request('POST', '/contacts/' + encodeURIComponent(contactId) + '/tags', { tags });
}

async function setCustomFields(contactId, fields) {
  // fields: { key: value, ... } using the custom field key (without the "contact." prefix)
  const customFields = Object.entries(fields).map(([key, field_value]) => ({ key, field_value }));
  return request('PUT', '/contacts/' + encodeURIComponent(contactId), { customFields });
}

// The GET contact response lists custom fields as { id, value } without the key,
// so map keys -> ids from the location's custom field definitions (cached per instance).
let fieldCache = { at: 0, locationId: null, byKey: null };
const FIELD_CACHE_MS = 10 * 60 * 1000;

function normalizeKey(k) {
  return String(k || '').replace(/^contact\./, '').trim();
}

async function getFieldIdMap(locationId) {
  const now = Date.now();
  if (fieldCache.byKey && fieldCache.locationId === locationId && now - fieldCache.at < FIELD_CACHE_MS) {
    return fieldCache.byKey;
  }
  const data = await request('GET', '/locations/' + encodeURIComponent(locationId) + '/customFields?model=contact');
  const byKey = {};
  for (const f of (data && data.customFields) || []) {
    if (f && f.id && f.fieldKey) byKey[normalizeKey(f.fieldKey)] = f.id;
  }
  fieldCache = { at: now, locationId, byKey };
  return byKey;
}

// Read a custom field value from a contact by key. Handles both shapes GHL returns.
async function readCustomField(contact, key, locationId) {
  const list = Array.isArray(contact && contact.customFields) ? contact.customFields : [];
  const wanted = normalizeKey(key);
  for (const f of list) {
    const k = normalizeKey(f.key || f.fieldKey);
    if (k && k === wanted) return valueOf(f);
  }
  const byKey = await getFieldIdMap(locationId);
  const id = byKey[wanted];
  if (!id) return '';
  const hit = list.find((f) => f && f.id === id);
  return hit ? valueOf(hit) : '';
}

function valueOf(f) {
  const v = f.value !== undefined ? f.value : f.field_value;
  if (v === null || v === undefined) return '';
  return Array.isArray(v) ? v.join('\n') : String(v);
}

module.exports = { getContact, addTags, setCustomFields, readCustomField, _resetCache: () => { fieldCache = { at: 0, locationId: null, byKey: null }; } };
