'use strict';

// POST /api/generate  — called by the "PB 1 - Delivery" GHL workflow (custom webhook action),
// right after the magnet form is submitted.
// Header: x-webhook-secret: <WEBHOOK_SECRET>
// Body:   { "contactId": "<GHL contact id>" }
//
// 1. Checks the contact belongs to GHL_LOCATION_ID and clears every output field (OUTPUT_FIELDS),
//    so a stale value from an earlier submission can't be sent.
// 2. Answers 202 at once (GHL's webhook step doesn't have to wait for the AI).
// 3. In the background: reads the 10 answers, has Claude write the 24-Hour Plan (lib/prompt.js),
//    checks it, and saves pb_ai_output + pb_primary_gap + pb_seat_link + pb_view_link in one write.
//    pb_view_link being filled is the signal the workflow waits for before it sends anything.
//    If generation fails, nothing is written and the workflow's wait times out to its alert branch.
// 4. Then starts /api/followups (setter brief + 3 follow-up emails) as its own request, so that
//    second AI call gets its own time budget and never holds up the plan.

const background = require('../lib/background');
const { signToken, isValidContactId } = require('../lib/token');
const { checkWebhookSecret } = require('../lib/auth');
const { sendJson } = require('../lib/http');
const { readBody } = require('../lib/body');
const ghl = require('../lib/ghl');
const gen = require('../lib/generate');
const followups = require('./followups');

const OUTPUT_FIELDS = [
  'pb_ai_output', 'pb_primary_gap', 'pb_view_link', 'pb_seat_link', 'pb_sphere_segment',
  ...followups.OUTPUT_FIELDS,
];

// The function has 300 s (vercel.json maxDuration) from the moment the request arrived.
// Claude must be done JOB_CLAUDE_DEADLINE_MS after that, which leaves room for the final
// GHL write with its retries (about 17 s worst case) and starting /api/followups (20 s at most).
const JOB_CLAUDE_DEADLINE_MS = 240 * 1000;

// Starts the setter brief + follow-up emails as a separate request (its own 300 s). If that request
// can't be started, the contact is tagged pb-followups-failed so it is never silent.
async function startFollowups(contactId, baseUrl, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(baseUrl + '/api/followups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-webhook-secret': String(process.env.WEBHOOK_SECRET || '').trim() },
      body: JSON.stringify({ contactId }),
      signal: AbortSignal.timeout(20000),
    });
    if (res.status !== 202) throw new Error('HTTP ' + res.status);
  } catch (err) {
    console.error(`generate: could not start followups contact=${contactId}: ${err && err.message}`);
    await followups.markFailed(contactId);
  }
}

async function runJob(contact, { locationId, linkSecret, baseUrl, generate = gen.generate, requestStart = Date.now() }) {
  const contactId = contact.id;
  const started = requestStart;
  try {
    const answers = await followups.readAnswers(contact, locationId, ['pb_ai_output', 'pb_primary_gap', 'pb_seat_link', 'pb_view_link']);
    const result = await generate(answers, { firstName: contact.firstName, deadline: requestStart + JOB_CLAUDE_DEADLINE_MS, debug: followups.isDebugContact(contactId) });
    const token = signToken(contactId, linkSecret);
    const viewUrl = baseUrl + '/r/' + token;
    // pb_seat_link keeps its key from the no-show version; it now holds the /go/ link, which goes
    // to CHECKOUT_URL (LEAP checkout). No URL goes inside the plan text: the email and the page
    // show it as linked words or a button. pb_view_link is written in the same call and is what
    // the workflow waits on.
    await ghl.setCustomFields(contactId, {
      pb_ai_output: result.output,
      pb_primary_gap: result.primaryGap,
      pb_seat_link: baseUrl + '/go/' + token,
      pb_view_link: viewUrl,
    });
    console.log(
      `generate: ok contact=${contactId} model=${result.model} prompt=${result.promptVersion} attempt=${result.attempt} words=${result.words} gap=${result.primaryGap}${result.soft && result.soft.length ? ' length_misses=' + result.soft.length : ''} ms=${Date.now() - started}`
    );
    await startFollowups(contactId, baseUrl);
  } catch (err) {
    console.error(`generate: FAILED contact=${contactId} ms=${Date.now() - started}: ${err && err.message}`);
  }
}

async function handler(req, res, deps = {}) {
  const requestStart = Date.now();
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { error: 'method_not_allowed' });
  }

  if (!checkWebhookSecret(req, 'generate')) {
    return sendJson(res, 401, { error: 'unauthorized' });
  }

  const linkSecret = process.env.LINK_SECRET;
  const baseUrl = String(process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');
  const locationId = process.env.GHL_LOCATION_ID;
  if (!linkSecret || !baseUrl || !locationId || !process.env.GHL_TOKEN || !process.env.ANTHROPIC_API_KEY) {
    console.error('generate: missing one of LINK_SECRET, PUBLIC_BASE_URL, GHL_LOCATION_ID, GHL_TOKEN, ANTHROPIC_API_KEY');
    return sendJson(res, 500, { error: 'not_configured' });
  }

  let body;
  try {
    body = await readBody(req);
  } catch (_) {
    return sendJson(res, 400, { error: 'invalid_json' });
  }
  const contactId = body && (body.contactId || body.contact_id);
  if (!isValidContactId(contactId)) {
    return sendJson(res, 400, { error: 'invalid_contactId' });
  }

  let contact;
  try {
    contact = await ghl.getContact(contactId, ghl.FAST_RETRY);
  } catch (err) {
    console.error('generate: contact fetch failed:', err.message);
    return sendJson(res, 502, { error: 'ghl_unavailable' });
  }
  if (!contact || contact.locationId !== locationId) {
    return sendJson(res, 404, { error: 'contact_not_found' });
  }
  if (!contact.id) contact.id = contactId;

  try {
    await ghl.setCustomFields(contactId, Object.fromEntries(OUTPUT_FIELDS.map((k) => [k, ''])), ghl.FAST_RETRY);
  } catch (err) {
    console.error('generate: clearing old output failed:', err.message);
    return sendJson(res, 502, { error: 'ghl_unavailable' });
  }

  const job = runJob(contact, { locationId, linkSecret, baseUrl, generate: deps.generate, requestStart });
  (deps.waitUntil || background.run)(job);
  return sendJson(res, 202, { status: 'started' });
}

module.exports = (req, res) => handler(req, res);
module.exports.handler = handler;
module.exports.runJob = runJob;
module.exports.startFollowups = startFollowups;
