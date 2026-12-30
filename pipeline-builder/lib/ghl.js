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

// Every call this app makes is safe to repeat (read a contact, set fields to fixed values,
// add tags), so a timeout, 429 or 5xx is retried twice with a short backoff. One slow GHL
// response must not cost a lead their scripts.
const RETRY_DELAYS_MS = [500, 1500];
// For calls someone is waiting on (the webhook's answer, a page load): one quick retry only.
const FAST_RETRY = { delays: [300] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function requestOnce(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: headers(),
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  if (!res.ok) {
    // Log status only; never log the token or full payloads.
    const err = new Error(`GHL ${method} ${path.split('?')[0]} failed: HTTP ${res.status}`);
    err.retryable = res.status === 429 || res.status >= 500;
    throw err;
  }
  return text ? JSON.parse(text) : {};
}

async function request(method, path, body, { delays = RETRY_DELAYS_MS } = {}) {
  if (!process.env.GHL_TOKEN) throw new Error('GHL_TOKEN is not set');
  for (let i = 0; ; i++) {
    try {
      return await requestOnce(method, path, body);
    } catch (err) {
      // fetch throws TimeoutError/AbortError on our timeout and TypeError on network failure.
      const retryable = err.retryable || ['TimeoutError', 'AbortError', 'TypeError'].includes(err.name);
      if (!retryable || i >= delays.length) throw err;
      console.warn(`GHL ${method} ${path.split('?')[0]} retry ${i + 1}: ${err.message}`);
      await sleep(delays[i]);
    }
  }
}

async function getContact(contactId, opts) {
  const data = await request('GET', '/contacts/' + encodeURIComponent(contactId), undefined, opts);
  return data && data.contact ? data.contact : null;
}

async function addTags(contactId, tags) {
  return request('POST', '/contacts/' + encodeURIComponent(contactId) + '/tags', { tags });
}

async function setCustomFields(contactId, fields, opts) {
  // fields: { key: value, ... } using the custom field key (without the "contact." prefix)
  const customFields = Object.entries(fields).map(([key, field_value]) => ({ key, field_value }));
  return request('PUT', '/contacts/' + encodeURIComponent(contactId), { customFields }, opts);
}

// The GET contact response lists custom fields as { id, value } without the key,
// so map keys -> ids from the location's custom field definitions (cached per instance).
let fieldCache = { at: 0, locationId: null, byKey: null };
const FIELD_CACHE_MS = 10 * 60 * 1000;

function normalizeKey(k) {
  return String(k || '').replace(/^contact\./, '').trim();
}

async function getFieldIdMap(locationId, opts) {
  const now = Date.now();
  if (fieldCache.byKey && fieldCache.locationId === locationId && now - fieldCache.at < FIELD_CACHE_MS) {
    return fieldCache.byKey;
  }
  const data = await request('GET', '/locations/' + encodeURIComponent(locationId) + '/customFields?model=contact', undefined, opts);
  const byKey = {};
  for (const f of (data && data.customFields) || []) {
    if (f && f.id && f.fieldKey) byKey[normalizeKey(f.fieldKey)] = f.id;
  }
  fieldCache = { at: now, locationId, byKey };
  return byKey;
}

// Read a custom field value from a contact by key. Handles both shapes GHL returns.
async function readCustomField(contact, key, locationId, opts) {
  const list = Array.isArray(contact && contact.customFields) ? contact.customFields : [];
  const wanted = normalizeKey(key);
  for (const f of list) {
    const k = normalizeKey(f.key || f.fieldKey);
    if (k && k === wanted) return valueOf(f);
  }
  const byKey = await getFieldIdMap(locationId, opts);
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

// Keys (without "contact.") that the location has no custom field for. GHL silently ignores a
// write to an unknown key and an unknown key reads as blank, so callers check this first.
async function missingFields(locationId, keys, opts) {
  const byKey = await getFieldIdMap(locationId, opts);
  return keys.map(normalizeKey).filter((k) => !byKey[k]);
}

module.exports = { FAST_RETRY, request, getContact, addTags, setCustomFields, readCustomField, missingFields, _resetCache: () => { fieldCache = { at: 0, locationId: null, byKey: null }; } };
