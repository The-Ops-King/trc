'use strict';

// Signed view-link tokens.
// token = base64url(JSON payload) + "." + base64url(HMAC-SHA256(<that base64url payload string>, LINK_SECRET))
// payload = { c: contactId, iat: unix seconds }

const crypto = require('crypto');

const CONTACT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function b64url(buf) {
  return Buffer.from(buf).toString('base64url');
}

function hmac(data, secret) {
  return crypto.createHmac('sha256', secret).update(data).digest();
}

function isValidContactId(id) {
  return typeof id === 'string' && CONTACT_ID_RE.test(id);
}

function signToken(contactId, secret, nowSeconds) {
  if (!secret) throw new Error('LINK_SECRET is not set');
  if (!isValidContactId(contactId)) throw new Error('invalid contactId');
  const iat = typeof nowSeconds === 'number' ? nowSeconds : Math.floor(Date.now() / 1000);
  const payload = b64url(JSON.stringify({ c: contactId, iat }));
  return payload + '.' + b64url(hmac(payload, secret));
}

// Returns { contactId, iat } or null. Never throws.
function verifyToken(token, secret) {
  try {
    if (!secret || typeof token !== 'string' || token.length > 512) return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    if (!/^[A-Za-z0-9_-]+$/.test(payload) || !/^[A-Za-z0-9_-]+$/.test(sig)) return null;

    // Compare the canonical base64url strings so non-canonical encodings are rejected too.
    const expected = Buffer.from(b64url(hmac(payload, secret)), 'utf8');
    const given = Buffer.from(sig, 'utf8');
    if (given.length !== expected.length) return null;
    if (!crypto.timingSafeEqual(given, expected)) return null;

    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || !isValidContactId(data.c) || typeof data.iat !== 'number') return null;
    return { contactId: data.c, iat: data.iat };
  } catch (_) {
    return null;
  }
}

// Constant-time string compare (hash first so length differences don't leak).
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

module.exports = { signToken, verifyToken, safeEqual, isValidContactId };
