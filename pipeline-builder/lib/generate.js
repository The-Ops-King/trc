'use strict';

// Writes a contact's 24-Hour Borrower Conversation Plan, and then their setter brief and 3 follow-up
// emails, with Claude (prompt versions in lib/prompt.js).
// Config comes from process.env only:
//   ANTHROPIC_API_KEY  required. One key, easy to swap when the company takes over billing.
//   PB_MODEL           optional, default claude-opus-5-5.
//   PB_EFFORT          optional, low | medium | high | xhigh | max, default medium.

const { Anthropic } = require('@anthropic-ai/sdk');
const { SYSTEM_PROMPT, SYSTEM_PROMPT_VERSION, FOLLOWUP_PROMPT, FOLLOWUP_PROMPT_VERSION } = require('./prompt');

const DEFAULT_MODEL = 'claude-opus-5-5';
const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);

// The 10 form answers, in the order and with the labels the prompt expects.
// Q9 reuses the field the no-show version already had ("what they've tried").
const QUESTIONS = [
  ['Q1 Loans closed last month', 'pb_loans_last_month'],
  ['Q2 Where most of those deals came from', 'pb_deal_sources'],
  ['Q3 What happens when a buyer says "after the holidays" or "not right now"', 'pb_not_right_now_response'],
  ['Q4 Their follow-up process for those buyers, or what they do instead', 'pb_follow_up_process'],
  ['Q5 Past clients or sphere contacts reached out to in the last 30 days', 'pb_outreach_last_30_days'],
  ['Q6 What they post or send to stay visible to borrowers', 'pb_visibility'],
  ['Q7 Where their next 3 loans would come from if 3 realtor partners stopped referring', 'pb_realtor_gut_check'],
  ['Q8 The biggest thing slowing their pipeline down right now', 'pb_biggest_slowdown'],
  ["Q9 What they've already tried to fix it", 'pb_what_they_tried'],
  ['Q10 When they last reached out to a past client just to check in', 'pb_last_check_in'],
];

const MAX_ANSWER_CHARS = 2000;

function cleanAnswer(v) {
  return String(v || '').replace(/\r\n?/g, '\n').trim().slice(0, MAX_ANSWER_CHARS);
}

// Today's date goes first so the model can do time math ("last checked in in August").
// US Eastern, so an evening submission on the West Coast doesn't read as tomorrow.
function buildUserMessage(answers, now = new Date(), firstName = '') {
  const today = now.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/New_York' });
  const body = QUESTIONS.map(([label, key]) => `${label}:\n${cleanAnswer(answers[key]) || '(no answer)'}`).join('\n\n');
  const name = cleanAnswer(firstName).slice(0, 60);
  return `Today's date: ${today}\n\nFirst name: ${name || '(not given)'}\n\n${body}`;
}

// The closing line of Section 5 is fixed copy from the build guide. The model is told to write it
// exactly; the parser puts the canonical text back regardless, so a reworded CTA can never ship.
const SECTION_5_CLOSE = 'This is exactly what we build together inside LEAP. All the trainings are unlocked the moment you join.';
// Section 3 stops after the opening line; this fixed line (build guide wording) is what follows it.
const SECTION_3_CLOSE = "What you say in the next 15 seconds decides whether they reply. That's the part we hand you word-for-word inside LEAP.";

// Headers use a colon, never a dash: no em or en dash reaches a lead (Tyler's rule for anything public).
const REQUIRED_HEADERS = [
  'SECTION 1: Your Pipeline Diagnosis',
  'SECTION 2: Your 3 People for the Next 24 Hours',
  'SECTION 3: Your First Video Text',
  'SECTION 4: What Tomorrow Looks Like',
  'SECTION 5: The Gap',
];

// Takes every em and en dash out of a line of plan text. A number range keeps a hyphen ("2-3");
// a dash right after a colon or an opening quote, or right before a closing quote, a bracket or
// the end of the line, is dropped; any other dash becomes a comma.
function noDashes(line) {
  return String(line)
    .replace(/(\d)\s*[\u2013\u2014]\s*(\d)/g, '$1-$2')
    .replace(/(:|["\u201c(\[])\s*[\u2013\u2014]+\s*/g, (m, p) => (p === ':' ? ': ' : p))
    .replace(/\s*[\u2013\u2014]+\s*(?=["\u201d)\]]|$)/g, '')
    .replace(/\s*[\u2013\u2014]+\s*/g, ', ')
    .replace(/,\s*([,.:;!?])/g, '$1')
    .replace(/^,\s*/, '');
}

// A Section 2 line reads "1. Past clients (anniversaries): why". A model that writes the old
// "Past clients - anniversaries:" shape is put into this one before any other dash is removed.
// A line already in the new shape (a bracket before its colon) is left alone.
function section2Line(line) {
  const m = String(line).match(/^(\d+\.\s*)([^:(\u2013\u2014]+?)\s+[-\u2013\u2014]+\s+([^:(]+?):\s*(.*)$/);
  return noDashes(m ? `${m[1]}${m[2]} (${m[3]}): ${m[4]}` : line);
}

// A Section 4 line written "Tomorrow - a text" gets its colon back ("Tomorrow: a text").
function section4Line(line) {
  return noDashes(String(line).replace(/^(Tomorrow|Day \d+)\s*[-\u2013\u2014]+\s*/i, '$1: '));
}

const GAPS = ['follow-up', 'visibility', 'realtor-dependency', 'lead-gen'];
const WHO = ['past client', 'neighbor', 'complimentary business', 'former colleague', 'former co-worker', 'former coworker', 'school', 'sports', 'church', 'community', 'old friend', 'friend'];
const WHAT = /birthday|anniversar|celebrat|success|\bwins?\b|new beginning/i;

// Things the plan must never contain, checked in code as well as in the prompt.
const BANNED = [
  [/https?:\/\/|www\./i, 'contains a URL'],
  [/\$\s?\d|\bincome\b|\bguarantee/i, 'mentions money, income or a guarantee'],
  [/\bdiscount\b|\bdeadline\b|\bbonus\b|\blimited time\b/i, 'mentions a discount, deadline or bonus'],
  [/\b(?:[1-9]|1[0-2])\s?(?:am|pm)\b|\bmonday\b|\btuesday\b|\bwednesday\b|\bthursday\b|\bfriday\b|\bsaturday\b|\bsunday\b/i, 'gives timing details'],
];

// Checks the shape the workflow and the page rely on. Returns
// { ok, problems, soft, output, primaryGap, words }: problems are shape or rule failures, soft are
// missed length limits, and output has the PRIMARY GAP line removed, one blank line after each
// header and the fixed lines put back, so every plan is laid out the same way.
function parseOutput(text) {
  const problems = [];
  let clean = String(text || '').replace(/\r\n?/g, '\n').trim();
  // A plain preamble ("Here is your plan:") is dropped; one with markdown or a header stays so
  // the checks below still see it.
  const firstHeader = clean.indexOf(REQUIRED_HEADERS[0]);
  const preamble = firstHeader > 0 ? clean.slice(0, firstHeader) : '';
  if (preamble && !/SECTION|\*|#/.test(preamble)) clean = clean.slice(firstHeader);

  // Header lines are put in their canonical form whatever dash, colon, case or markdown the model
  // used ("Section 1 - Your pipeline diagnosis", "1. Your Pipeline Diagnosis" or the bare title all count).
  const titles = REQUIRED_HEADERS.map((h) => h.replace(/^SECTION \d: /, '').toLowerCase());
  clean = clean.split('\n').map((line) => {
    const bare = line.replace(/[*#_]/g, '').trim();
    const m = bare.match(/^(?:SECTION\s*)?(\d)?\s*[—–\-:.)]*\s*(.+?)\s*:?$/i);
    if (!m) return line;
    const i = titles.indexOf(m[2].toLowerCase());
    if (i < 0 || (m[1] && Number(m[1]) !== i + 1)) return line;
    return REQUIRED_HEADERS[i];
  }).join('\n');
  for (const h of REQUIRED_HEADERS) if (!clean.includes(h)) problems.push('missing header: ' + h);
  if (problems.length) {
    // Only header-like lines are logged (never the plan text), so a format miss can be diagnosed.
    const seen = clean.split('\n').filter((l) => /section|diagnosis|people|video text|tomorrow|the gap/i.test(l) && countWords(l) <= 8).map((l) => l.trim().slice(0, 60));
    problems.push('header lines seen: ' + (JSON.stringify(seen.slice(0, 8)) || '[]'));
  }
  const at = REQUIRED_HEADERS.map((h) => clean.indexOf(h));
  if (at.every((i) => i >= 0) && !at.every((i, k) => k === 0 || i > at[k - 1])) problems.push('sections out of order');
  if (/\*\*|^#{1,6}\s|^\s*[-•*]\s/m.test(clean)) problems.push('contains markdown');

  let primaryGap = '';
  const kept = [];
  for (const line of clean.split('\n')) {
    const m = line.match(/^\s*PRIMARY GAP:\s*(.*)$/i);
    if (m) primaryGap = m[1].trim().toLowerCase().replace(/[.\s]+$/, '');
    else kept.push(line);
  }
  if (!GAPS.includes(primaryGap)) problems.push('missing or unknown PRIMARY GAP: ' + (primaryGap || '(none)'));
  clean = kept.join('\n').trim();

  const section = (n) => {
    const start = clean.indexOf(REQUIRED_HEADERS[n - 1]);
    if (start < 0) return '';
    const from = start + REQUIRED_HEADERS[n - 1].length;
    const end = n < REQUIRED_HEADERS.length ? clean.indexOf(REQUIRED_HEADERS[n], from) : -1;
    return clean.slice(from, end < 0 ? undefined : end).trim();
  };
  const linesOf = (s) => s.split('\n').map((l) => l.trim()).filter(Boolean);
  const soft = [];

  // Section 1: 2-3 sentences, 70 words.
  const s1 = section(1).split('\n').map((l) => (l.trim() ? noDashes(l.trim()) : '')).join('\n').trim();
  if (!s1) problems.push('Section 1 is empty');
  if (countWords(s1) > 70) soft.push('Section 1 over 70 words: ' + countWords(s1));

  // Section 2: 2 or 3 numbered lines, each a WHO category with a WHAT trigger.
  const s2 = linesOf(section(2)).map(section2Line);
  if (s2.length < 2 || s2.length > 3 || !s2.every((l, i) => l.startsWith(i + 1 + '. '))) {
    problems.push('Section 2 is not 2-3 numbered lines');
  }
  s2.forEach((line, i) => {
    const low = line.toLowerCase();
    if (!WHO.some((w) => low.includes(w))) problems.push('Section 2 line ' + (i + 1) + ' has no category from the WHO list');
    if (!WHAT.test(line)) problems.push('Section 2 line ' + (i + 1) + ' has no trigger from the WHAT list');
    const w = countWords(line.replace(/^\d+\.\s*/, ''));
    if (w > 30) soft.push('Section 2 line ' + (i + 1) + ' over 30 words: ' + w);
  });

  // Section 3: a lead-in sentence, then one quoted opening line, then nothing (the fixed close is ours).
  const s3 = linesOf(section(3)).map(noDashes);
  const quoted = s3.filter((l) => /^["“].*["”]$/.test(l));
  if (s3.length !== 2 || quoted.length !== 1 || s3[1] !== quoted[0]) {
    problems.push('Section 3 is not one lead-in line and one quoted opening line');
  } else {
    const w = countWords(quoted[0]);
    if (w > 25) soft.push('Section 3 opening line over 25 words: ' + w);
    if (w > 40) problems.push('Section 3 opening line reads like a full script: ' + w + ' words');
  }

  // Section 4: exactly Tomorrow / Day 3 / Day 5.
  const s4 = linesOf(section(4)).map(section4Line);
  const labels = ['Tomorrow:', 'Day 3:', 'Day 5:'];
  if (s4.length !== 3 || !s4.every((l, i) => l.startsWith(labels[i]))) problems.push('Section 4 is not exactly Tomorrow / Day 3 / Day 5');
  s4.forEach((l, i) => {
    const w = countWords(l.replace(/^[^:]*:/, ''));
    if (w > 15) soft.push('Section 4 line ' + (i + 1) + ' over 15 words: ' + w);
  });

  // Section 5: the soft sentences, then the fixed line (put back by us).
  // Any closing-style line the model wrote (exact, reworded or split) is dropped; ours goes back on.
  const s5body = linesOf(section(5)).map(noDashes).filter((l) => !/inside LEAP|trainings are unlocked|moment you join|join LEAP/i.test(l)).join('\n').trim();
  if (!/Say It/.test(s5body) || !/Show It/.test(s5body) || !/Send It/.test(s5body)) soft.push('Section 5 does not name Say It, Show It and Send It');
  if (!s5body) problems.push('Section 5 has no text before the closing line');
  if (countWords(s5body) > 60) soft.push('Section 5 over 60 words: ' + countWords(s5body));

  for (const [re, why] of BANNED) if (re.test(clean)) problems.push(why);

  // Rebuild the output in the canonical layout.
  const blocks = [
    [REQUIRED_HEADERS[0], s1],
    [REQUIRED_HEADERS[1], s2.join('\n')],
    [REQUIRED_HEADERS[2], s3.concat(SECTION_3_CLOSE).join('\n')],
    [REQUIRED_HEADERS[3], s4.join('\n')],
    [REQUIRED_HEADERS[4], s5body + '\n\n' + SECTION_5_CLOSE],
  ];
  const output = blocks.map(([h, b]) => h + '\n\n' + String(b).replace(/\n{3,}/g, '\n\n').trim()).join('\n\n');
  const words = countWords(output);
  if (words > 480) problems.push('too long: ' + words + ' words');
  if (words > 420) soft.push('over 420 words: ' + words);

  return { ok: problems.length === 0, problems, soft, output, primaryGap, words };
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

async function callClaude(userMessage, { timeoutMs = 120 * 1000, system = SYSTEM_PROMPT, format } = {}) {
  const model = process.env.PB_MODEL || DEFAULT_MODEL;
  const effort = EFFORTS.has(process.env.PB_EFFORT) ? process.env.PB_EFFORT : 'medium';
  const response = await client().beta.messages.create({
    model,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: format ? { effort, format } : { effort },
    system,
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

// Calls Claude and validates the reply, with one retry if a check fails, a length limit is
// missed, or the call itself fails (timeout, overload, refusal).
// Every call is bounded by the time left before `deadline` (absolute ms; the API handlers set it
// from when the request arrived, so the GHL calls before and after fit inside Vercel's 300 s
// limit). A retry only starts if at least MIN_RETRY_MS is left.
// Returns the first attempt that passes everything; otherwise the attempt that passed the checks
// with the fewest length misses. Throws only if no attempt passed the checks, so nothing
// malformed ever reaches a prospect.
const BUDGET_MS = 240 * 1000;
const PER_CALL_MS = 120 * 1000;
const MIN_RETRY_MS = 60 * 1000;
async function withRetry(userMessage, parse, { label, system, format, version, call = callClaude, now = Date.now, deadline, retryDelayMs = 2000, debug = false }) {
  const end = deadline || now() + BUDGET_MS;
  let best;
  let lastError = 'no attempt ran';
  for (let attempt = 1; attempt <= 2; attempt++) {
    const left = end - now();
    if (left < MIN_RETRY_MS && (attempt === 2 || left <= 0)) {
      console.error(label + ': no time left for ' + (attempt === 1 ? 'a call' : 'a retry'));
      break;
    }
    let reply;
    try {
      reply = await call(userMessage, { timeoutMs: Math.min(PER_CALL_MS, left), system, format });
    } catch (err) {
      lastError = 'attempt ' + attempt + ' call failed: ' + (err && err.message);
      console.error(label + ': ' + lastError);
      if (attempt === 1) await new Promise((r) => setTimeout(r, retryDelayMs));
      continue;
    }
    const { text, model, usage } = reply;
    const parsed = { ...parse(text), model, usage, attempt, promptVersion: version };
    if (parsed.ok && parsed.soft.length === 0) return parsed;
    if (parsed.ok) {
      console.warn(label + ': attempt ' + attempt + ' missed length limits: ' + parsed.soft.join('; '));
      if (!best || parsed.soft.length < best.soft.length) best = parsed;
    } else {
      lastError = 'attempt ' + attempt + ' failed checks: ' + parsed.problems.join('; ');
      console.error(label + ': ' + lastError);
      // Test contacts only (PB_DEBUG_CONTACTS): the raw reply, to see why a check failed.
      if (debug) console.error(label + ': raw reply (test contact): ' + JSON.stringify(String(text).slice(0, 4000)));
    }
  }
  if (best) return best;
  throw new Error(lastError);
}

// The plan. opts: firstName, deadline, call (tests), now, retryDelayMs.
async function generate(answers, opts = {}) {
  const userMessage = buildUserMessage(answers, new Date(), opts.firstName);
  return withRetry(userMessage, parseOutput, { ...opts, label: 'generate', system: SYSTEM_PROMPT, version: SYSTEM_PROMPT_VERSION });
}

// ---------- setter brief + 3 follow-up emails (second call, api/followups.js) ----------

const OBJECTIONS = ['price', 'timing', 'diy', 'implementation', 'unclear'];
const FOLLOWUP_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['setter_brief', 'objection', 'emails'],
  properties: {
    setter_brief: { type: 'string' },
    objection: { type: 'string', enum: OBJECTIONS },
    emails: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['subject', 'body'],
        properties: { subject: { type: 'string' }, body: { type: 'string' } },
      },
    },
  },
};

function buildFollowupMessage(answers, plan, now = new Date(), firstName = '') {
  return buildUserMessage(answers, now, firstName) + '\n\nTHEIR 24-HOUR PLAN (what they were sent):\n' + cleanAnswer(plan).slice(0, 4000);
}

const BRIEF_LABELS = ['Who:', 'Volume:', 'Gap:', 'Likely objection:', 'Opening angle:'];
function parseFollowups(text) {
  const problems = [];
  const soft = [];
  let data;
  try {
    data = JSON.parse(String(text || ''));
  } catch (_) {
    return { ok: false, problems: ['reply is not JSON'], soft };
  }
  const brief = String((data && data.setter_brief) || '').replace(/\r\n?/g, '\n').trim();
  const briefLines = brief.split('\n').map((l) => l.trim()).filter(Boolean);
  if (briefLines.length !== 5 || !briefLines.every((l, i) => l.startsWith(BRIEF_LABELS[i]))) {
    problems.push('setter brief is not the 5 labelled lines');
  }
  const objection = OBJECTIONS.includes(data && data.objection) ? data.objection : '';
  if (!objection) problems.push('unknown objection');
  const emails = Array.isArray(data && data.emails) ? data.emails : [];
  if (emails.length !== 3) problems.push('expected 3 emails, got ' + emails.length);
  const out = emails.slice(0, 3).map((e, i) => {
    const n = i + 1;
    const subject = String(e.subject || '').replace(/\s+/g, ' ').trim();
    const body = String(e.body || '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!subject) problems.push('email ' + n + ' has no subject');
    if (subject.length > 60) soft.push('email ' + n + ' subject over 60 characters: ' + subject.length);
    const w = countWords(body);
    if (w < 30 || w > 150) problems.push('email ' + n + ' body is ' + w + ' words');
    else if (w > 120) soft.push('email ' + n + ' body over 120 words: ' + w);
    if (!/^(Hi|Hey)\b/.test(body)) problems.push('email ' + n + ' does not open with a greeting');
    if (!/\n\s*Tiffany\s*$/.test(body)) problems.push('email ' + n + ' does not end with Tiffany');
    const all = subject + '\n' + body;
    if (/\*\*|^#{1,6}\s/m.test(all)) problems.push('email ' + n + ' contains markdown');
    if (/click here|apply now|congratulations/i.test(all)) problems.push('email ' + n + ' uses banned wording');
    for (const [re, why] of BANNED) if (re.test(all)) problems.push('email ' + n + ' ' + why);
    return { subject, body };
  });
  for (const [re, why] of BANNED.slice(0, 2)) if (re.test(brief)) problems.push('setter brief ' + why);
  return { ok: problems.length === 0, problems, soft, setterBrief: brief, objection, emails: out };
}

async function generateFollowups(answers, plan, opts = {}) {
  const userMessage = buildFollowupMessage(answers, plan, new Date(), opts.firstName);
  return withRetry(userMessage, parseFollowups, {
    ...opts,
    label: 'followups',
    system: FOLLOWUP_PROMPT,
    version: FOLLOWUP_PROMPT_VERSION,
    format: { type: 'json_schema', schema: FOLLOWUP_SCHEMA },
  });
}

module.exports = {
  noDashes,
  section2Line,
  section4Line,
  SECTION_3_CLOSE, SECTION_5_CLOSE, REQUIRED_HEADERS, QUESTIONS, GAPS, OBJECTIONS,
  buildUserMessage, parseOutput, generate, parseFollowups, generateFollowups, countWords, DEFAULT_MODEL,
};
