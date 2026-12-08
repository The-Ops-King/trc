'use strict';

// Writes a contact's 11-5 Pipeline Builder output with Claude (prompt version in lib/prompt.js).
// Config comes from process.env only:
//   ANTHROPIC_API_KEY  required. One key, easy to swap when the company takes over billing.
//   PB_MODEL           optional, default claude-opus-5-5.
//   PB_EFFORT          optional, low | medium | high | xhigh | max, default medium.

const { Anthropic } = require('@anthropic-ai/sdk');
const { SYSTEM_PROMPT, SYSTEM_PROMPT_VERSION } = require('./prompt');

const DEFAULT_MODEL = 'claude-opus-5-5';
const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);

// The 7 form answers, in the order and with the labels the prompt expects.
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
// US Eastern, so an evening submission on the West Coast doesn't read as tomorrow
// for most of the country (UTC rolls over at 4-5pm Pacific).
function buildUserMessage(answers, now = new Date()) {
  const today = now.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/New_York' });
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
// { ok, problems, soft, output, sphereSegment, words }: problems are shape failures, soft are
// missed length limits, and output has the SPHERE SEGMENT line removed and one blank line
// after each section header, so every output is laid out the same way.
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

  let output = kept.join('\n');
  for (const h of REQUIRED_HEADERS) output = output.replace(new RegExp('^(' + h + ')[ \\t]*\\n+', 'm'), '$1\n\n');
  output = output.replace(/\n{3,}/g, '\n\n').trim();
  const words = countWords(clean);
  if (words > 650) problems.push('too long: ' + words + ' words');

  // Length limits from the prompt. These are "soft": a miss triggers the retry, but if
  // the retry also misses only soft limits, the better attempt is still delivered
  // (a script a few words long is fine to send; a broken shape is not).
  const soft = [];
  if (words > 575) soft.push('over 575 words: ' + words);

  const section = (n) => {
    const start = clean.indexOf(REQUIRED_HEADERS[n - 1]);
    if (start < 0) return '';
    const from = start + REQUIRED_HEADERS[n - 1].length;
    const end = n < REQUIRED_HEADERS.length ? clean.indexOf(REQUIRED_HEADERS[n], from) : -1;
    return clean.slice(from, end < 0 ? undefined : end).trim();
  };

  const s1 = countWords(section(1));
  if (s1 > 65) soft.push('Section 1 over 65 words: ' + s1);

  // Each script block runs from its "Script N" line to the next one (or the end of Section 2),
  // so a script split over several lines is counted whole.
  const blocks = section(2).split(/^(?=Script \d\s*$)/m).filter((b) => /^Script \d/.test(b));
  for (const block of blocks) {
    const n = block.match(/^Script (\d)/)[1];
    const who = (block.match(/^WHO:(.*)$/m) || [, ''])[1];
    const why = (block.match(/^WHY:(.*)$/m) || [, ''])[1];
    const body = block.split('\n').filter((l) => l.trim() && !/^(Script \d|WHO:|WHY:)/.test(l.trim())).join(' ');
    if (countWords(who) > 10) soft.push('Script ' + n + ' WHO over 10 words: ' + countWords(who));
    if (countWords(why) > 15) soft.push('Script ' + n + ' WHY over 15 words: ' + countWords(why));
    if (countWords(body) > 55) soft.push('Script ' + n + ' over 55 words: ' + countWords(body));
    if (!countWords(body)) problems.push('Script ' + n + ' is empty');
  }

  for (const line of section(3).split('\n')) {
    const item = line.match(/^\s*(\d)\.\s+(.*)$/);
    if (item && countWords(item[2]) > 15) soft.push('Section 3 line ' + item[1] + ' over 15 words: ' + countWords(item[2]));
  }

  return { ok: problems.length === 0, problems, soft, output, sphereSegment, words };
}

// Words as a reader counts them: "[first name]" is two, a lone dash is none.
function countWords(text) {
  return String(text || '').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

function client() {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set');
  return new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 110 * 1000, maxRetries: 1 });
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

// Generates and validates, with one retry if the shape is wrong or a length limit is missed.
// Throws if neither attempt has a valid shape, so nothing malformed ever reaches a prospect.
// If both have a valid shape but miss a length limit, delivers the one with fewer misses.
// The whole job must finish inside Vercel's 300 s waitUntil budget, so the retry only
// starts if the first attempt left enough time for a second one.
const RETRY_CUTOFF_MS = 140 * 1000;
async function generate(answers, { call = callClaude, now = Date.now } = {}) {
  const userMessage = buildUserMessage(answers);
  const started = now();
  let last;
  let best;
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (attempt === 2 && now() - started > RETRY_CUTOFF_MS) {
      console.error('generate: no time left for a retry');
      break;
    }
    const { text, model, usage } = await call(userMessage);
    const parsed = { ...parseOutput(text), model, usage, attempt, promptVersion: SYSTEM_PROMPT_VERSION };
    if (parsed.ok && parsed.soft.length === 0) return parsed;
    if (parsed.ok) {
      console.warn('generate: attempt ' + attempt + ' missed length limits: ' + parsed.soft.join('; '));
      if (!best || parsed.soft.length < best.soft.length) best = parsed;
    } else {
      console.error('generate: attempt ' + attempt + ' failed checks: ' + parsed.problems.join('; '));
    }
    last = parsed;
  }
  if (best) return best;
  throw new Error('output failed checks: ' + last.problems.join('; '));
}

module.exports = { QUESTIONS, buildUserMessage, parseOutput, generate, fixAcronyms, countWords, DEFAULT_MODEL };
