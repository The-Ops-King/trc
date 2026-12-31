'use strict';

// Generation tests. Claude and GHL are mocked; no real keys or calls.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  parseOutput, buildUserMessage, generate, parseFollowups, generateFollowups,
  SECTION_3_CLOSE, SECTION_5_CLOSE, QUESTIONS,
} = require('../lib/generate');
const { formatOutput } = require('../lib/render');
const { verifyToken } = require('../lib/token');

const GOOD = `SECTION 1 — Your Pipeline Diagnosis
You closed about 2 loans last month, and when a buyer says "not right now" you said you just wait. That's your follow-up gap.

SECTION 2 — Your 3 People for the Next 24 Hours
1. Past clients — anniversaries: you said you haven't checked in with them since closing.
2. Neighbors — new beginnings: new move-ins on your street are a natural reason to say hi.

SECTION 3 — Your First Video Text
Your first video text to a past client with a home anniversary starts like this:
"Hey [name], I just realized it's been a year since you got the keys..."

SECTION 4 — What Tomorrow Looks Like
Tomorrow: a second video text, this time to a neighbor.
Day 3: you follow up with the people who replied.
Day 5: a few real conversations are open.

SECTION 5 — The Gap
You know who to talk to now. What's missing is the exact words (Say It), clarity on who you serve (Show It), the full 11-5 system (Send It), and someone keeping you moving.
This is exactly what we build together inside LEAP. All the trainings are unlocked the moment you join.

PRIMARY GAP: follow-up`;

const FOLLOWUPS = JSON.stringify({
  setter_brief: 'Who: Jo, solo LO\nVolume: about 2 last month; 0 reached out to in 30 days\nGap: follow-up\nLikely objection: "I can do this myself" — "I just need to be more consistent"\nOpening angle: Ask what happened with the buyers who said not right now.',
  objection: 'diy',
  emails: [1, 2, 3].map((n) => ({
    subject: 'Quick question about your plan ' + n,
    body: 'Hi Jo,\n\n' + Array(40).fill('word').join(' ') + '.\n\nTiffany',
  })),
});

// ---------- the plan ----------

test('parseOutput accepts a well-formed plan, splits off PRIMARY GAP and adds the fixed lines', () => {
  const p = parseOutput(GOOD);
  assert.deepEqual(p.problems, []);
  assert.deepEqual(p.soft, []);
  assert.equal(p.ok, true);
  assert.equal(p.primaryGap, 'follow-up');
  assert.ok(!p.output.includes('PRIMARY GAP'));
  assert.match(p.output, /^SECTION 1: Your Pipeline Diagnosis\n\nYou closed/);
  assert.ok(!/[\u2013\u2014]/.test(p.output), 'no em or en dash in the output');
  assert.ok(p.output.includes('1. Past clients (anniversaries): you said'));
  assert.ok(p.output.includes('..."\n' + SECTION_3_CLOSE + '\n\nSECTION 4'));
  assert.ok(p.output.endsWith('\n\n' + SECTION_5_CLOSE));
});

test('parseOutput puts back the canonical Section 5 line once, whether the model reworded, split or left it out', () => {
  const once = (o) => o.split(SECTION_5_CLOSE).length === 2 && o.endsWith(SECTION_5_CLOSE);
  const p = parseOutput(GOOD.replace(SECTION_5_CLOSE, 'Join LEAP today.'));
  assert.equal(p.ok, true);
  assert.ok(!p.output.includes('Join LEAP today.'));
  assert.ok(once(p.output));
  assert.ok(once(parseOutput(GOOD.replace('\n' + SECTION_5_CLOSE, '')).output));
  assert.ok(once(parseOutput(GOOD.replace(SECTION_5_CLOSE, 'This is exactly what we build together inside LEAP.\nAll the trainings are unlocked the moment you join.')).output));
  const s = parseOutput(GOOD.replace(' (Say It)', ''));
  assert.ok(s.soft.includes('Section 5 does not name Say It, Show It and Send It'));
});

test('parseOutput rejects markdown, a missing section, a bad gap, and sections out of order', () => {
  const has = (t, msg) => parseOutput(t).problems.some((p) => p.startsWith(msg));
  assert.ok(has(GOOD.replace('You closed', '**You** closed'), 'contains markdown'));
  assert.ok(has(GOOD.replace('SECTION 4 — What Tomorrow Looks Like', 'SECTION 4 — Tomorrow'), 'missing header'));
  assert.ok(has(GOOD.replace('PRIMARY GAP: follow-up', 'PRIMARY GAP: mindset'), 'missing or unknown PRIMARY GAP'));
  assert.ok(has(GOOD.replace('\n\nPRIMARY GAP: follow-up', ''), 'missing or unknown PRIMARY GAP'));
  const swapped = GOOD.replace('SECTION 1 — Your Pipeline Diagnosis', 'TMP').replace('SECTION 3 — Your First Video Text', 'SECTION 1 — Your Pipeline Diagnosis').replace('TMP', 'SECTION 3 — Your First Video Text');
  assert.ok(has(swapped, 'sections out of order'));
});

test('parseOutput accepts header variants and logs header lines (only) when headers are missing', () => {
  const v = GOOD.replace('SECTION 1 — Your Pipeline Diagnosis', '**Section 1 - Your pipeline diagnosis**').replace('SECTION 4 — What Tomorrow Looks Like', 'SECTION 4: What Tomorrow Looks Like').replace('SECTION 2 — Your 3 People for the Next 24 Hours', 'YOUR 3 PEOPLE FOR THE NEXT 24 HOURS').replace('SECTION 3 — Your First Video Text', '3. Your First Video Text');
  const p = parseOutput(v);
  assert.equal(p.ok, true, p.problems.join('; '));
  assert.ok(p.output.startsWith('SECTION 1: Your Pipeline Diagnosis\n\n'));
  const bad = parseOutput(GOOD.replace('SECTION 2 — Your 3 People for the Next 24 Hours', 'SECTION 2 — Three people'));
  assert.ok(bad.problems.includes('header lines seen: ' + JSON.stringify(['SECTION 1: Your Pipeline Diagnosis', 'SECTION 2 — Three people', 'SECTION 3: Your First Video Text', 'SECTION 4: What Tomorrow Looks Like', 'SECTION 5: The Gap'])));
  assert.ok(!bad.problems.join(' ').includes('You closed'));
});

test('no em or en dash survives: Section 2 old shape, prose dashes, number ranges', () => {
  const v = GOOD
    .replace('1. Past clients — anniversaries:', '1. Past clients – anniversaries:')
    .replace('2. Neighbors — new beginnings:', '2. Neighbors (new beginnings):')
    .replace('Day 3:', 'Day 3: a follow-up — with the 2–3 people who replied;')
  const p = parseOutput(v);
  assert.equal(p.ok, true, p.problems.join('; '));
  assert.ok(!/[\u2013\u2014]/.test(p.output), p.output);
  assert.ok(p.output.includes('1. Past clients (anniversaries): you said'));
  assert.ok(p.output.includes('2. Neighbors (new beginnings): new move-ins'));
  assert.ok(p.output.includes('Day 3: a follow-up, with the 2-3 people who replied;'));
});

test('Section 2 must be 2-3 numbered lines from the WHO and WHAT lists', () => {
  const has = (t, msg) => parseOutput(t).problems.some((p) => p.startsWith(msg));
  assert.ok(has(GOOD.replace(/2\. Neighbors.*\n/, ''), 'Section 2 is not 2-3 numbered lines'));
  assert.ok(has(GOOD.replace('2. Neighbors', '2. Neighbors\n3. Old friends — birthdays: x\n4. Church community — wins: y'), 'Section 2 is not 2-3 numbered lines'));
  assert.ok(has(GOOD.replace('1. Past clients — anniversaries', '1. Your realtor partners — anniversaries'), 'Section 2 line 1 has no category'));
  assert.ok(has(GOOD.replace('2. Neighbors — new beginnings', '2. Neighbors — just because'), 'Section 2 line 2 has no trigger'));
  assert.equal(parseOutput(GOOD.replace('natural reason to say hi.', 'natural reason to say hi.\n3. Old friends — birthdays: an easy reason to reach out')).ok, true);
  assert.ok(has(GOOD.replace('2. Neighbors — new beginnings', '2. Neighbors — window seasons'), 'Section 2 line 2 has no trigger'));
});

test('Section 3 is one lead-in and one quoted opening line, and nothing more', () => {
  const has = (t, msg) => parseOutput(t).problems.some((p) => p.startsWith(msg));
  assert.ok(has(GOOD.replace('keys..."', 'keys..."\nThen ask how the house is treating them.'), 'Section 3 is not'));
  assert.ok(has(GOOD.replace('"Hey [name], I just realized', 'Hey [name], I just realized').replace('keys..."', 'keys...'), 'Section 3 is not'));
  const longLine = '"' + Array(45).fill('w').join(' ') + '..."';
  const p = parseOutput(GOOD.replace(/^"Hey.*$/m, longLine));
  assert.ok(p.problems.some((x) => x.startsWith('Section 3 opening line reads like a full script')));
  const q = parseOutput(GOOD.replace(/^"Hey.*$/m, '"' + Array(28).fill('w').join(' ') + '..."'));
  assert.equal(q.ok, true);
  assert.ok(q.soft.includes('Section 3 opening line over 25 words: 28'));
});

test('Section 4 is exactly Tomorrow / Day 3 / Day 5', () => {
  const has = (t, msg) => parseOutput(t).problems.some((p) => p.startsWith(msg));
  assert.ok(has(GOOD.replace('Day 5: a few real conversations are open.\n', ''), 'Section 4 is not'));
  assert.ok(has(GOOD.replace('Day 3:', 'Day 2:'), 'Section 4 is not'));
  assert.ok(has(GOOD.replace('Day 5: a few real conversations are open.', 'Day 5: a few real conversations are open.\nDay 7: more.'), 'Section 4 is not'));
});

test('parseOutput rejects URLs, money and income talk, deadlines and timing details', () => {
  const has = (t, msg) => parseOutput(t).problems.some((p) => p.startsWith(msg));
  assert.ok(has(GOOD.replace('That\'s your follow-up gap.', 'See https://x.test'), 'contains a URL'));
  assert.ok(has(GOOD.replace('That\'s your follow-up gap.', 'That could be $20,000.'), 'mentions money'));
  assert.ok(has(GOOD.replace('That\'s your follow-up gap.', 'Your income will grow.'), 'mentions money'));
  assert.ok(has(GOOD.replace('You know who to talk to now.', 'The discount ends Friday.'), 'mentions a discount'));
  assert.ok(has(GOOD.replace('Tomorrow: a second video text', 'Tomorrow: at 9am, a second video text'), 'gives timing details'));
});

test('parseOutput drops a plain preamble and flags length misses as soft', () => {
  const p = parseOutput('Here is your plan:\n\n' + GOOD);
  assert.equal(p.ok, true);
  assert.ok(p.output.startsWith('SECTION 1'));
  const long = parseOutput(GOOD.replace('That\'s your follow-up gap.', Array(70).fill('w').join(' ') + '.'));
  assert.equal(long.ok, true);
  assert.ok(long.soft.some((s) => s.startsWith('Section 1 over 70 words')));
});

test('buildUserMessage labels Q1-Q10 in order, includes the first name and marks blanks', () => {
  const answers = Object.fromEntries(QUESTIONS.map(([, k], i) => [k, i === 4 ? '' : 'answer ' + (i + 1)]));
  const msg = buildUserMessage(answers, new Date('2026-12-30T18:00:00Z'), 'Jo');
  assert.ok(msg.startsWith("Today's date: December 30, 2026\n\nFirst name: Jo\n\nQ1 Loans closed last month:\nanswer 1"));
  const at = QUESTIONS.map(([label]) => msg.indexOf(label + ':'));
  assert.ok(at.every((i, k) => i > 0 && (k === 0 || i > at[k - 1])));
  assert.ok(msg.includes('Q5 Past clients or sphere contacts reached out to in the last 30 days:\n(no answer)'));
  assert.ok(buildUserMessage({}, new Date()).includes('First name: (not given)'));
  assert.equal(QUESTIONS[8][1], 'pb_what_they_tried');
});

test('buildUserMessage uses US Eastern for today (no UTC rollover in the evening)', () => {
  const msg = buildUserMessage({}, new Date('2026-12-01T03:00:00Z'));
  assert.ok(msg.startsWith("Today's date: November 30, 2026"), msg.slice(0, 40));
});

test('countWords counts bracket placeholders as words and skips a lone dash', () => {
  const { countWords } = require('../lib/generate');
  assert.equal(countWords('Hey [first name], quick one — ok?'), 6);
});

// ---------- retries and time budget ----------

test('generate retries once on a failed check, then throws', async (t) => {
  t.mock.method(console, 'error', () => {});
  let calls = 0;
  await assert.rejects(generate({}, { call: async () => { calls++; return { text: 'junk', model: 'm' }; }, retryDelayMs: 0 }), /attempt 2 failed checks/);
  assert.equal(calls, 2);
  calls = 0;
  const r = await generate({}, { call: async () => { calls++; return { text: calls === 1 ? 'junk' : GOOD, model: 'm' }; } });
  assert.equal(r.attempt, 2);
  assert.equal(r.promptVersion, require('../lib/prompt').SYSTEM_PROMPT_VERSION);
});

test('generate passes the plan prompt and the first name to the call', async () => {
  let seen;
  await generate({}, { firstName: 'Jo', call: async (m, opts) => { seen = { m, opts }; return { text: GOOD, model: 'm' }; } });
  assert.ok(seen.m.includes('First name: Jo'));
  assert.equal(seen.opts.system, require('../lib/prompt').SYSTEM_PROMPT);
  assert.equal(seen.opts.format, undefined);
});

test('generate retries a length miss and delivers the better attempt if both miss', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const one = GOOD.replace('Day 5: a few real conversations are open.', 'Day 5: ' + Array(16).fill('w').join(' '));
  const two = one.replace('Day 3: you follow up with the people who replied.', 'Day 3: ' + Array(16).fill('w').join(' '));
  let calls = 0;
  const r = await generate({}, { call: async () => { calls++; return { text: calls === 1 ? two : one, model: 'm' }; } });
  assert.equal(calls, 2);
  assert.equal(r.attempt, 2);
  assert.equal(r.soft.length, 1);
});

test('generate skips the retry when the first attempt used up the time budget', async (t) => {
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  const long = GOOD.replace('Day 5: a few real conversations are open.', 'Day 5: ' + Array(16).fill('w').join(' '));
  let clock = 0;
  let calls = 0;
  const r = await generate({}, { now: () => clock, call: async () => { calls++; clock += 200000; return { text: long, model: 'm' }; } });
  assert.equal(calls, 1);
  assert.equal(r.soft.length, 1);
  clock = 0; calls = 0;
  await assert.rejects(generate({}, { now: () => clock, call: async () => { calls++; clock += 200000; return { text: 'junk', model: 'm' }; } }));
  assert.equal(calls, 1);
});

test('generate keeps a good first attempt when the retry call fails, and bounds each call by the time left', async (t) => {
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  const long = GOOD.replace('Day 5: a few real conversations are open.', 'Day 5: ' + Array(16).fill('w').join(' '));
  let clock = 0;
  const timeouts = [];
  let calls = 0;
  const r = await generate({}, { now: () => clock, call: async (_m, { timeoutMs }) => {
    calls++; timeouts.push(timeoutMs);
    if (calls === 1) { clock += 150000; return { text: long, model: 'm' }; }
    throw new Error('overloaded');
  } });
  assert.equal(r.attempt, 1);
  assert.deepEqual(timeouts, [120000, 90000]);
  calls = 0; clock = 0;
  const r2 = await generate({}, { now: () => clock, call: async () => { calls++; if (calls === 1) throw new Error('timeout'); return { text: GOOD, model: 'm' }; }, retryDelayMs: 0 });
  assert.equal(r2.attempt, 2);
});

test('generate keeps every call inside an absolute deadline', async (t) => {
  t.mock.method(console, 'error', () => {});
  let clock = 1000;
  const timeouts = [];
  await assert.rejects(generate({}, { now: () => clock, deadline: 1000 + 100000, call: async (_m, { timeoutMs }) => { timeouts.push(timeoutMs); clock += timeoutMs; throw new Error('timeout'); } }));
  assert.deepEqual(timeouts, [100000]);
});

// ---------- setter brief + follow-up emails ----------

test('parseFollowups accepts a good reply', () => {
  const r = parseFollowups(FOLLOWUPS);
  assert.deepEqual(r.problems, []);
  assert.equal(r.ok, true);
  assert.equal(r.objection, 'diy');
  assert.equal(r.emails.length, 3);
  assert.ok(r.setterBrief.startsWith('Who: Jo'));
});

test('parseFollowups rejects bad JSON, a bad brief, the wrong number of emails and banned wording', () => {
  const has = (t, msg) => parseFollowups(t).problems.some((p) => p.startsWith(msg));
  const d = () => JSON.parse(FOLLOWUPS);
  assert.ok(has('not json', 'reply is not JSON'));
  let x = d(); x.setter_brief = 'Who: Jo';
  assert.ok(has(JSON.stringify(x), 'setter brief is not'));
  x = d(); x.emails.pop();
  assert.ok(has(JSON.stringify(x), 'expected 3 emails'));
  x = d(); x.emails[1].body = x.emails[1].body.replace('word.', 'word. Click here.');
  assert.ok(has(JSON.stringify(x), 'email 2 uses banned wording'));
  x = d(); x.emails[2].body = x.emails[2].body.replace('word.', 'https://x.test');
  assert.ok(has(JSON.stringify(x), 'email 3 contains a URL'));
  x = d(); x.emails[0].body = x.emails[0].body.replace('\n\nTiffany', '');
  assert.ok(has(JSON.stringify(x), 'email 1 does not end with Tiffany'));
  x = d(); x.emails[0].body = 'Hi Jo,\n\nToo short.\n\nTiffany';
  assert.ok(has(JSON.stringify(x), 'email 1 body is'));
  x = d(); x.objection = 'money';
  assert.ok(has(JSON.stringify(x), 'unknown objection'));
  x = d(); x.emails[0].subject = 'x'.repeat(70);
  assert.ok(parseFollowups(JSON.stringify(x)).soft.some((s) => s.startsWith('email 1 subject over 60')));
});

test('generateFollowups sends the follow-up prompt, a JSON schema and the plan', async () => {
  let seen;
  const r = await generateFollowups({}, 'THE PLAN TEXT', { firstName: 'Jo', call: async (m, opts) => { seen = { m, opts }; return { text: FOLLOWUPS, model: 'm' }; } });
  assert.equal(r.ok, true);
  assert.equal(seen.opts.system, require('../lib/prompt').FOLLOWUP_PROMPT);
  assert.equal(seen.opts.format.type, 'json_schema');
  assert.equal(seen.opts.format.schema.additionalProperties, false);
  assert.ok(seen.m.includes('THEIR 24-HOUR PLAN (what they were sent):\nTHE PLAN TEXT'));
  assert.ok(seen.m.includes('First name: Jo'));
});

test('formatOutput (older outputs) links the absolute /go/ URL stored for the email', () => {
  const html = formatOutput('Save your seat here: https://example.test/go/abc.DEF-_', '/go/abc.DEF-_');
  assert.ok(html.includes('<a class="inline-cta" href="/go/abc.DEF-_">Join LEAP</a>'));
  assert.ok(!html.includes('https://example.test/go/'));
});

// ---------- handlers ----------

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

// GHL is mocked; a POST to the app's own /api/followups answers followupsStatus.
const ALL_KEYS = QUESTIONS.map(([, k]) => k).concat([
  'pb_ai_output', 'pb_primary_gap', 'pb_seat_link', 'pb_view_link', 'pb_first_viewed_at',
  'pb_setter_brief', 'pb_objection', 'pb_email_1_subject', 'pb_email_1_body', 'pb_email_2_subject', 'pb_email_2_body', 'pb_email_3_subject', 'pb_email_3_body',
]);
// Answers for the contact: 3 filled, so the "8 or more blank" guard isn't tripped.
const SOME_ANSWERS = [{ id: 'F_Q1', value: '2' }, { id: 'F_Q9', value: 'Facebook ads' }, { id: 'F_pb_deal_sources', value: 'realtors' }];
function mockGhl(contact, { followupsStatus = 202, omit = [] } = {}) {
  const calls = [];
  global.fetch = async (url, opts) => {
    calls.push({ url, method: opts.method, headers: opts.headers, body: opts.body ? JSON.parse(opts.body) : undefined });
    const ok = (obj, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(obj) });
    if (url.endsWith('/api/followups')) return ok({}, followupsStatus);
    if (opts.method === 'GET' && /\/contacts\/[^/]+$/.test(url)) return ok({ contact });
    if (opts.method === 'GET' && /\/customFields/.test(url)) {
      const known = { pb_loans_last_month: 'F_Q1', pb_what_they_tried: 'F_Q9', pb_ai_output: 'F_OUT' };
      return ok({ customFields: ALL_KEYS.filter((k) => !omit.includes(k)).map((k) => ({ id: known[k] || 'F_' + k, fieldKey: 'contact.' + k })) });
    }
    return ok({});
  };
  return calls;
}

const req = (body, secret = 'test-webhook-secret') => ({
  method: 'POST', headers: { 'x-webhook-secret': secret }, body,
});

test('generate handler: auth, location check, clears every output, writes the plan in one PUT, starts followups', async () => {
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

  const contact = { id: 'abc', locationId: 'LOC1', firstName: 'Jo', customFields: SOME_ANSWERS };
  const calls = mockGhl(contact);
  let seen; let seenOpts; let job;
  res = fakeRes();
  await handler(req({ contactId: 'abc' }), res, {
    generate: async (answers, opts) => { seen = answers; seenOpts = opts; return { ...parseOutput(GOOD), model: 'm', attempt: 1 }; },
    waitUntil: (p) => { job = p; },
  });
  assert.equal(res.statusCode, 202);
  await job;

  assert.equal(seen.pb_loans_last_month, '2');
  assert.equal(seen.pb_what_they_tried, 'Facebook ads');
  assert.equal(seenOpts.firstName, 'Jo');
  const puts = calls.filter((c) => c.method === 'PUT');
  assert.equal(puts.length, 2);
  const cleared = puts[0].body.customFields;
  assert.ok(cleared.every((f) => f.field_value === ''));
  for (const k of ['pb_ai_output', 'pb_primary_gap', 'pb_view_link', 'pb_seat_link', 'pb_setter_brief', 'pb_objection', 'pb_email_1_subject', 'pb_email_3_body']) {
    assert.ok(cleared.some((f) => f.key === k), 'clears ' + k);
  }
  const written = Object.fromEntries(puts[1].body.customFields.map((f) => [f.key, f.field_value]));
  assert.deepEqual(Object.keys(written), ['pb_ai_output', 'pb_primary_gap', 'pb_seat_link', 'pb_view_link']);
  assert.equal(written.pb_primary_gap, 'follow-up');
  assert.match(written.pb_view_link, /^https:\/\/example\.test\/r\/abc\.[A-Za-z0-9_-]{16}$/);
  assert.equal(verifyToken(written.pb_view_link.split('/r/')[1], process.env.LINK_SECRET).contactId, 'abc');
  assert.equal(written.pb_seat_link, written.pb_view_link.replace('/r/', '/go/'));
  assert.ok(!/https?:\/\//.test(written.pb_ai_output));
  // Then the follow-ups start as their own request, after the plan is saved.
  const start = calls.findIndex((c) => c.url === 'https://example.test/api/followups');
  assert.ok(start > calls.indexOf(puts[1]));
  assert.deepEqual(calls[start].body, { contactId: 'abc' });
  assert.equal(calls[start].headers['x-webhook-secret'], 'test-webhook-secret');
});

test('generate handler: failed generation writes nothing after the clear and starts no followups', async () => {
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
  assert.equal(calls.filter((c) => c.url.endsWith('/api/followups')).length, 0);
});

test('generate handler: if followups cannot be started, the contact is tagged pb-followups-failed', async () => {
  setEnv();
  require('../lib/ghl')._resetCache();
  const { handler } = require('../api/generate');
  const calls = mockGhl({ id: 'abc', locationId: 'LOC1', customFields: SOME_ANSWERS }, { followupsStatus: 500 });
  const origErr = console.error; console.error = () => {};
  let job;
  await handler(req({ contactId: 'abc' }), fakeRes(), {
    generate: async () => ({ ...parseOutput(GOOD), model: 'm', attempt: 1 }),
    waitUntil: (p) => { job = p; },
  });
  await job;
  console.error = origErr;
  const tag = calls.find((c) => c.url.endsWith('/contacts/abc/tags'));
  assert.deepEqual(tag.body, { tags: ['pb-followups-failed'] });
});

test('followups handler: auth, writes brief + objection + 3 emails in one PUT, clears an old failed tag', async () => {
  setEnv();
  require('../lib/ghl')._resetCache();
  const { handler } = require('../api/followups');
  let res = fakeRes();
  await handler(req({ contactId: 'abc' }, 'wrong'), res);
  assert.equal(res.statusCode, 401);

  const contact = { id: 'abc', locationId: 'LOC1', firstName: 'Jo', tags: ['pb-followups-failed'], customFields: [{ id: 'F_OUT', value: 'THE PLAN' }, ...SOME_ANSWERS] };
  const calls = mockGhl(contact);
  let seen; let job;
  res = fakeRes();
  await handler(req({ contactId: 'abc' }), res, {
    generateFollowups: async (answers, plan, opts) => { seen = { answers, plan, opts }; return { ...parseFollowups(FOLLOWUPS), model: 'm', attempt: 1 }; },
    waitUntil: (p) => { job = p; },
  });
  assert.equal(res.statusCode, 202);
  await job;
  assert.equal(seen.plan, 'THE PLAN');
  assert.equal(seen.answers.pb_loans_last_month, '2');
  assert.equal(seen.opts.firstName, 'Jo');
  const puts = calls.filter((c) => c.method === 'PUT');
  assert.equal(puts.length, 1);
  assert.deepEqual(puts[0].body.customFields.map((f) => f.key), [
    'pb_setter_brief', 'pb_objection', 'pb_email_1_subject', 'pb_email_1_body', 'pb_email_2_subject', 'pb_email_2_body', 'pb_email_3_subject', 'pb_email_3_body',
  ]);
  const del = calls.find((c) => c.method === 'DELETE');
  assert.deepEqual(del.body, { tags: ['pb-followups-failed'] });
});

test('followups handler: no plan saved or a failed call writes nothing and tags pb-followups-failed', async () => {
  setEnv();
  require('../lib/ghl')._resetCache();
  const { handler } = require('../api/followups');
  const origErr = console.error; console.error = () => {};
  for (const [customFields, gen] of [
    [[], async () => { throw new Error('should not be called'); }],
    [[{ id: 'F_OUT', value: 'THE PLAN' }, ...SOME_ANSWERS], async () => { throw new Error('boom'); }],
  ]) {
    require('../lib/ghl')._resetCache();
    const calls = mockGhl({ id: 'abc', locationId: 'LOC1', tags: [], customFields });
    let job;
    await handler(req({ contactId: 'abc' }), fakeRes(), { generateFollowups: gen, waitUntil: (p) => { job = p; } });
    await job;
    assert.equal(calls.filter((c) => c.method === 'PUT').length, 0);
    assert.deepEqual(calls.find((c) => c.url.endsWith('/tags')).body, { tags: ['pb-followups-failed'] });
  }
  console.error = origErr;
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


test('a missing GHL field or an unmapped form fails the run before Claude is called', async () => {
  setEnv();
  const { handler } = require('../api/generate');
  const origErr = console.error; const errs = []; console.error = (m) => errs.push(String(m));
  try {
    for (const [opts, contactFields, msg] of [
      [{ omit: ['pb_email_2_body'] }, SOME_ANSWERS, 'GHL has no custom field for: pb_email_2_body'],
      [{ omit: ['pb_primary_gap'] }, SOME_ANSWERS, 'GHL has no custom field for: pb_primary_gap'],
      [{}, [{ id: 'F_Q1', value: '2' }], '9 of 10 answers are blank'],
    ]) {
      require('../lib/ghl')._resetCache();
      const calls = mockGhl({ id: 'abc', locationId: 'LOC1', customFields: contactFields }, opts);
      let called = false; let job;
      await handler(req({ contactId: 'abc' }), fakeRes(), { generate: async () => { called = true; }, waitUntil: (p) => { job = p; } });
      await job;
      if (!opts.omit || !opts.omit.includes('pb_email_2_body')) assert.equal(called, false, msg);
      if (opts.omit && opts.omit.includes('pb_email_2_body')) {
        // The plan side doesn't write email fields, so it goes ahead; the followups run catches it.
        continue;
      }
      assert.ok(errs.some((e) => e.includes(msg)), msg);
      assert.equal(calls.filter((c) => c.method === 'PUT').length, 1);
    }
    require('../lib/ghl')._resetCache();
    const fcalls = mockGhl({ id: 'abc', locationId: 'LOC1', tags: [], customFields: [{ id: 'F_OUT', value: 'PLAN' }, ...SOME_ANSWERS] }, { omit: ['pb_email_2_body'] });
    let job;
    await require('../api/followups').handler(req({ contactId: 'abc' }), fakeRes(), { generateFollowups: async () => { throw new Error('should not run'); }, waitUntil: (p) => { job = p; } });
    await job;
    assert.ok(errs.some((e) => e.includes('GHL has no custom field for: pb_email_2_body')));
    assert.deepEqual(fcalls.find((c) => c.url.endsWith('/tags')).body, { tags: ['pb-followups-failed'] });
  } finally {
    console.error = origErr;
  }
});

test('noDashes leaves no stray commas by quotes, colons or line ends; Section 2 and 4 shapes are kept', () => {
  const { noDashes, section2Line, section4Line } = require('../lib/generate');
  assert.equal(noDashes('"Hey [name], it\'s been a year since you got the keys —"'), '"Hey [name], it\'s been a year since you got the keys"');
  assert.equal(noDashes('"Hey [name], it\'s been a year since... —"'), '"Hey [name], it\'s been a year since..."');
  assert.equal(noDashes('"— Hey [name], it\'s been a year..."'), '"Hey [name], it\'s been a year..."');
  assert.equal(noDashes('You said "I just wait —" and that\'s the gap.'), 'You said "I just wait" and that\'s the gap.');
  assert.equal(noDashes('Tomorrow: — a second video text.'), 'Tomorrow: a second video text.');
  assert.equal(noDashes('You wait — and wait.'), 'You wait, and wait.');
  assert.equal(noDashes('From 2–3 loans, a follow-up, low-pressure 11-5 plan'), 'From 2-3 loans, a follow-up, low-pressure 11-5 plan');
  assert.equal(section2Line('1. Past clients (anniversaries) - you said: nothing.'), '1. Past clients (anniversaries) - you said: nothing.');
  assert.equal(section2Line('1. Neighbors (new move-ins - fresh starts): x'), '1. Neighbors (new move-ins - fresh starts): x');
  assert.equal(section2Line('1. Former co-workers - celebrations: why'), '1. Former co-workers (celebrations): why');
  assert.equal(section4Line('Tomorrow — a text to a neighbor.'), 'Tomorrow: a text to a neighbor.');
});
