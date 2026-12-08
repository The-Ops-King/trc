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

// Section 4 is fixed copy (the call to action). The model is told to output it exactly;
// the parser puts the canonical text back regardless, so a reworded CTA can never ship.
const SECTION_4_TEXT = "These 5 scripts are the first move in the 11-5 Method. The full system — all 11 texts, the 5 follow-ups, and how to run it daily — gets taught live at Tiffany's next masterclass. Save your seat here: [webinar link]";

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
  // Anything the model writes before the first header (a preamble like "Here is your plan:")
  // is dropped: the delivered text always starts at SECTION 1.
  // Only plain text is dropped: a preamble with a header or markdown in it is left in place so
  // the order and markdown checks below still see it.
  let clean = String(text || '').replace(/\r\n?/g, '\n').trim();
  const firstHeader = clean.indexOf(REQUIRED_HEADERS[0]);
  const preamble = firstHeader > 0 ? clean.slice(0, firstHeader) : '';
  if (preamble && !/SECTION|\*|#/.test(preamble)) clean = clean.slice(firstHeader);

  for (const h of REQUIRED_HEADERS) {
    if (!clean.includes(h)) problems.push('missing header: ' + h);
  }
  const at = REQUIRED_HEADERS.map((h) => clean.indexOf(h));
  if (at.every((i) => i >= 0) && !at.every((i, k) => k === 0 || i > at[k - 1])) problems.push('sections out of order');
  for (let n = 1; n <= 5; n++) {
    if (!new RegExp('^Script ' + n + '\\s*$', 'm').test(clean)) problems.push('missing Script ' + n);
  }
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
  const s4 = output.indexOf(REQUIRED_HEADERS[3]);
  if (s4 >= 0) output = output.slice(0, s4) + REQUIRED_HEADERS[3] + '\n\n' + SECTION_4_TEXT;
  output = output.replace(/\n[ \t]*(?=\n)/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const words = countWords(output) + countWords('SPHERE SEGMENT: ' + sphereSegment);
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

  // Each script block must be exactly four lines: "Script N", "WHO: ...", "WHY: ..." and the
  // quoted script on one line. Anything else (a stray note, a missing line, a script split
  // over lines) is a shape failure, because the block is shown to the prospect as written.
  const s2 = section(2);
  const parts = s2.split(/^(?=Script \d\s*$)/m);
  if (parts[0] && !/^Script \d/.test(parts[0]) && parts[0].trim()) problems.push('text before Script 1');
  const blocks = parts.filter((b) => /^Script \d/.test(b));
  if (blocks.length !== 5) problems.push('expected 5 scripts, got ' + blocks.length);
  else if (blocks.some((b, i) => !b.startsWith('Script ' + (i + 1)))) problems.push('scripts out of order');
  for (const block of blocks) {
    const n = block.match(/^Script (\d)/)[1];
    const lines = block.trim().split('\n').map((l) => l.trim());
    const [, whoLine = '', whyLine = '', body = ''] = lines;
    if (lines.length !== 4 || !/^WHO:/.test(whoLine) || !/^WHY:/.test(whyLine) || !/^["“].*["”]$/.test(body) || !countWords(body)) {
      problems.push('Script ' + n + ' is not exactly Script/WHO/WHY/quoted script');
      continue;
    }
    const who = whoLine.slice(4);
    const why = whyLine.slice(4);
    if (countWords(who) > 10) soft.push('Script ' + n + ' WHO over 10 words: ' + countWords(who));
    if (countWords(why) > 15) soft.push('Script ' + n + ' WHY over 15 words: ' + countWords(why));
    if (countWords(body) > 55) soft.push('Script ' + n + ' over 55 words: ' + countWords(body));
  }

  // Section 3: exactly five numbered lines, 1-5 in order, and nothing else.
  const s3 = section(3).split('\n').map((l) => l.trim()).filter(Boolean);
  if (s3.length !== 5 || !s3.every((l, i) => l.startsWith(i + 1 + '. '))) problems.push('Section 3 is not exactly 5 numbered lines');
  s3.forEach((line, i) => {
    const words = countWords(line.replace(/^\d+\.\s*/, ''));
    if (words > 15) soft.push('Section 3 line ' + (i + 1) + ' over 15 words: ' + words);
  });

  return { ok: problems.length === 0, problems, soft, output, sphereSegment, words };
}

// Words as a reader counts them: "[first name]" is two, a lone dash is none.
function countWords(text) {
  return String(text || '').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

function client() {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set');
  // No SDK-level retries: generate() owns retries, so it can keep every call inside the time budget.
  return new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 0 });
}

async function callClaude(userMessage, { timeoutMs = 120 * 1000 } = {}) {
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
  }, { timeout: timeoutMs });
  if (response.stop_reason === 'refusal') {
    const cat = response.stop_details && response.stop_details.category;
    throw new Error('Claude declined the request' + (cat ? ' (' + cat + ')' : ''));
  }
  if (response.stop_reason === 'max_tokens') throw new Error('Claude hit max_tokens');
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return { text, model: response.model, usage: response.usage };
}

// Generates and validates, with one retry if the shape is wrong, a length limit is missed,
// or the call itself fails (timeout, overload, refusal).
// Every call is bounded by the time left before `deadline` (absolute ms; api/generate.js sets
// it from when the request arrived, so the GHL calls before and after fit inside Vercel's
// 300 s limit). A retry only starts if at least MIN_RETRY_MS is left.
// Returns the first attempt that passes everything; otherwise the attempt with a good shape and
// the fewest length misses. Throws only if no attempt had a good shape, so nothing malformed
// ever reaches a prospect.
const BUDGET_MS = 240 * 1000;
const PER_CALL_MS = 120 * 1000;
const MIN_RETRY_MS = 60 * 1000;
async function generate(answers, { call = callClaude, now = Date.now, deadline, retryDelayMs = 2000 } = {}) {
  const userMessage = buildUserMessage(answers);
  const end = deadline || now() + BUDGET_MS;
  let best;
  let lastError = 'no attempt ran';
  for (let attempt = 1; attempt <= 2; attempt++) {
    const left = end - now();
    if (left < MIN_RETRY_MS && (attempt === 2 || left <= 0)) {
      console.error('generate: no time left for a retry');
      break;
    }
    let reply;
    try {
      reply = await call(userMessage, { timeoutMs: Math.min(PER_CALL_MS, left) });
    } catch (err) {
      lastError = 'attempt ' + attempt + ' call failed: ' + (err && err.message);
      console.error('generate: ' + lastError);
      if (attempt === 1) await new Promise((r) => setTimeout(r, retryDelayMs));
      continue;
    }
    const { text, model, usage } = reply;
    const parsed = { ...parseOutput(text), model, usage, attempt, promptVersion: SYSTEM_PROMPT_VERSION };
    if (parsed.ok && parsed.soft.length === 0) return parsed;
    if (parsed.ok) {
      console.warn('generate: attempt ' + attempt + ' missed length limits: ' + parsed.soft.join('; '));
      if (!best || parsed.soft.length < best.soft.length) best = parsed;
    } else {
      lastError = 'attempt ' + attempt + ' failed checks: ' + parsed.problems.join('; ');
      console.error('generate: ' + lastError);
    }
  }
  if (best) return best;
  throw new Error(lastError);
}

module.exports = { SECTION_4_TEXT, QUESTIONS, buildUserMessage, parseOutput, generate, fixAcronyms, countWords, DEFAULT_MODEL };
