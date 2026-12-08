'use strict';

// Writes a contact's 11-5 Pipeline Builder output with Claude (prompt v2.1).
// Config comes from process.env only:
//   ANTHROPIC_API_KEY  required. One key, easy to swap when the company takes over billing.
//   PB_MODEL           optional, default claude-opus-5-5.
//   PB_EFFORT          optional, low | medium | high, default medium.

const { Anthropic } = require('@anthropic-ai/sdk');
const { SYSTEM_PROMPT } = require('./prompt');

const DEFAULT_MODEL = 'claude-opus-5-5';
const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);

// The 7 form answers, in the order and with the labels prompt v2.1 expects.
const QUESTIONS = [
  ['Q1 Loans closed in the last 3 months', 'pb_loans_closed_last_3_months'],
  ['Q2 Where most of their business comes from', 'pb_business_source'],
  ['Q3 Database size', 'pb_database_size'],
  ['Q4 Biggest marketing frustration', 'pb_marketing_frustration'],
  ["Q5 What they've tried, what worked, what didn't", 'pb_what_they_tried'],
  ['Q6 Market: area, price range, who\'s buying', 'pb_market'],
  ['Q7 What would be different if the next 90 days went exactly right', 'pb_90_day_goal'],
];

const MAX_ANSWER_CHARS = 2000;

// Today's date goes first so the model can do time math ("licensed in August")
// instead of guessing; the prompt tells it to bracket anything it can't work out.
function buildUserMessage(answers, now = new Date()) {
  const today = now.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const body = QUESTIONS.map(([label, key]) => {
    const raw = String(answers[key] || '').replace(/\r\n?/g, '\n').trim().slice(0, MAX_ANSWER_CHARS);
    return `${label}:\n${raw || '(no answer)'}`;
  }).join('\n\n');
  return `Today's date: ${today}\n\n${body}`;
}

// The segment is dropped into sentences in later emails, so it is lowercase,
// but mortgage acronyms must keep their capitals ("usda buyers" reads wrong).
const ACRONYMS = ['USDA', 'VA', 'FHA', 'DSCR', 'HELOC', 'HOA', 'CPA'];
function fixAcronyms(text) {
  return ACRONYMS.reduce((t, a) => t.replace(new RegExp(`\\b${a}(s?)\\b`, 'gi'), (m, s) => a + s.toLowerCase()), text);
}

const REQUIRED_HEADERS = [
  'SECTION 1 — Your Pipeline Read',
  'SECTION 2 — Your First 5 Video-Text Scripts',
  'SECTION 3 — Your Who-to-Text-First List',
  'SECTION 4 — Your Next Step',
];

// Checks the shape the workflow and the page rely on. Returns
// { ok, problems, output, sphereSegment } where output has the SPHERE SEGMENT line removed.
function parseOutput(text) {
  const problems = [];
  const clean = String(text || '').replace(/\r\n?/g, '\n').trim();

  for (const h of REQUIRED_HEADERS) {
    if (!clean.includes(h)) problems.push('missing header: ' + h);
  }
  for (let n = 1; n <= 5; n++) {
    if (!new RegExp('^Script ' + n + '\\s*$', 'm').test(clean)) problems.push('missing Script ' + n);
  }
  if (!clean.includes('[webinar link]')) problems.push('missing [webinar link]');
  if (/\*\*|^#{1,6}\s/m.test(clean)) problems.push('contains markdown');

  const lines = clean.split('\n');
  let sphereSegment = '';
  const kept = [];
  for (const line of lines) {
    const m = line.match(/^\s*SPHERE SEGMENT:\s*(.*)$/i);
    if (m) sphereSegment = fixAcronyms(m[1].trim().replace(/[.\s]+$/, ''));
    else kept.push(line);
  }
  if (!sphereSegment) problems.push('missing SPHERE SEGMENT line');

  const output = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const words = clean.split(/\s+/).filter(Boolean).length;
  if (words > 650) problems.push('too long: ' + words + ' words');

  return { ok: problems.length === 0, problems, output, sphereSegment, words };
}

function client() {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set');
  return new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 120 * 1000 });
}

async function callClaude(userMessage) {
  const model = process.env.PB_MODEL || DEFAULT_MODEL;
  const effort = EFFORTS.has(process.env.PB_EFFORT) ? process.env.PB_EFFORT : 'medium';
  const response = await client().beta.messages.create({
    model,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort },
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: userMessage }],
  });
  if (response.stop_reason === 'refusal') {
    const cat = response.stop_details && response.stop_details.category;
    throw new Error('Claude declined the request' + (cat ? ' (' + cat + ')' : ''));
  }
  if (response.stop_reason === 'max_tokens') throw new Error('Claude hit max_tokens');
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return { text, model: response.model, usage: response.usage };
}

// Generates and validates, with one retry if the shape is wrong.
// Throws if both attempts fail, so nothing malformed ever reaches a prospect.
async function generate(answers, { call = callClaude } = {}) {
  const userMessage = buildUserMessage(answers);
  let last;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const { text, model, usage } = await call(userMessage);
    const parsed = parseOutput(text);
    if (parsed.ok) return { ...parsed, model, usage, attempt };
    last = parsed;
    console.error('generate: attempt ' + attempt + ' failed checks: ' + parsed.problems.join('; '));
  }
  throw new Error('output failed checks twice: ' + last.problems.join('; '));
}

module.exports = { QUESTIONS, buildUserMessage, parseOutput, generate, fixAcronyms, DEFAULT_MODEL };
