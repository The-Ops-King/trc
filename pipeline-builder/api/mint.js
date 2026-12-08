'use strict';

// POST /api/mint  — called by the GHL workflow (custom webhook action).
// Header: x-webhook-secret: <WEBHOOK_SECRET>
// Body:   { "contactId": "<GHL contact id>" }
// Returns { url } where url = PUBLIC_BASE_URL + "/r/" + signed token.

const { signToken, isValidContactId } = require('../lib/token');
const { checkWebhookSecret } = require('../lib/auth');
const { sendJson } = require('../lib/http');
const ghl = require('../lib/ghl');
const { readBody } = require('../lib/body');

module.exports = async function mint(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { error: 'method_not_allowed' });
  }

  if (!checkWebhookSecret(req, 'mint')) {
    return sendJson(res, 401, { error: 'unauthorized' });
  }

  const linkSecret = process.env.LINK_SECRET;
  const baseUrl = String(process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');
  if (!linkSecret || !baseUrl) {
    console.error('mint: LINK_SECRET or PUBLIC_BASE_URL is not set');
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

  const url = baseUrl + '/r/' + signToken(contactId, linkSecret);

  let writeBack = 'skipped';
  if (process.env.WRITE_BACK === 'true') {
    try {
      await ghl.setCustomFields(contactId, { pb_view_link: url });
      writeBack = 'ok';
    } catch (err) {
      writeBack = 'failed';
      console.error('mint: write-back failed:', err.message);
    }
  }

  return sendJson(res, 200, { url, writeBack });
};
