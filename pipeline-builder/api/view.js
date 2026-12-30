'use strict';

// GET /r/<token>  (rewritten to /api/view?token=<token> in vercel.json)
// Verifies the signed token, loads the contact from GHL, renders the 24-Hour Plan and the LEAP
// checkout button, and tags the contact (magnet-viewed / magnet-returned; magnet-consumed comes from
// the page's own beacon, api/seen.js).

const { verifyToken } = require('../lib/token');
const { sendHtml, isLikelyBot, tokenFrom } = require('../lib/http');
const { renderOutputPage, renderNotFound, renderUnavailable } = require('../lib/render');
const background = require('../lib/background');
const ghl = require('../lib/ghl');

async function trackView(contact, locationId) {
  const contactId = contact.id;
  const tags = Array.isArray(contact.tags) ? contact.tags.map((t) => String(t).toLowerCase()) : [];
  // magnet-consumed is not added here: the page sends it from the browser (api/seen.js) once the
  // plan has been on screen a few seconds, so a link scanner can't trigger it.
  const toAdd = ['magnet-viewed'];
  if (tags.includes('magnet-viewed')) toAdd.push('magnet-returned');

  const jobs = [ghl.addTags(contactId, toAdd)];

  jobs.push(
    (async () => {
      const firstViewed = await ghl.readCustomField(contact, 'pb_first_viewed_at', locationId);
      if (!String(firstViewed || '').trim()) {
        await ghl.setCustomFields(contactId, { pb_first_viewed_at: new Date().toISOString() });
      }
    })()
  );

  const results = await Promise.allSettled(jobs);
  for (const r of results) {
    if (r.status === 'rejected') console.error('view: tracking failed:', r.reason && r.reason.message);
  }
}

module.exports = async function view(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return sendHtml(res, 405, renderNotFound());
  }

  const token = tokenFrom(req);
  const verified = verifyToken(token, process.env.LINK_SECRET);
  if (!verified) return sendHtml(res, 404, renderNotFound());

  const locationId = process.env.GHL_LOCATION_ID;
  if (!locationId || !process.env.GHL_TOKEN) {
    console.error('view: GHL_TOKEN or GHL_LOCATION_ID is not set');
    return sendHtml(res, 503, renderUnavailable());
  }

  let contact;
  try {
    contact = await ghl.getContact(verified.contactId, ghl.FAST_RETRY);
  } catch (err) {
    console.error('view: contact fetch failed:', err.message);
    return sendHtml(res, 503, renderUnavailable());
  }
  if (!contact || contact.locationId !== locationId) {
    return sendHtml(res, 404, renderNotFound());
  }
  if (!contact.id) contact.id = verified.contactId;

  let output = '';
  try {
    output = await ghl.readCustomField(contact, 'pb_ai_output', locationId, ghl.FAST_RETRY);
  } catch (err) {
    console.error('view: reading pb_ai_output failed:', err.message);
    return sendHtml(res, 503, renderUnavailable());
  }

  // Tagging must never break or slow the page: it runs after the response.
  if (!isLikelyBot(req)) {
    background.run(trackView(contact, locationId).catch((err) => console.error('view: tracking error:', err && err.message)));
  }

  let refreshes = 0;
  try {
    refreshes = Number(new URL(req.url || '/', 'http://x').searchParams.get('n')) || 0;
  } catch (_) {}
  if (req.query && req.query.n) refreshes = Number(req.query.n) || 0;
  return sendHtml(res, 200, renderOutputPage({ firstName: contact.firstName, output, token, refreshes }));
};
