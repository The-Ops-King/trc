'use strict';

// POST /api/ready   body {"c": contactId, "e": email, "since": ms since epoch}
//
// The page sends the body as text/plain so the browser makes a simple request (no preflight),
// and the email never appears in a URL or a request log.
//
// Asked every few seconds by the "Building your plan" page that people land on after the form.
// That page reads who just submitted from GHL's own browser storage (contact id + email), so it
// can show an "Open my plan" button the moment the plan exists, instead of only saying "check
// your email".
//
// Answers one of:
//   { status: 'waiting' }              not built yet (also the answer for any id/email that
//                                      doesn't match, so the endpoint can't be used to probe)
//   { status: 'ready', url }           the plan is built and was delivered after `since`
//   { status: 'failed' }               the build failed; the page says it's coming by email
//
// "Ready" needs both pb_view_link (written by /api/generate) and pb_delivered_at (written by the
// delivery workflow) at or after `since` minus a small margin, so a person who submits a second
// time is never sent to their old plan while the new one is being built.
//
// Only pages on the origins in PB_WAIT_ORIGINS (comma separated) may read the answer.

const { signToken, isValidContactId } = require('../lib/token');
const { sendJson } = require('../lib/http');
const { readBody } = require('../lib/body');
const ghl = require('../lib/ghl');

const STALE_MARGIN_MS = 2 * 60 * 1000;
const FAILED_TAGS = ['pb-generation-failed'];

function allowedOrigins() {
  return String(process.env.PB_WAIT_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

module.exports = async function ready(req, res) {
  const origin = (req.headers && req.headers.origin) || '';
  if (origin && allowedOrigins().includes(origin.replace(/\/+$/, ''))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'POST');
    res.statusCode = 204;
    return res.end();
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { error: 'method_not_allowed' });
  }

  const waiting = () => sendJson(res, 200, { status: 'waiting' });
  let body;
  try {
    body = await readBody(req);
  } catch (_) {
    return waiting();
  }
  if (!body || typeof body !== 'object') return waiting();
  const contactId = typeof body.c === 'string' ? body.c : '';
  const email = (typeof body.e === 'string' ? body.e : '').trim().toLowerCase();
  // A phone clock that runs fast would put `since` in the future and the plan would never look
  // new enough, so never trust a since later than our own clock.
  const since = Math.min(Number(body.since), Date.now());
  if (!isValidContactId(contactId) || !email || email.length > 320 || !Number.isFinite(since)) return waiting();

  const locationId = process.env.GHL_LOCATION_ID;
  const baseUrl = String(process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');
  if (!locationId || !process.env.GHL_TOKEN || !process.env.LINK_SECRET || !baseUrl) {
    console.error('ready: missing one of GHL_LOCATION_ID, GHL_TOKEN, LINK_SECRET, PUBLIC_BASE_URL');
    return waiting();
  }

  let contact;
  try {
    contact = await ghl.getContact(contactId, ghl.FAST_RETRY);
  } catch (err) {
    console.error('ready: contact fetch failed:', err.message);
    return waiting();
  }
  if (!contact || contact.locationId !== locationId) return waiting();
  if (String(contact.email || '').trim().toLowerCase() !== email) return waiting();

  const tags = Array.isArray(contact.tags) ? contact.tags.map((t) => String(t).toLowerCase()) : [];
  if (FAILED_TAGS.some((t) => tags.includes(t))) return sendJson(res, 200, { status: 'failed' });

  let viewLink = '';
  let deliveredAt = '';
  try {
    viewLink = await ghl.readCustomField(contact, 'pb_view_link', locationId, ghl.FAST_RETRY);
    deliveredAt = await ghl.readCustomField(contact, 'pb_delivered_at', locationId, ghl.FAST_RETRY);
  } catch (err) {
    console.error('ready: reading fields failed:', err.message);
    return waiting();
  }
  // PB 1 writes pb_delivered_at as ISO 8601 ("Right now"); accept epoch milliseconds too.
  const deliveredRaw = String(deliveredAt || '').trim();
  const deliveredMs = /^\d{12,14}$/.test(deliveredRaw) ? Number(deliveredRaw) : Date.parse(deliveredRaw);
  if (!String(viewLink || '').trim() || !Number.isFinite(deliveredMs) || deliveredMs < since - STALE_MARGIN_MS) {
    return waiting();
  }
  return sendJson(res, 200, { status: 'ready', url: baseUrl + '/r/' + signToken(contactId, process.env.LINK_SECRET) });
};
