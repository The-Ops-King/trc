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

// Prepare the AI output for display: drop "SPHERE SEGMENT:" lines, escape,
// turn "[webinar link]" into a link to /go/<token>. Line breaks are kept
// (rendered with white-space: pre-wrap).
function formatOutput(text, goHref) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const kept = lines.filter((line) => !/^\s*SPHERE SEGMENT:/i.test(line));
  let body = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  body = escapeHtml(body);
  const link = '<a class="inline-cta" href="' + escapeHtml(goHref) + '">Save my seat</a>';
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
.card{background:#fff;border:1px solid #ece4df;border-radius:14px;padding:20px 18px;box-shadow:0 1px 2px rgba(0,0,0,.03)}
.output{white-space:pre-wrap;word-wrap:break-word;overflow-wrap:anywhere}
.inline-cta{color:#9b3d5a;font-weight:600}
.done{margin-top:28px;text-align:center;background:#fff;border:1px solid #ece4df;border-radius:14px;padding:26px 18px}
.done p{margin:0 0 20px}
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

function layout(title, inner, { withClarity = false } = {}) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(title)}</title>
<style>${STYLES}</style>
${withClarity ? clarityTag() : ''}
</head>
<body>
<main>
${inner}
</main>
</body>
</html>`;
}

function renderOutputPage({ firstName, output, token }) {
  const goHref = '/go/' + token;
  const name = String(firstName || '').trim();
  const heading = name ? `${escapeHtml(name)}, here are your scripts` : 'Here are your scripts';
  const body = String(output || '').trim()
    ? `<div class="card output">${formatOutput(output, goHref)}</div>`
    : `<div class="card"><p class="muted">Your scripts are still being written. Refresh this page in a minute or two.</p></div>`;

  const inner = `
<p class="eyebrow">The 11-5 Pipeline Builder</p>
<h1>${heading}</h1>
${body}
<section class="done">
  <h2>These 5 scripts are step one.</h2>
  <p>The full 11-5 Method — all 11 texts, the 5 follow-ups, and the daily system — gets taught live at my next masterclass.</p>
  <a class="btn" href="${escapeHtml(goHref)}">Save My Seat for the Next Live Training →</a>
</section>`;
  return layout('Your 11-5 Pipeline Builder scripts', inner, { withClarity: true });
}

function renderNotFound() {
  return layout('Page not found', `
<h1>Page not found</h1>
<p class="muted">This link isn't valid. Please use the most recent link we sent you.</p>`);
}

function renderUnavailable() {
  return layout('Temporarily unavailable', `
<h1>We couldn't load your scripts</h1>
<p class="muted">Something went wrong on our side. Please try this link again in a few minutes.</p>`);
}

module.exports = { escapeHtml, formatOutput, renderOutputPage, renderNotFound, renderUnavailable };
