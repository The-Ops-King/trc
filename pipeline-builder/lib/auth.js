'use strict';

const { safeEqual } = require('./token');

// Checks the x-webhook-secret header against WEBHOOK_SECRET.
// Both sides are trimmed: a space or line break picked up when the value is
// pasted into Vercel or GHL is the usual cause of a mismatch, and it is never
// part of a real secret. On a mismatch it logs lengths and whether either side
// had stray whitespace, never the values, so a 401 can be diagnosed from logs.
function checkWebhookSecret(req, label) {
  const rawExpected = process.env.WEBHOOK_SECRET;
  const rawGiven = req.headers['x-webhook-secret'];
  const expected = String(rawExpected || '').trim();
  const given = String(rawGiven || '').trim();
  if (expected && safeEqual(given, expected)) return true;
  console.warn(
    `${label}: webhook secret mismatch` +
      ` (env set: ${Boolean(expected)}, env length: ${expected.length}, env had whitespace: ${String(rawExpected || '') !== expected},` +
      ` header length: ${given.length}, header had whitespace: ${String(rawGiven || '') !== given})`
  );
  return false;
}

module.exports = { checkWebhookSecret };
