'use strict';

const NOINDEX = 'noindex, nofollow, noarchive';

function baseHeaders(res) {
  res.setHeader('X-Robots-Tag', NOINDEX);
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
}

function sendHtml(res, status, html) {
  baseHeaders(res);
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(html);
}

function sendJson(res, status, obj) {
  baseHeaders(res);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(obj));
}

function redirect(res, location) {
  baseHeaders(res);
  res.statusCode = 302;
  res.setHeader('Location', location);
  res.end();
}

// Link scanners and unfurlers (email security, SMS/chat previews) open links
// before the person does. Don't let them fire tags.
const BOT_UA = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|discord|skype|slack|linkedin|embedly|quora|pinterest|vkshare|w3c_validator|proofpoint|mimecast|barracuda|safelinks|urldefense|google-?safety|headless|python-requests|curl|wget|go-http-client|okhttp/i;

function isLikelyBot(req) {
  if (req.method === 'HEAD') return true;
  const ua = (req.headers && req.headers['user-agent']) || '';
  return !ua || BOT_UA.test(ua);
}

// Read the token from the rewrite query (?token=...) or the path (/r/<token>).
function tokenFrom(req) {
  if (req.query && typeof req.query.token === 'string') return req.query.token;
  try {
    const u = new URL(req.url, 'http://x');
    const q = u.searchParams.get('token');
    if (q) return q;
    const m = u.pathname.match(/\/(?:r|go)\/([^/]+)$/);
    return m ? decodeURIComponent(m[1]) : '';
  } catch (_) {
    return '';
  }
}

module.exports = { sendHtml, sendJson, redirect, isLikelyBot, tokenFrom };
