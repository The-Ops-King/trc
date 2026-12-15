'use strict';

// POST /api/generate  — called by the "PB 1 - Delivery" GHL workflow (custom webhook action),
// right after the Step 2 form is submitted.
// Header: x-webhook-secret: <WEBHOOK_SECRET>
// Body:   { "contactId": "<GHL contact id>" }
//
// 1. Checks the contact belongs to GHL_LOCATION_ID and clears pb_ai_output, pb_sphere_segment,
//    pb_view_link and pb_seat_link, so a stale value from an earlier submission can't be sent.
// 2. Answers 202 at once (GHL's webhook step doesn't have to wait for the AI).
// 3. In the background: reads the 7 answers, has Claude write the output (prompt version in lib/prompt.js),
//    checks its shape, and saves pb_ai_output + pb_sphere_segment + pb_seat_link + pb_view_link in one write.
//    pb_view_link being filled is the signal the workflow waits for before it sends anything.
//    If generation fails, nothing is written and the workflow's wait times out to its alert branch.

const background = require('../lib/background');
const { signToken, isValidContactId } = require('../lib/token');
const { checkWebhookSecret } = require('../lib/auth');
const { sendJson } = require('../lib/http');
const { readBody } = require('../lib/body');
const ghl = require('../lib/ghl');
const gen = require('../lib/generate');

const OUTPUT_FIELDS = ['pb_ai_output', 'pb_sphere_segment', 'pb_view_link', 'pb_seat_link'];

// The function has 300 s (vercel.json maxDuration) from the moment the request arrived.
// Claude must be done JOB_CLAUDE_DEADLINE_MS after that, which leaves room for the final
// GHL write with its retries (about 17 s worst case).
const JOB_CLAUDE_DEADLINE_MS = 260 * 1000;

async function runJob(contact, { locationId, linkSecret, baseUrl, generate = gen.generate, requestStart = Date.now() }) {
  const contactId = contact.id;
  const started = requestStart;
  try {
    const answers = {};
    for (const [, key] of gen.QUESTIONS) {
      answers[key] = await ghl.readCustomField(contact, key, locationId);
    }
    const result = await generate(answers, { deadline: requestStart + JOB_CLAUDE_DEADLINE_MS });
    const token = signToken(contactId, linkSecret);
    const viewUrl = baseUrl + '/r/' + token;
    const seatUrl = baseUrl + '/go/' + token;
    // No URL goes inside the scripts text: the email and the page each show the seat link
    // as linked words or a button (pb_seat_link), so a lead never sees a bare tracking URL.
    // pb_view_link is written in the same call and is what the workflow waits on.
    await ghl.setCustomFields(contactId, {
      pb_ai_output: result.output,
      pb_sphere_segment: result.sphereSegment,
      pb_seat_link: seatUrl,
      pb_view_link: viewUrl,
    });
    console.log(
      `generate: ok contact=${contactId} model=${result.model} prompt=${result.promptVersion} attempt=${result.attempt} words=${result.words}${result.soft && result.soft.length ? ' length_misses=' + result.soft.length : ''} ms=${Date.now() - started}`
    );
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
