'use strict';

// Generation tests. Claude and GHL are mocked; no real keys or calls.

const test = require('node:test');
const assert = require('node:assert/strict');

const { parseOutput, buildUserMessage, generate } = require('../lib/generate');
const { formatOutput } = require('../lib/render');
const { verifyToken } = require('../lib/token');

const GOOD = `SECTION 1 — Your Pipeline Read
You closed 6 loans. Assumption: most came from two Realtors.

SECTION 2 — Your First 5 Video-Text Scripts

Script 1
WHO: past clients from 2021
WHY: they know you
"Hey [first name], quick one. Rates moved. Want me to run your numbers?"

Script 2
WHO: b
WHY: b
"b?"

Script 3
WHO: c
WHY: c
"c?"

Script 4
WHO: d
WHY: d
"d?"

Script 5
WHO: e
WHY: e
"e?"

SECTION 3 — Your Who-to-Text-First List
1. past clients from 2021 — warmest
2. b — b
3. c — c
4. d — d
5. e — e

SECTION 4 — Your Next Step
These 5 scripts are the first move in the 11-5 Method. The full system — all 11 texts, the 5 follow-ups, and how to run it daily — gets taught live at Tiffany's next masterclass. Save your seat here: [webinar link]

SPHERE SEGMENT: past clients from 2021.`;

test('parseOutput accepts a well-formed output and splits off SPHERE SEGMENT', () => {
  const p = parseOutput(GOOD);
  assert.equal(p.ok, true, p.problems.join('; '));
  assert.equal(p.sphereSegment, 'past clients from 2021');
  assert.ok(!p.output.includes('SPHERE SEGMENT'));
  assert.ok(p.output.endsWith('Save your seat with the link below.'));
});

test('parseOutput rejects markdown, missing scripts, missing segment', () => {
  assert.ok(parseOutput(GOOD.replace('SECTION 1', '**SECTION 1')).problems.includes('contains markdown'));
  assert.ok(parseOutput(GOOD.replace('Script 4\n', '')).problems.includes('missing Script 4'));
  assert.ok(parseOutput(GOOD.replace(/SPHERE SEGMENT:.*$/, '')).problems.includes('missing SPHERE SEGMENT line'));
  // A reworded or missing link in Section 4 is not a failure: Section 4 is always replaced.
  // Whatever the model writes in Section 4 (even an invented URL), the canonical text replaces it.
  const s4 = parseOutput(GOOD.replace('[webinar link]', 'https://x.test')).output;
  assert.ok(s4.endsWith('Save your seat with the link below.'));
  assert.ok(!s4.includes('https://'));
});

test('buildUserMessage labels Q1-Q7 in order and marks blanks', () => {
  const msg = buildUserMessage({ pb_loans_closed_last_3_months: '6', pb_market: 'Phoenix' }, new Date('2026-12-08T12:00:00Z'));
  assert.ok(msg.startsWith("Today's date: December 8, 2026\n\nQ1 Loans closed in the last 3 months:\n6"));
  assert.ok(msg.indexOf('Q6') > msg.indexOf('Q5'));
  assert.match(msg, /Q2 Where most of their business comes from:\n\(no answer\)/);
});

test('generate retries once on a bad shape, then throws', async () => {
  const origErr = console.error; console.error = () => {};
  let calls = 0;
  const ok = await generate({}, { call: async () => { calls++; return { text: calls === 1 ? 'junk' : GOOD, model: 'm' }; } });
  assert.equal(ok.attempt, 2);
  calls = 0;
  await assert.rejects(generate({}, { call: async () => { calls++; return { text: 'junk', model: 'm' }; } }));
  assert.equal(calls, 2);
  console.error = origErr;
});

test('formatOutput links the absolute /go/ URL stored for the email', () => {
  const html = formatOutput('Save your seat here: https://example.test/go/abc.DEF-_', '/go/abc.DEF-_');
  assert.ok(html.includes('<a class="inline-cta" href="/go/abc.DEF-_">Save my seat</a>'));
  assert.ok(!html.includes('https://example.test/go/'));
});

// ---------- handler ----------

function fakeRes() {
  return {
    statusCode: 200, headers: {}, body: '',
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    end(b) { this.body = b || ''; },
  };
}

function setEnv() {
  Object.assign(process.env, {
    LINK_SECRET: 'test-link-secret-not-real',
    WEBHOOK_SECRET: 'test-webhook-secret',
    PUBLIC_BASE_URL: 'https://example.test/',
    GHL_TOKEN: 'test-ghl-token',
    GHL_LOCATION_ID: 'LOC1',
    ANTHROPIC_API_KEY: 'test-key-not-real',
  });
}

function mockGhl(contact) {
  const calls = [];
  global.fetch = async (url, opts) => {
    calls.push({ url, method: opts.method, body: opts.body ? JSON.parse(opts.body) : undefined });
    const ok = (obj) => ({ ok: true, status: 200, text: async () => JSON.stringify(obj) });
    if (opts.method === 'GET' && /\/contacts\/[^/]+$/.test(url)) return ok({ contact });
    if (opts.method === 'GET' && /\/customFields/.test(url)) {
      return ok({ customFields: [
        { id: 'F_Q1', fieldKey: 'contact.pb_loans_closed_last_3_months' },
        { id: 'F_Q6', fieldKey: 'contact.pb_market' },
      ] });
    }
    return ok({});
  };
  return calls;
}

const req = (body, secret = 'test-webhook-secret') => ({
  method: 'POST', headers: { 'x-webhook-secret': secret }, body,
});

test('generate handler: auth, location check, clears then writes all fields in one PUT', async () => {
  setEnv();
  require('../lib/ghl')._resetCache();
  const { handler } = require('../api/generate');

  let res = fakeRes();
  await handler(req({ contactId: 'abc' }, 'wrong'), res);
  assert.equal(res.statusCode, 401);

  mockGhl({ id: 'abc', locationId: 'OTHER' });
  res = fakeRes();
  await handler(req({ contactId: 'abc' }), res);
  assert.equal(res.statusCode, 404);

  const contact = { id: 'abc', locationId: 'LOC1', customFields: [{ id: 'F_Q1', value: '6' }, { id: 'F_Q6', value: 'Phoenix' }] };
  const calls = mockGhl(contact);
  let seen; let job;
  res = fakeRes();
  await handler(req({ contactId: 'abc' }), res, {
    generate: async (answers) => { seen = answers; return { ...parseOutput(GOOD), model: 'm', attempt: 1 }; },
    waitUntil: (p) => { job = p; },
  });
  assert.equal(res.statusCode, 202);
  await job;

  assert.equal(seen.pb_loans_closed_last_3_months, '6');
  assert.equal(seen.pb_market, 'Phoenix');
  const puts = calls.filter((c) => c.method === 'PUT');
  assert.equal(puts.length, 2);
  assert.deepEqual(puts[0].body.customFields.map((f) => [f.key, f.field_value]),
    [['pb_ai_output', ''], ['pb_sphere_segment', ''], ['pb_view_link', ''], ['pb_seat_link', '']]);
  const written = Object.fromEntries(puts[1].body.customFields.map((f) => [f.key, f.field_value]));
  assert.equal(written.pb_sphere_segment, 'past clients from 2021');
  assert.match(written.pb_view_link, /^https:\/\/example\.test\/r\//);
  assert.equal(verifyToken(written.pb_view_link.split('/r/')[1], process.env.LINK_SECRET).contactId, 'abc');
  // Short link: /r/<contactId>.<16-char signature>
  assert.match(written.pb_view_link, /^https:\/\/example\.test\/r\/abc\.[A-Za-z0-9_-]{16}$/);
  assert.equal(written.pb_seat_link, written.pb_view_link.replace('/r/', '/go/'));
  // No URL or placeholder inside the scripts text: the email and page link it as words or a button.
  assert.ok(!written.pb_ai_output.includes('[webinar link]'));
  assert.ok(!/https?:\/\//.test(written.pb_ai_output));
  // pb_view_link is what the workflow waits on, so it is written in the same call as everything else.
  assert.deepEqual(puts[1].body.customFields.map((f) => f.key), ['pb_ai_output', 'pb_sphere_segment', 'pb_seat_link', 'pb_view_link']);
});

test('generate handler: failed generation writes nothing after the clear', async () => {
  setEnv();
  require('../lib/ghl')._resetCache();
  const { handler } = require('../api/generate');
  const calls = mockGhl({ id: 'abc', locationId: 'LOC1', customFields: [] });
  const origErr = console.error; console.error = () => {};
  let job;
  const res = fakeRes();
  await handler(req({ contactId: 'abc' }), res, {
    generate: async () => { throw new Error('boom'); },
    waitUntil: (p) => { job = p; },
  });
  await job;
  console.error = origErr;
  assert.equal(res.statusCode, 202);
  assert.equal(calls.filter((c) => c.method === 'PUT').length, 1);
});

test('webhook secret: stray whitespace on either side still matches; a wrong secret does not and logs no values', async () => {
  const { checkWebhookSecret } = require('../lib/auth');
  const logs = [];
  const origWarn = console.warn; console.warn = (m) => logs.push(m);
  try {
    process.env.WEBHOOK_SECRET = 'test-webhook-secret\n';
    assert.equal(checkWebhookSecret({ headers: { 'x-webhook-secret': ' test-webhook-secret ' } }, 't'), true);
    process.env.WEBHOOK_SECRET = 'test-webhook-secret';
    assert.equal(checkWebhookSecret({ headers: { 'x-webhook-secret': 'other-value' } }, 't'), false);
    assert.equal(checkWebhookSecret({ headers: {} }, 't'), false);
    process.env.WEBHOOK_SECRET = '   ';
    assert.equal(checkWebhookSecret({ headers: { 'x-webhook-secret': '   ' } }, 't'), false);
  } finally {
    console.warn = origWarn;
    process.env.WEBHOOK_SECRET = 'test-webhook-secret';
  }
  assert.equal(logs.length, 3);
  for (const l of logs) {
    assert.ok(!l.includes('test-webhook-secret') && !l.includes('other-value'));
    assert.match(l, /env length: \d+/);
  }
});

test('sphere segment keeps mortgage acronyms capitalized and leaves ordinary words alone', () => {
  const { fixAcronyms } = require('../lib/generate');
  assert.equal(fixAcronyms('recent usda buyers'), 'recent USDA buyers');
  assert.equal(fixAcronyms('va clients and cpas'), 'VA clients and CPAs');
  assert.equal(fixAcronyms('vacation home owners, available'), 'vacation home owners, available');
  assert.equal(parseOutput(GOOD.replace(/SPHERE SEGMENT:.*$/m, 'SPHERE SEGMENT: past fha and dscr clients.')).sphereSegment, 'past FHA and DSCR clients');
});

test('buildUserMessage uses US Eastern for today (no UTC rollover in the evening)', () => {
  // 2026-12-01 03:00 UTC is Nov 30, 10pm Eastern.
  const msg = buildUserMessage({}, new Date('2026-12-01T03:00:00Z'));
  assert.ok(msg.startsWith("Today's date: November 30, 2026"), msg.slice(0, 40));
});

test('parseOutput flags length misses as soft, not as shape problems', () => {
  const longScript = '"' + Array(60).fill('word').join(' ') + '?"';
  const p = parseOutput(GOOD.replace('"b?"', longScript).replace('WHO: c', 'WHO: one two three four five six seven eight nine ten eleven'));
  assert.equal(p.ok, true);
  assert.ok(p.soft.some((s) => s.startsWith('Script 2 over 55 words')), p.soft.join('; '));
  assert.ok(p.soft.some((s) => s.startsWith('Script 3 WHO over 10 words')), p.soft.join('; '));
  assert.deepEqual(parseOutput(GOOD).soft, []);
});

test('generate retries a length miss and delivers the better attempt if both miss', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const long1 = GOOD.replace('"b?"', '"' + Array(60).fill('w').join(' ') + '?"').replace('"c?"', '"' + Array(60).fill('w').join(' ') + '?"');
  const long2 = GOOD.replace('"b?"', '"' + Array(60).fill('w').join(' ') + '?"');
  let calls = 0;
  const r = await generate({}, { call: async () => { calls++; return { text: calls === 1 ? long1 : long2, model: 'm' }; } });
  assert.equal(calls, 2);
  assert.equal(r.attempt, 2);
  assert.equal(r.soft.length, 1);
  calls = 0;
  const clean = await generate({}, { call: async () => { calls++; return { text: calls === 1 ? long1 : GOOD, model: 'm' }; } });
  assert.equal(clean.attempt, 2);
  assert.deepEqual(clean.soft, []);
  assert.match(clean.promptVersion, /^v\d/);
});

test('generate skips the retry when the first attempt used up the time budget', async (t) => {
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  const long = GOOD.replace('"b?"', '"' + Array(60).fill('w').join(' ') + '?"');
  let clock = 0;
  let calls = 0;
  const r = await generate({}, { now: () => clock, call: async () => { calls++; clock += 200000; return { text: long, model: 'm' }; } });
  assert.equal(calls, 1);
  assert.equal(r.soft.length, 1);
  clock = 0; calls = 0;
  await assert.rejects(generate({}, { now: () => clock, call: async () => { calls++; clock += 200000; return { text: 'junk', model: 'm' }; } }));
  assert.equal(calls, 1);
});

test('parseOutput rejects script blocks that are not exactly four lines, checks Section 1 and Section 3, evens header spacing', () => {
  const split = GOOD.replace('"b?"', '"' + Array(30).fill('w').join(' ') + '\n' + Array(30).fill('w').join(' ') + '?"');
  assert.ok(parseOutput(split).problems.includes('Script 2 is not exactly Script/WHO/WHY/quoted script'));
  const stray = GOOD.replace('WHO: b\n', 'WHO: b\nWHO note removed\n');
  assert.ok(parseOutput(stray).problems.includes('Script 2 is not exactly Script/WHO/WHY/quoted script'));
  const noWhy = GOOD.replace('WHY: c\n', '');
  assert.equal(parseOutput(noWhy).ok, false);
  const s1 = GOOD.replace('You closed 6 loans.', Array(70).fill('w').join(' '));
  assert.ok(parseOutput(s1).soft.some((x) => x.startsWith('Section 1 over 65 words')));
  const s3 = GOOD.replace('1. past clients from 2021 — warmest', '1. ' + Array(16).fill('w').join(' '));
  assert.ok(parseOutput(s3).soft.includes('Section 3 line 1 over 15 words: 16'));
  const p = parseOutput(GOOD);
  assert.match(p.output, /^SECTION 1 — Your Pipeline Read\n\nYou closed/);
  assert.match(p.output, /SECTION 3 — Your Who-to-Text-First List\n\n1\./);
});

test('countWords counts bracket placeholders as words and skips a lone dash', () => {
  const { countWords } = require('../lib/generate');
  assert.equal(countWords('Hey [first name], quick one — ok?'), 6);
});

test('parseOutput puts back the canonical Section 4 text and flags sections out of order', () => {
  const { SECTION_4_TEXT } = require('../lib/generate');
  const reworded = GOOD.replace("gets taught live at Tiffany's next masterclass", 'is taught at the next class');
  const p = parseOutput(reworded);
  assert.equal(p.ok, true);
  assert.ok(p.output.endsWith('SECTION 4 — Your Next Step\n\n' + SECTION_4_TEXT), p.output.slice(-300));
  const swapped = GOOD.replace('SECTION 1 — Your Pipeline Read', 'TMP').replace('SECTION 3 — Your Who-to-Text-First List', 'SECTION 1 — Your Pipeline Read').replace('TMP', 'SECTION 3 — Your Who-to-Text-First List');
  assert.ok(parseOutput(swapped).problems.includes('sections out of order'));
});

test('generate keeps a good first attempt when the retry call fails, and bounds each call by the time left', async (t) => {
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  const long = GOOD.replace('"b?"', '"' + Array(60).fill('w').join(' ') + '?"');
  let clock = 0;
  const timeouts = [];
  let calls = 0;
  const r = await generate({}, { now: () => clock, call: async (_m, { timeoutMs }) => {
    calls++; timeouts.push(timeoutMs);
    if (calls === 1) { clock += 150000; return { text: long, model: 'm' }; }
    throw new Error('overloaded');
  } });
  assert.equal(r.attempt, 1);
  assert.equal(r.soft.length, 1);
  assert.deepEqual(timeouts, [120000, 90000]);
  // A failed first call still gets the retry.
  calls = 0; clock = 0;
  const r2 = await generate({}, { now: () => clock, call: async () => { calls++; if (calls === 1) throw new Error('timeout'); return { text: GOOD, model: 'm' }; }, retryDelayMs: 0 });
  assert.equal(r2.attempt, 2);
});

test('GHL requests retry a timeout or 5xx, but not a 4xx', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const ghl = require('../lib/ghl');
  const prevToken = process.env.GHL_TOKEN;
  process.env.GHL_TOKEN = 'test-token';
  const answers = [];
  t.mock.method(globalThis, 'fetch', async () => {
    const next = answers.shift();
    if (next === 'timeout') { const e = new Error('The operation was aborted due to timeout'); e.name = 'TimeoutError'; throw e; }
    return { ok: next < 400, status: next, text: async () => '{"contact":{"id":"x"}}' };
  });
  try {
    answers.push('timeout', 502, 200);
    assert.deepEqual(await ghl.request('GET', '/contacts/x', undefined, { delays: [0, 0] }), { contact: { id: 'x' } });
    answers.push(404);
    await assert.rejects(ghl.request('GET', '/contacts/x', undefined, { delays: [0, 0] }), /HTTP 404/);
    assert.equal(answers.length, 0);
    answers.push(503, 503, 503);
    await assert.rejects(ghl.request('GET', '/contacts/x', undefined, { delays: [0, 0] }), /HTTP 503/);
  } finally {
    if (prevToken === undefined) delete process.env.GHL_TOKEN; else process.env.GHL_TOKEN = prevToken;
  }
});

test('parseOutput rejects stray text in Section 2 and 3, a sixth script, an empty script, and a short Section 3', () => {
  const has = (t, msg) => parseOutput(t).problems.some((p) => p.startsWith(msg));
  assert.ok(has(GOOD.replace('SECTION 2 — Your First 5 Video-Text Scripts\n', 'SECTION 2 — Your First 5 Video-Text Scripts\nHere you go:\n'), 'text before Script 1'));
  assert.ok(has(GOOD.replace('5. e — e', '5. e — e\nNote: text them soon.'), 'Section 3 is not exactly 5 numbered lines'));
  assert.ok(has(GOOD.replace('4. d — d\n', ''), 'Section 3 is not exactly 5 numbered lines'));
  assert.ok(has(GOOD.replace('"e?"', '"e?"\n\nScript 6\nWHO: f\nWHY: f\n"f?"'), 'expected 5 scripts'));
  assert.ok(has(GOOD.replace('"c?"', '""'), 'Script 3 is not exactly'));
  assert.ok(has(GOOD.replace('WHO: d\n', 'WHO: d\n\n'), 'Script 4 is not exactly'));
});

test('generate keeps every call inside an absolute deadline', async (t) => {
  t.mock.method(console, 'error', () => {});
  let clock = 1000;
  const timeouts = [];
  await assert.rejects(generate({}, { now: () => clock, deadline: 1000 + 100000, call: async (_m, { timeoutMs }) => { timeouts.push(timeoutMs); clock += timeoutMs; throw new Error('timeout'); } }));
  assert.deepEqual(timeouts, [100000]);
});

test('parseOutput drops a preamble before SECTION 1 and rejects scripts out of order', () => {
  const p = parseOutput('Here is your plan:\n\n' + GOOD);
  assert.equal(p.ok, true);
  assert.ok(p.output.startsWith('SECTION 1'));
  const swapped = GOOD.replace('Script 4\n', 'Script X\n').replace('Script 5\n', 'Script 4\n').replace('Script X\n', 'Script 5\n');
  assert.ok(parseOutput(swapped).problems.includes('scripts out of order'));
});
