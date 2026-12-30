'use strict';

// POST /api/followups  — started by /api/generate once the plan is saved (it can also be called
// by a GHL webhook action to redo one contact).
// Header: x-webhook-secret: <WEBHOOK_SECRET>
// Body:   { "contactId": "<GHL contact id>" }
//
// Answers 202 at once, then in the background reads the 10 answers and the saved plan, has Claude
// write the setter brief and 3 follow-up emails, checks them, and saves them in one write:
// pb_setter_brief, pb_objection, pb_email_{1,2,3}_subject, pb_email_{1,2,3}_body.
// On failure nothing is written and the contact is tagged pb-followups-failed, so a GHL workflow
// can alert on it. A later success removes that tag.

const background = require('../lib/background');
const { isValidContactId } = require('../lib/token');
const { checkWebhookSecret } = require('../lib/auth');
const { sendJson } = require('../lib/http');
const { readBody } = require('../lib/body');
const ghl = require('../lib/ghl');
const gen = require('../lib/generate');

const OUTPUT_FIELDS = [
  'pb_setter_brief', 'pb_objection',
  'pb_email_1_subject', 'pb_email_1_body',
  'pb_email_2_subject', 'pb_email_2_body',
  'pb_email_3_subject', 'pb_email_3_body',
];
const FAILED_TAG = 'pb-followups-failed';
const JOB_CLAUDE_DEADLINE_MS = 260 * 1000;

// Reads the 10 answers. Throws (so the run fails loudly instead of writing a generic plan) if any
// answer field or any field the caller will write doesn't exist in GHL, or if 8 or more answers
// are blank, which means the form isn't mapped to these fields.
async function readAnswers(contact, locationId, writeKeys = []) {
  const missing = await ghl.missingFields(locationId, gen.QUESTIONS.map(([, k]) => k).concat(writeKeys));
  if (missing.length) throw new Error('GHL has no custom field for: ' + missing.join(', '));
  const answers = {};
  for (const [, key] of gen.QUESTIONS) answers[key] = await ghl.readCustomField(contact, key, locationId);
  const blank = Object.values(answers).filter((v) => !String(v || '').trim()).length;
  if (blank >= 8) throw new Error(blank + ' of 10 answers are blank; check the form maps to the pb_ answer fields');
  return answers;
}

// PB_DEBUG_CONTACTS: comma-separated test contact ids whose raw Claude replies are logged when a
// check fails. Never a real lead.
function isDebugContact(contactId) {
  return String(process.env.PB_DEBUG_CONTACTS || '').split(',').map((s) => s.trim()).filter(Boolean).includes(contactId);
}

async function markFailed(contactId) {
  try {
    await ghl.addTags(contactId, [FAILED_TAG]);
  } catch (err) {
    console.error(`followups: tagging ${FAILED_TAG} failed contact=${contactId}: ${err && err.message}`);
  }
}

async function runJob(contact, { locationId, generateFollowups = gen.generateFollowups, requestStart = Date.now() }) {
  const contactId = contact.id;
  try {
    const plan = await ghl.readCustomField(contact, 'pb_ai_output', locationId);
    if (!String(plan || '').trim()) throw new Error('no plan saved on the contact');
    const answers = await readAnswers(contact, locationId, OUTPUT_FIELDS);
    const r = await generateFollowups(answers, plan, { firstName: contact.firstName, deadline: requestStart + JOB_CLAUDE_DEADLINE_MS, debug: isDebugContact(contactId) });
    const fields = { pb_setter_brief: r.setterBrief, pb_objection: r.objection };
    r.emails.forEach((e, i) => {
      fields[`pb_email_${i + 1}_subject`] = e.subject;
      fields[`pb_email_${i + 1}_body`] = e.body;
    });
    await ghl.setCustomFields(contactId, fields);
    const tags = Array.isArray(contact.tags) ? contact.tags.map((t) => String(t).toLowerCase()) : [];
    if (tags.includes(FAILED_TAG)) {
      await ghl.request('DELETE', '/contacts/' + encodeURIComponent(contactId) + '/tags', { tags: [FAILED_TAG] }).catch((err) =>
        console.error('followups: removing failed tag failed:', err.message)
      );
    }
    console.log(`followups: ok contact=${contactId} model=${r.model} prompt=${r.promptVersion} attempt=${r.attempt} objection=${r.objection}${r.soft.length ? ' length_misses=' + r.soft.length : ''} ms=${Date.now() - requestStart}`);
  } catch (err) {
    console.error(`followups: FAILED contact=${contactId} ms=${Date.now() - requestStart}: ${err && err.message}`);
    await markFailed(contactId);
  }
}

async function handler(req, res, deps = {}) {
  const requestStart = Date.now();
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { error: 'method_not_allowed' });
  }
  if (!checkWebhookSecret(req, 'followups')) return sendJson(res, 401, { error: 'unauthorized' });

  const locationId = process.env.GHL_LOCATION_ID;
  if (!locationId || !process.env.GHL_TOKEN || !process.env.ANTHROPIC_API_KEY) {
    console.error('followups: missing one of GHL_LOCATION_ID, GHL_TOKEN, ANTHROPIC_API_KEY');
    return sendJson(res, 500, { error: 'not_configured' });
  }

  let body;
  try {
    body = await readBody(req);
  } catch (_) {
    return sendJson(res, 400, { error: 'invalid_json' });
  }
  const contactId = body && (body.contactId || body.contact_id);
  if (!isValidContactId(contactId)) return sendJson(res, 400, { error: 'invalid_contactId' });

  let contact;
  try {
    contact = await ghl.getContact(contactId, ghl.FAST_RETRY);
  } catch (err) {
    console.error('followups: contact fetch failed:', err.message);
    return sendJson(res, 502, { error: 'ghl_unavailable' });
  }
  if (!contact || contact.locationId !== locationId) return sendJson(res, 404, { error: 'contact_not_found' });
  if (!contact.id) contact.id = contactId;

  const job = runJob(contact, { locationId, generateFollowups: deps.generateFollowups, requestStart });
  (deps.waitUntil || background.run)(job);
  return sendJson(res, 202, { status: 'started' });
}

module.exports = (req, res) => handler(req, res);
module.exports.handler = handler;
module.exports.runJob = runJob;
module.exports.readAnswers = readAnswers;
module.exports.markFailed = markFailed;
module.exports.isDebugContact = isDebugContact;
module.exports.OUTPUT_FIELDS = OUTPUT_FIELDS;
module.exports.FAILED_TAG = FAILED_TAG;
