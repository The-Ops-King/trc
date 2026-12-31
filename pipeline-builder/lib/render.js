'use strict';

// HTML rendering for the output page. No external fonts or assets.

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Older (no-show version) outputs only: drop "SPHERE SEGMENT:" lines, escape,
// turn "[webinar link]" into a link to /go/<token>. Line breaks are kept
// (rendered with white-space: pre-wrap).
function formatOutput(text, goHref) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const kept = lines.filter((line) => !/^\s*SPHERE SEGMENT:/i.test(line));
  let body = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  body = escapeHtml(body);
  const link = '<a class="inline-cta" href="' + escapeHtml(goHref) + '">Join LEAP</a>';
  // Older outputs keep the literal placeholder; newer ones carry the absolute /go/<token> URL
  // (so the email has a tracked link). Both become the same on-page link.
  return body
    .split('[webinar link]').join(link)
    .replace(/https?:\/\/[^\s<>"']+\/go\/[A-Za-z0-9_.-]+/g, link);
}

const STYLES = `
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:#faf7f5;color:#1f1d1c;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;font-size:17px;line-height:1.6}
main{max-width:680px;margin:0 auto;padding:28px 18px 56px}
.eyebrow{font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#8a6f64;margin:0 0 6px}
h1{font-size:26px;line-height:1.25;margin:0 0 18px}
h2{font-size:22px;line-height:1.3;margin:0 0 10px}
.card{background:#fff;border:1px solid #ece4df;border-radius:14px;padding:20px 18px;box-shadow:0 1px 2px rgba(0,0,0,.03);margin:0 0 16px}
.card p{margin:0 0 12px}.card p:last-child{margin-bottom:0}
ol,ul{margin:0;padding-left:22px}li{margin:0 0 10px}li:last-child{margin-bottom:0}
.days{list-style:none;padding-left:0}
blockquote{margin:0 0 12px;padding:12px 16px;border-left:4px solid #9b3d5a;background:#faf3f5;border-radius:6px;font-style:italic}
.gap .cta{text-align:center;margin-top:20px}
.output{white-space:pre-wrap;word-wrap:break-word;overflow-wrap:anywhere}
.inline-cta{color:#9b3d5a;font-weight:600}
.btn{display:inline-block;background:#9b3d5a;color:#fff;text-decoration:none;font-weight:700;padding:15px 22px;border-radius:999px;font-size:17px;line-height:1.3;max-width:100%}
.btn:focus,.btn:hover{background:#7f2f49}
.muted{color:#6b625e}
@media (min-width:600px){main{padding-top:48px}h1{font-size:32px}.card{padding:28px 30px}}
`;

function clarityTag() {
  const id = process.env.CLARITY_ID;
  if (!id || !/^[A-Za-z0-9]{1,32}$/.test(id)) return '';
  return `<script>(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window,document,"clarity","script",${JSON.stringify(id)});</script>`;
}

function layout(title, inner, { withClarity = false, refreshSeconds = 0, refreshUrl = '' } = {}) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive">
<meta name="referrer" content="no-referrer">
${refreshSeconds ? `<meta http-equiv="refresh" content="${Number(refreshSeconds)}${refreshUrl ? ';url=' + escapeHtml(refreshUrl) : ''}">` : ''}
<title>${escapeHtml(title)}</title>
<style>${STYLES}</style>
${withClarity ? clarityTag() : ''}
</head>
<body>
<main data-clarity-mask="true">
${inner}
</main>
</body>
</html>`;
}

// Splits a plan into its sections, by the headers lib/generate.js writes. Returns null if the text
// isn't a 24-Hour Plan (an older no-show output), so the page can fall back to plain text.
// "SECTION 1: Title" since prompt v3.3; plans saved before that use "SECTION 1 — Title".
const SECTION_RE = /^SECTION (\d)\s*(?::|\u2014)\s*(.+)$/;
function splitPlan(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const sections = [];
  for (const line of lines) {
    const m = line.trim().match(SECTION_RE);
    if (m) sections.push({ n: Number(m[1]), title: m[2].trim(), lines: [] });
    else if (sections.length && line.trim()) sections[sections.length - 1].lines.push(line.trim());
  }
  if (sections.length !== 5 || !sections.every((s, i) => s.n === i + 1)) return null;
  return sections;
}

function renderSection(s, goHref) {
  const esc = escapeHtml;
  const title = `<h2>${esc(s.title)}</h2>`;
  if (s.n === 2) {
    const items = s.lines.map((l) => `<li>${esc(l.replace(/^\d+\.\s*/, ''))}</li>`).join('');
    return `<section class="card">${title}<ol>${items}</ol></section>`;
  }
  if (s.n === 3) {
    const parts = s.lines.map((l) => (/^["“].*["”]$/.test(l) ? `<blockquote>${esc(l)}</blockquote>` : `<p>${esc(l)}</p>`)).join('');
    return `<section class="card">${title}${parts}</section>`;
  }
  if (s.n === 4) {
    const items = s.lines.map((l) => {
      const m = l.match(/^([^:]{1,12}):\s*(.*)$/);
      return m ? `<li><strong>${esc(m[1])}:</strong> ${esc(m[2])}</li>` : `<li>${esc(l)}</li>`;
    }).join('');
    return `<section class="card">${title}<ul class="days">${items}</ul></section>`;
  }
  if (s.n === 5) {
    const paras = s.lines.map((l) => `<p>${esc(l)}</p>`).join('');
    return `<section class="card gap">${title}${paras}<p class="cta"><a class="btn" href="${esc(goHref)}">Join LEAP →</a></p></section>`;
  }
  return `<section class="card">${title}${s.lines.map((l) => `<p>${esc(l)}</p>`).join('')}</section>`;
}

// While a plan is being written the page refreshes itself every 15 s, up to 20 times (5 minutes);
// generation normally takes under 2. After that it stops and says the plan is coming by email.
const MAX_REFRESHES = 20;

// Sent once the plan has been visible for 4 seconds: tags magnet-consumed (api/seen.js).
function seenBeacon(token) {
  const url = '/api/seen?token=' + encodeURIComponent(token);
  return `<script>(function(){var sent=false,t=null;function go(){if(sent)return;sent=true;try{navigator.sendBeacon(${JSON.stringify(url)})}catch(e){}}function arm(){if(document.visibilityState==='visible'&&!t){t=setTimeout(go,4000)}else if(document.visibilityState!=='visible'&&t){clearTimeout(t);t=null}}document.addEventListener('visibilitychange',arm);arm();})();</script>`;
}

function renderOutputPage({ firstName, output, token, refreshes = 0 }) {
  const goHref = '/go/' + token;
  const name = String(firstName || '').trim();
  const heading = name ? `${escapeHtml(name)}, here's your plan` : "Here's your plan";
  const text = String(output || '').trim();
  const sections = text ? splitPlan(text) : null;
  let body;
  let refresh = false;
  if (!text && refreshes < MAX_REFRESHES) {
    refresh = true;
    body = `<section class="card"><p class="muted">Your plan is still being built. This page will refresh by itself in a few seconds.</p></section>`;
  } else if (!text) {
    body = `<section class="card"><p class="muted">Your plan is taking longer than usual. We'll email it to you as soon as it's ready.</p></section>`;
  } else if (sections) {
    body = sections.map((s) => renderSection(s, goHref)).join('\n');
  } else {
    body = `<section class="card output">${formatOutput(text, goHref)}</section>
<section class="card gap"><p class="cta"><a class="btn" href="${escapeHtml(goHref)}">Join LEAP →</a></p></section>`;
  }
  const inner = `
<p class="eyebrow">Your 24-Hour Borrower Conversation Plan</p>
<h1>${heading}</h1>
${body}
${text ? seenBeacon(token) : ''}`;
  return layout('Your 24-Hour Borrower Conversation Plan', inner, { withClarity: true, refreshSeconds: refresh ? 15 : 0, refreshUrl: '?n=' + (Number(refreshes) + 1) });
}

function renderNotFound() {
  return layout('Page not found', `
<h1>Page not found</h1>
<p class="muted">This link isn't valid. Please use the most recent link we sent you.</p>`);
}

function renderUnavailable() {
  return layout('Temporarily unavailable', `
<h1>We couldn't load your plan</h1>
<p class="muted">Something went wrong on our side. Please try this link again in a few minutes.</p>`);
}

module.exports = { escapeHtml, formatOutput, splitPlan, renderOutputPage, renderNotFound, renderUnavailable };
