'use strict';

// Run: node --test test/
// Uses only made-up test values; never real secrets or account details.

const test = require('node:test');
const assert = require('node:assert/strict');

const { signToken, signLegacyToken, verifyToken, safeEqual } = require('../lib/token');
const { formatOutput } = require('../lib/render');
const background = require('../lib/background');

// Collect background work (tagging after the response) so tests can wait for it.
let pending = [];
background.run = (p) => { pending.push(p); };
async function settleBackground() {
  const all = pending; pending = [];
  await Promise.allSettled(all);
}

const SECRET = 'test-link-secret-not-real';

// ---------- token ----------

test('sign/verify round trip (short form)', () => {
  const t = signToken('vDhstX0wXcRicxRJtsHi', SECRET);
  assert.match(t, /^vDhstX0wXcRicxRJtsHi\.[A-Za-z0-9_-]{16}$/);
  assert.ok(t.length <= 40);
  assert.deepEqual(verifyToken(t, SECRET), { contactId: 'vDhstX0wXcRicxRJtsHi' });
  assert.equal(signToken('vDhstX0wXcRicxRJtsHi', SECRET), t, 'same contact, same link');
});

test('legacy long tokens already sent still verify', () => {
  const t = signLegacyToken('abc123XYZ', SECRET, 1700000000);
  assert.deepEqual(verifyToken(t, SECRET), { contactId: 'abc123XYZ', iat: 1700000000 });
});

test('short form: another contact id or an edited signature is rejected', () => {
  const t = signToken('abc123', SECRET);
  const [, sig] = t.split('.');
  assert.equal(verifyToken('someoneElse.' + sig, SECRET), null);
  const flipped = (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);
  assert.equal(verifyToken('abc123.' + flipped, SECRET), null);
  assert.equal(verifyToken('abc123.' + sig.slice(0, -1), SECRET), null);
  assert.equal(verifyToken(t, 'other-secret'), null);
});

test('rejects tampered payload', () => {
  const t = signLegacyToken('abc123', SECRET);
  const [, sig] = t.split('.');
  const forged = Buffer.from(JSON.stringify({ c: 'someoneElse', iat: 1 })).toString('base64url');
  assert.equal(verifyToken(forged + '.' + sig, SECRET), null);
});

test('rejects tampered signature', () => {
  const t = signLegacyToken('abc123', SECRET);
  const [p, sig] = t.split('.');
  const flipped = (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);
  assert.equal(verifyToken(p + '.' + flipped, SECRET), null);
  assert.equal(verifyToken(p + '.' + sig.slice(0, -2), SECRET), null);
});

test('rejects wrong secret, garbage and empty secret', () => {
  const t = signToken('abc123', SECRET);
  assert.equal(verifyToken(t, 'other-secret'), null);
  assert.equal(verifyToken(t, ''), null);
  assert.equal(verifyToken(t, undefined), null);
  for (const bad of ['badtoken', '', 'a.b.c', '.', 'x.', '.y', null, undefined, 'a'.repeat(600)]) {
    assert.equal(verifyToken(bad, SECRET), null);
  }
});

test('signToken refuses bad input', () => {
  assert.throws(() => signToken('abc', ''));
  assert.throws(() => signToken('../etc', SECRET));
});

test('safeEqual', () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', 'abcd'), false);
  assert.equal(safeEqual('', ''), false);
});

// ---------- rendering ----------

test('a 24-Hour Plan renders as five sections with the LEAP button; an empty plan refreshes itself', () => {
  const { renderOutputPage, splitPlan } = require('../lib/render');
  const { parseOutput } = require('../lib/generate');
  const plan = parseOutput(`SECTION 1 — Your Pipeline Diagnosis
You closed <2> loans. That's your follow-up gap.

SECTION 2 — Your 3 People for the Next 24 Hours
1. Past clients — anniversaries: you haven't checked in.
2. Neighbors — new beginnings: new move-ins.

SECTION 3 — Your First Video Text
Your first video text to a past client starts like this:
"Hey [name], it's been a year..."

SECTION 4 — What Tomorrow Looks Like
Tomorrow: a video text to a neighbor.
Day 3: follow up with who replied.
Day 5: a few conversations are open.

SECTION 5 — The Gap
What's missing is the exact words (Say It), clarity (Show It) and the system (Send It).

PRIMARY GAP: follow-up`).output;
  assert.equal(splitPlan(plan).length, 5);
  const html = renderOutputPage({ firstName: 'Jo', output: plan, token: 'T.k' });
  assert.ok(html.includes("Jo, here's your plan"));
  assert.ok(html.includes('<h2>Your Pipeline Diagnosis</h2>'));
  assert.ok(html.includes('You closed &lt;2&gt; loans.'));
  assert.ok(html.includes('<ol><li>Past clients (anniversaries): you haven&#39;t checked in.</li>'));
  assert.ok(!/[\u2013\u2014]/.test(plan), 'no em or en dash in the saved plan');
  assert.ok(html.includes('<blockquote>&quot;Hey [name], it&#39;s been a year...&quot;</blockquote>'));
  assert.ok(html.includes('<li><strong>Day 3:</strong> follow up with who replied.</li>'));
  assert.ok(html.includes('All the trainings are unlocked the moment you join.'));
  assert.ok(html.includes('<a class="btn" href="/go/T.k">Join LEAP →</a>'));
  assert.ok(!html.includes('http-equiv="refresh"'));
  // A plan saved before v3.3 ("SECTION 1 — Title") still renders as five sections.
  assert.equal(splitPlan(plan.replace(/^SECTION (\d): /gm, 'SECTION $1 \u2014 ')).length, 5);
  assert.equal(splitPlan('just text'), null);
  const empty = renderOutputPage({ firstName: '', output: '', token: 'T.k' });
  assert.ok(empty.includes('http-equiv="refresh" content="15;url=?n=1"'));
  assert.ok(empty.includes('still being built'));
  assert.ok(!empty.includes('/api/seen'), 'no read beacon while there is no plan');
  assert.ok(html.includes('navigator.sendBeacon("/api/seen?token=T.k")'));
  assert.ok(html.includes('<main data-clarity-mask="true">'));
  const late = renderOutputPage({ firstName: '', output: '', token: 'T.k', refreshes: 20 });
  assert.ok(!late.includes('http-equiv="refresh"'));
  assert.ok(late.includes('taking longer than usual'));
});

test('formatOutput strips SPHERE SEGMENT lines, escapes HTML, links [webinar link]', () => {
  const html = formatOutput('SPHERE SEGMENT: past clients\nHi <b>Jo</b> & co\n\nJoin here: [webinar link]', '/go/TOKEN');
  assert.ok(!html.includes('SPHERE SEGMENT'));
  assert.ok(html.includes('Hi &lt;b&gt;Jo&lt;/b&gt; &amp; co'));
  assert.ok(html.includes('<a class="inline-cta" href="/go/TOKEN">'));
  assert.ok(!html.includes('[webinar link]'));
  assert.ok(html.includes('\n'));
});

// ---------- handlers (GHL mocked) ----------

function fakeRes() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    end(b) { this.body = b || ''; },
  };
}

function fakeReq({ method = 'GET', url = '/', query = {}, headers = {}, body } = {}) {
  return { method, url, query, headers: { 'user-agent': 'Mozilla/5.0 (iPhone)', ...headers }, body };
}

function setEnv() {
  Object.assign(process.env, {
    LINK_SECRET: SECRET,
    WEBHOOK_SECRET: 'test-webhook-secret',
    PUBLIC_BASE_URL: 'https://example.test/',
    GHL_TOKEN: 'test-ghl-token',
    GHL_LOCATION_ID: 'LOC1',
    CHECKOUT_URL: 'https://checkout.example.test/leap',
  });
  delete process.env.WRITE_BACK;
  delete process.env.CLARITY_ID;
}

function mockFetch(contact) {
  const calls = [];
  global.fetch = async (url, opts) => {
    calls.push({ url, method: opts.method, body: opts.body ? JSON.parse(opts.body) : undefined });
    const ok = (obj) => ({ ok: true, status: 200, text: async () => JSON.stringify(obj) });
    if (opts.method === 'GET' && /\/contacts\/[^/]+$/.test(url)) return ok({ contact });
    if (opts.method === 'GET' && /\/customFields/.test(url)) {
      return ok({ customFields: [
        { id: 'F_OUT', fieldKey: 'contact.pb_ai_output' },
        { id: 'F_FIRST', fieldKey: 'contact.pb_first_viewed_at' },
      ] });
    }
    return ok({});
  };
  return calls;
}

test('mint: rejects missing/wrong secret, returns signed url', async () => {
  setEnv();
  const mint = require('../api/mint');
  let res = fakeRes();
  await mint(fakeReq({ method: 'POST', body: { contactId: 'abc' } }), res);
  assert.equal(res.statusCode, 401);

  res = fakeRes();
  await mint(fakeReq({ method: 'POST', headers: { 'x-webhook-secret': 'nope' }, body: { contactId: 'abc' } }), res);
  assert.equal(res.statusCode, 401);

  const calls = mockFetch({});
  res = fakeRes();
  await mint(fakeReq({ method: 'POST', headers: { 'x-webhook-secret': 'test-webhook-secret' }, body: { contactId: 'abc' } }), res);
  assert.equal(res.statusCode, 200);
  const { url, writeBack } = JSON.parse(res.body);
  assert.match(url, /^https:\/\/example\.test\/r\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.equal(verifyToken(url.split('/r/')[1], SECRET).contactId, 'abc');
  assert.equal(writeBack, 'skipped');
  assert.equal(calls.length, 0);

  process.env.WRITE_BACK = 'true';
  res = fakeRes();
  await mint(fakeReq({ method: 'POST', headers: { 'x-webhook-secret': 'test-webhook-secret' }, body: { contactId: 'abc' } }), res);
  assert.equal(JSON.parse(res.body).writeBack, 'ok');
  const put = calls.find((c) => c.method === 'PUT');
  assert.deepEqual(put.body.customFields.map((f) => f.key), ['pb_seat_link', 'pb_view_link']);
  assert.equal(put.body.customFields[0].field_value, put.body.customFields[1].field_value.replace('/r/', '/go/'));
});

test('view: bad token -> 404 noindex page, no GHL calls', async () => {
  setEnv();
  const calls = mockFetch({});
  const view = require('../api/view');
  const res = fakeRes();
  await view(fakeReq({ query: { token: 'badtoken' } }), res);
  assert.equal(res.statusCode, 404);
  assert.match(res.body, /Page not found/);
  assert.equal(res.headers['x-robots-tag'], 'noindex, nofollow, noarchive');
  assert.equal(calls.length, 0);
});

test('view: renders output, tags first view, sets pb_first_viewed_at', async () => {
  setEnv();
  require('../lib/ghl')._resetCache();
  const contact = {
    id: 'abc', locationId: 'LOC1', firstName: 'Jo<script>', tags: [],
    customFields: [{ id: 'F_OUT', value: 'SPHERE SEGMENT: x\nText 1\nLine 2 [webinar link]' }],
  };
  const calls = mockFetch(contact);
  const view = require('../api/view');
  const token = signToken('abc', SECRET);
  const res = fakeRes();
  await view(fakeReq({ query: { token } }), res);
  await settleBackground();
  assert.equal(res.statusCode, 200);
  assert.ok(res.body.includes('Jo&lt;script&gt;'));
  assert.ok(!res.body.includes('SPHERE SEGMENT'));
  // An older (no-show) output still shows, with the LEAP button instead of the masterclass.
  assert.ok(res.body.includes(`href="/go/${token}">Join LEAP</a>`));
  assert.ok(res.body.includes(`href="/go/${token}">Join LEAP →</a>`));
  assert.ok(!/masterclass|Save My Seat/i.test(res.body));
  assert.ok(res.body.includes('name="robots" content="noindex'));
  assert.ok(!res.body.includes('clarity.ms'));
  const tagCall = calls.find((c) => c.url.endsWith('/tags'));
  assert.deepEqual(tagCall.body, { tags: ['magnet-viewed'] });
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(put.body.customFields[0].key, 'pb_first_viewed_at');
});

test('view: returning visitor gets magnet-returned, Clarity when set, wrong location -> 404', async () => {
  setEnv();
  process.env.CLARITY_ID = 'abc123test';
  require('../lib/ghl')._resetCache();
  const contact = {
    id: 'abc', locationId: 'LOC1', firstName: 'Jo', tags: ['magnet-viewed'],
    customFields: [{ id: 'F_OUT', value: 'Hi' }, { id: 'F_FIRST', value: '2026-01-01T00:00:00.000Z' }],
  };
  const calls = mockFetch(contact);
  const view = require('../api/view');
  const token = signToken('abc', SECRET);
  let res = fakeRes();
  await view(fakeReq({ query: { token } }), res);
  await settleBackground();
  assert.equal(res.statusCode, 200);
  assert.ok(res.body.includes('clarity.ms/tag/'));
  assert.deepEqual(calls.find((c) => c.url.endsWith('/tags')).body, { tags: ['magnet-viewed', 'magnet-returned'] });
  assert.equal(calls.find((c) => c.method === 'PUT'), undefined);

  mockFetch({ ...contact, locationId: 'OTHER' });
  res = fakeRes();
  await view(fakeReq({ query: { token } }), res);
  assert.equal(res.statusCode, 404);
});

test('view: tagging failure does not break render', async () => {
  setEnv();
  require('../lib/ghl')._resetCache();
  const contact = { id: 'abc', locationId: 'LOC1', firstName: 'Jo', tags: [], customFields: [{ key: 'pb_ai_output', value: 'Hello' }] };
  global.fetch = async (url, opts) => {
    if (opts.method === 'GET' && /\/contacts\/[^/]+$/.test(url)) return { ok: true, status: 200, text: async () => JSON.stringify({ contact }) };
    return { ok: false, status: 500, text: async () => '' };
  };
  const origErr = console.error; console.error = () => {};
  const view = require('../api/view');
  const res = fakeRes();
  await view(fakeReq({ query: { token: signToken('abc', SECRET) } }), res);
  await settleBackground();
  console.error = origErr;
  assert.equal(res.statusCode, 200);
  assert.ok(res.body.includes('Hello'));
});

test('go: bad token 404; good token tags and 302s', async () => {
  setEnv();
  const calls = mockFetch({});
  const go = require('../api/go');
  let res = fakeRes();
  await go(fakeReq({ query: { token: 'badtoken' } }), res);
  assert.equal(res.statusCode, 404);
  assert.equal(calls.length, 0);

  res = fakeRes();
  await go(fakeReq({ query: { token: signToken('abc', SECRET) } }), res);
  assert.equal(res.statusCode, 302);
  assert.equal(res.headers.location, 'https://checkout.example.test/leap');
  await settleBackground();
  assert.deepEqual(calls[0].body, { tags: ['magnet-cta-clicked'] });
});

test('seen beacon: POST only, valid token, ignores bots, tags magnet-consumed', async () => {
  setEnv();
  const seen = require('../api/seen');
  const calls = mockFetch({});
  let res = fakeRes();
  await seen(fakeReq({ method: 'GET', query: { token: signToken('abc', SECRET) } }), res);
  assert.equal(res.statusCode, 405);
  res = fakeRes();
  await seen(fakeReq({ method: 'POST', query: { token: 'bad' } }), res);
  assert.equal(res.statusCode, 404);
  res = fakeRes();
  await seen(fakeReq({ method: 'POST', query: { token: signToken('abc', SECRET) }, headers: { 'user-agent': 'curl/8' } }), res);
  assert.equal(calls.length, 0);
  res = fakeRes();
  await seen(fakeReq({ method: 'POST', query: { token: signToken('abc', SECRET) } }), res);
  assert.equal(res.statusCode, 202);
  assert.deepEqual(calls[0].body, { tags: ['magnet-consumed'] });
  assert.match(calls[0].url, /\/contacts\/abc\/tags$/);
});

// ---------- ready (the "Building your plan" page asks this) ----------

function readyContact(over = {}) {
  return {
    id: 'abc', locationId: 'LOC1', email: 'Jo@Example.test', tags: [],
    customFields: [
      { id: 'F_VIEW', value: 'https://example.test/r/old' },
      { id: 'F_DEL', value: '2026-12-31T18:14:29.654Z' },
    ],
    ...over,
  };
}
function mockReadyFetch(contact) {
  const calls = [];
  global.fetch = async (url, opts) => {
    calls.push({ url, method: opts.method });
    const ok = (obj) => ({ ok: true, status: 200, text: async () => JSON.stringify(obj) });
    if (/\/contacts\/[^/]+$/.test(url)) return ok({ contact });
    if (/\/customFields/.test(url)) {
      return ok({ customFields: [
        { id: 'F_VIEW', fieldKey: 'contact.pb_view_link' },
        { id: 'F_DEL', fieldKey: 'contact.pb_delivered_at' },
      ] });
    }
    return ok({});
  };
  return calls;
}
async function askReady(fields, headers = {}) {
  const ready = require('../api/ready');
  const res = fakeRes();
  await ready(fakeReq({ method: 'POST', body: JSON.stringify(fields), headers: { 'content-type': 'text/plain', ...headers } }), res);
  return { res, json: res.body ? JSON.parse(res.body) : null };
}
const DELIVERED = Date.parse('2026-12-31T18:14:29.654Z');

test('ready: plan delivered after the page opened -> ready with the signed link, email any case', async () => {
  setEnv();
  require('../lib/ghl')._resetCache();
  mockReadyFetch(readyContact());
  const { json } = await askReady({ c: 'abc', e: ' jo@example.TEST ', since: String(DELIVERED - 30000) });
  assert.equal(json.status, 'ready');
  assert.equal(json.url, 'https://example.test/r/' + signToken('abc', SECRET));
});

test('ready: an older plan from an earlier submit is not offered', async () => {
  setEnv();
  require('../lib/ghl')._resetCache();
  mockReadyFetch(readyContact());
  const { json } = await askReady({ c: 'abc', e: 'jo@example.test', since: String(DELIVERED + 10 * 60 * 1000) });
  assert.deepEqual(json, { status: 'waiting' });
});

test('ready: not built yet, wrong email, wrong location or bad input all say waiting', async () => {
  setEnv();
  require('../lib/ghl')._resetCache();
  mockReadyFetch(readyContact({ customFields: [{ id: 'F_DEL', value: '' }] }));
  assert.deepEqual((await askReady({ c: 'abc', e: 'jo@example.test', since: String(DELIVERED) })).json, { status: 'waiting' });

  require('../lib/ghl')._resetCache();
  mockReadyFetch(readyContact());
  assert.deepEqual((await askReady({ c: 'abc', e: 'someone@else.test', since: String(DELIVERED) })).json, { status: 'waiting' });

  require('../lib/ghl')._resetCache();
  mockReadyFetch(readyContact({ locationId: 'OTHER' }));
  assert.deepEqual((await askReady({ c: 'abc', e: 'jo@example.test', since: String(DELIVERED) })).json, { status: 'waiting' });

  const calls = mockReadyFetch(readyContact());
  assert.deepEqual((await askReady({ c: 'bad id!', e: 'jo@example.test', since: '1' })).json, { status: 'waiting' });
  assert.deepEqual((await askReady({ c: 'abc', e: '', since: '1' })).json, { status: 'waiting' });
  assert.deepEqual((await askReady({ c: 'abc', e: 'jo@example.test', since: 'x' })).json, { status: 'waiting' });
  assert.deepEqual((await askReady('not an object')).json, { status: 'waiting' });
  const ready = require('../api/ready');
  const res = fakeRes();
  await ready(fakeReq({ method: 'GET', query: { c: 'abc', e: 'jo@example.test', since: '1' } }), res);
  assert.equal(res.statusCode, 405, 'GET is refused so an email never rides in a URL');
  assert.equal(calls.length, 0, 'bad input never reaches GHL');
});

test('ready: a phone clock running fast still sees the new plan; epoch delivered times work', async () => {
  setEnv();
  require('../lib/ghl')._resetCache();
  mockReadyFetch(readyContact({ customFields: [{ id: 'F_VIEW', value: 'x' }, { id: 'F_DEL', value: String(Date.now() - 1000) }] }));
  const { json } = await askReady({ c: 'abc', e: 'jo@example.test', since: Date.now() + 60 * 60 * 1000 });
  assert.equal(json.status, 'ready');
});

test('ready: a failed build says failed so the page stops waiting', async () => {
  setEnv();
  require('../lib/ghl')._resetCache();
  mockReadyFetch(readyContact({ tags: ['PB-Generation-Failed'] }));
  assert.deepEqual((await askReady({ c: 'abc', e: 'jo@example.test', since: String(DELIVERED) })).json, { status: 'failed' });
});

test('ready: only listed origins may read it; GHL down says waiting', async () => {
  setEnv();
  process.env.PB_WAIT_ORIGINS = 'https://tiffanyrosecoaching.com, https://www.tiffanyrosecoaching.com/';
  require('../lib/ghl')._resetCache();
  mockReadyFetch(readyContact());
  let r = await askReady({ c: 'abc', e: 'jo@example.test', since: String(DELIVERED) }, { origin: 'https://www.tiffanyrosecoaching.com' });
  assert.equal(r.res.headers['access-control-allow-origin'], 'https://www.tiffanyrosecoaching.com');
  r = await askReady({ c: 'abc', e: 'jo@example.test', since: String(DELIVERED) }, { origin: 'https://evil.test' });
  assert.equal(r.res.headers['access-control-allow-origin'], undefined);

  global.fetch = async () => ({ ok: false, status: 503, text: async () => '' });
  r = await askReady({ c: 'abc', e: 'jo@example.test', since: String(DELIVERED) });
  assert.deepEqual(r.json, { status: 'waiting' });
  delete process.env.PB_WAIT_ORIGINS;
});
