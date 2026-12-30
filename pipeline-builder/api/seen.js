'use strict';

// POST /api/seen?token=<token>  — sent by the plan page itself (navigator.sendBeacon) after the
// plan has been on screen for a few seconds. Adds magnet-consumed, the build guide's "opened the
// plan" tag that starts the 3 follow-up emails and puts the lead first in the setter's list.
// It is a beacon rather than part of the page load so email link scanners, which fetch the page
// but don't run it, can't mark a plan as read. The page only sends it when a plan is showing.

const { verifyToken } = require('../lib/token');
const { sendJson, isLikelyBot, tokenFrom } = require('../lib/http');
const ghl = require('../lib/ghl');

module.exports = async function seen(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { error: 'method_not_allowed' });
  }
  const verified = verifyToken(tokenFrom(req), process.env.LINK_SECRET);
  if (!verified) return sendJson(res, 404, { error: 'not_found' });
  if (isLikelyBot(req)) return sendJson(res, 202, { status: 'ignored' });
  try {
    await ghl.addTags(verified.contactId, ['magnet-consumed']);
  } catch (err) {
    console.error(`seen: tagging magnet-consumed failed contact=${verified.contactId}: ${err && err.message}`);
    return sendJson(res, 502, { error: 'ghl_unavailable' });
  }
  return sendJson(res, 202, { status: 'ok' });
};
