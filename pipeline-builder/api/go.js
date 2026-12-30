'use strict';

// GET /go/<token>  (rewritten to /api/go?token=<token> in vercel.json)
// Verifies the token, 302s to CHECKOUT_URL (the LEAP checkout page) at once, and tags the contact magnet-cta-clicked
// in the background, so a slow GHL never holds up the click.

const { verifyToken } = require('../lib/token');
const { sendHtml, redirect, isLikelyBot, tokenFrom } = require('../lib/http');
const { renderNotFound, renderUnavailable } = require('../lib/render');
const background = require('../lib/background');
const ghl = require('../lib/ghl');

module.exports = async function go(req, res) {
  const verified = verifyToken(tokenFrom(req), process.env.LINK_SECRET);
  if (!verified) return sendHtml(res, 404, renderNotFound());

  const target = process.env.CHECKOUT_URL;
  if (!target || !/^https:\/\//i.test(target)) {
    console.error('go: CHECKOUT_URL is not set or not https');
    return sendHtml(res, 503, renderUnavailable());
  }

  if (!isLikelyBot(req)) {
    background.run(
      ghl.addTags(verified.contactId, ['magnet-cta-clicked']).catch((err) => console.error('go: tagging failed:', err.message))
    );
  }

  return redirect(res, target);
};
