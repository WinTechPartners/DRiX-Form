// landing-render.js: the page object, as HTML.
//
// One template for every vendor. The variety is content and colour, never
// layout: a template that changes shape per vendor is a template nobody can fix
// once, and the section roles stop being comparable the moment the furniture
// around them differs.
//
// The design follows the account briefs already published on this domain
// (`SalesForce/05-landing-pages`): banded sections, a mono label above each
// heading, generous measure, and a token set that answers all three theme
// states. Those pages are rep-facing and this one is prospect-facing, so the
// voice is different, but a reader who sees both should recognise the hand.
//
// ─── THREE THEME STATES, NOT TWO ─────────────────────────────────────────────
//
// An explicit choice stamps data-theme on the root. The default "system"
// setting stamps nothing and only prefers-color-scheme separates light from
// dark. So the full light palette is defined on bare :root, the dark values are
// redefined under the media query guarded against an explicit light choice, and
// again under [data-theme="dark"] so a toggle wins in both directions. No colour
// gets its only definition inside a media block.
//
// ─── EVERYTHING IS ESCAPED ───────────────────────────────────────────────────
//
// Every interpolated value goes through esc(). The content is model output
// about a real company, published at a URL we mailed to a stranger, and the one
// thing worse than a bad page is a page that executes something. There is no
// path here that puts an unescaped string into the document.

'use strict';

const brand = require('@drix/support/src/brand');
const tracker = require('@drix/landing-page/src/landing-tracker');

// The page's own background, light. Not the app's: the app is a dark rep tool
// and this is a document a prospect reads once.
const PAPER = '#F4F5F8';

// ─── WHO PUBLISHED THIS ──────────────────────────────────────────────────────
//
// The page wears the vendor's mark and speaks in the vendor's voice, but it is
// served from a domain that is not the vendor's. Left unsaid, that is the exact
// shape a security buyer is trained to report: an email from one company whose
// only link goes somewhere else. Said out loud, it is just a category, and a
// third-party frame is not a weaker place to argue from than a vendor's own
// marketing site.
//
// So the publisher is named in the masthead and again in the footer. One
// constant, because a site name that is inlined twice is a site name that gets
// renamed once.
const SITE_NAME = process.env.PAGE_SITE_NAME || 'IT Solutions DB';

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, c => ESCAPES[c]);
}

// Model prose arrives as paragraphs separated by blank lines. Nothing else is
// honoured: no markdown, no inline HTML, no links. A link in generated body copy
// is a link we did not choose to point anywhere.
function paras(text) {
  return String(text || '')
    .split(/\n{2,}/)
    .map(p => p.replace(/\s*\n\s*/g, ' ').trim())
    .filter(Boolean)
    .map(p => `<p>${esc(p)}</p>`)
    .join('');
}

/**
 * @param page   the object from landing.js
 * @param opts   { slug, colour, logo, cta: {label, url}, endpoint, vendorName,
 *                 siteName }
 */
function render(page, opts = {}) {
  const palette = brand.paletteFrom(opts.colour, PAPER);
  const accent = palette.ok ? palette.accent : '#2B58E8';
  const accentText = palette.ok ? palette.accent_text : '#2B58E8';
  const accentInk = palette.ok ? palette.accent_ink : '#FFFFFF';
  const accentWash = palette.ok ? palette.accent_wash : '#E2E8FD';

  const vendorName = opts.vendorName || page?.vendor?.name || '';
  const siteName = opts.siteName || SITE_NAME;
  const cta = opts.cta || {};
  // No default CTA is invented. A vendor that has not configured one gets a
  // page that still argues its case and simply does not ask, which is honest;
  // a button pointing at a URL we guessed is not.
  const hasCta = Boolean(cta.url && cta.label);

  const sections = (page?.sections || []).map(sectionHtml).join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="strict-origin-when-cross-origin">
<title>${esc(page?.headline || vendorName)}</title>
<style>
  :root {
    --paper: ${PAPER}; --raised: #EAECF2; --sunk: #E1E4EC;
    --ink: #14161D; --ink-soft: #454B5A; --ink-faint: #7C8497;
    --line: #D3D8E3; --line-strong: #B9C0D0;
    --accent: ${accent}; --accent-text: ${accentText};
    --accent-ink: ${accentInk}; --accent-wash: ${accentWash};
    --mono: ui-monospace, "SF Mono", SFMono-Regular, "Cascadia Mono", Menlo, Consolas, monospace;
    --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, "Helvetica Neue", Arial, sans-serif;
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      --paper: #0F1117; --raised: #171A22; --sunk: #1E222C;
      --ink: #EEF0F5; --ink-soft: #A8B0C0; --ink-faint: #6E7788;
      --line: #272C38; --line-strong: #39404F;
      --accent-text: ${accent}; --accent-wash: #1A1F2E;
    }
  }
  :root[data-theme="dark"] {
    --paper: #0F1117; --raised: #171A22; --sunk: #1E222C;
    --ink: #EEF0F5; --ink-soft: #A8B0C0; --ink-faint: #6E7788;
    --line: #272C38; --line-strong: #39404F;
    --accent-text: ${accent}; --accent-wash: #1A1F2E;
  }
  * { box-sizing: border-box; }
  html { -webkit-text-size-adjust: 100%; }
  body { margin: 0; background: var(--paper); color: var(--ink); font-family: var(--sans);
         font-size: 16px; line-height: 1.55; -webkit-font-smoothing: antialiased; }
  ::selection { background: var(--accent); color: var(--accent-ink); }
  :focus-visible { outline: 2px solid var(--accent-text); outline-offset: 3px; border-radius: 2px; }
  .wrap { max-width: 980px; margin: 0 auto; padding: 0 30px; }
  h1, h2, h3 { margin: 0; font-weight: 700; letter-spacing: -0.025em; text-wrap: balance; }
  .label { font-family: var(--mono); font-size: 11px; letter-spacing: 0.13em;
           text-transform: uppercase; color: var(--ink-faint); }

  .masthead { border-bottom: 1px solid var(--line); }
  .masthead .wrap { display: flex; align-items: center; justify-content: space-between;
                    gap: 14px; padding: 18px 30px; }
  .masthead img { height: 26px; width: auto; max-width: 190px; }
  .publisher { white-space: nowrap; }
  .mark { font-family: var(--mono); font-size: 13px; font-weight: 700;
          letter-spacing: 0.16em; text-transform: uppercase; color: var(--ink); }
  .rule { height: 3px; background: var(--accent); }

  .head { padding: 54px 0 40px; }
  .head h1 { font-size: clamp(32px, 5.2vw, 52px); line-height: 1.08; letter-spacing: -0.035em; max-width: 20ch; }
  .head .subhead { margin: 20px 0 0; font-size: clamp(17px, 2vw, 20px); line-height: 1.5;
                   color: var(--ink-soft); max-width: 56ch; }

  .band { padding: 44px 0; border-top: 1px solid var(--line); }
  .band:nth-of-type(even) { background: var(--raised); }
  .band h2 { font-size: clamp(21px, 2.6vw, 27px); max-width: 26ch; margin-top: 8px; }
  .band .body { margin-top: 16px; max-width: 66ch; }
  .band .body p { margin: 0 0 14px; color: var(--ink-soft); font-size: 16.5px; line-height: 1.62; }
  .band .body p:last-child { margin-bottom: 0; }

  .items { list-style: none; margin: 24px 0 0; padding: 0; display: grid; gap: 1px;
           background: var(--line); border: 1px solid var(--line); border-radius: 3px; overflow: hidden; }
  .items li { background: var(--paper); padding: 15px 18px; display: grid;
              grid-template-columns: 210px 1fr; gap: 22px; }
  .band:nth-of-type(even) .items li { background: var(--raised); }
  @media (max-width: 700px) { .items li { grid-template-columns: 1fr; gap: 6px; } }
  .items .k { font-weight: 600; font-size: 15px; color: var(--ink); }
  .items .v { color: var(--ink-soft); font-size: 15px; line-height: 1.6; }

  .close { border-top: 3px solid var(--accent); background: var(--accent-wash); padding: 48px 0 54px; }
  .close h2 { font-size: clamp(24px, 3vw, 32px); max-width: 22ch; }
  .close p { margin: 16px 0 0; max-width: 54ch; color: var(--ink-soft); font-size: 17px; line-height: 1.6; }
  .cta { display: inline-block; margin-top: 28px; padding: 14px 26px; border-radius: 3px;
         background: var(--accent); color: var(--accent-ink); text-decoration: none;
         font-weight: 650; font-size: 16px; letter-spacing: -0.01em; }
  .cta:hover { filter: brightness(1.08); }

  footer { border-top: 1px solid var(--line); padding: 24px 0 40px; }
  footer p { margin: 0; font-family: var(--mono); font-size: 11px; line-height: 1.7;
             color: var(--ink-faint); max-width: 80ch; }
  @media print { .cta { border: 1px solid currentColor; } }
</style>
</head>
<body>

<div class="masthead">
  <div class="wrap">
    ${opts.logo
      ? `<img src="${esc(opts.logo)}" alt="${esc(vendorName)}" referrerpolicy="no-referrer">`
      : `<span class="mark">${esc(vendorName)}</span>`}
    <span class="label publisher">${esc(siteName)}</span>
  </div>
</div>
<div class="rule"></div>

<section class="head" data-sec="hero">
  <div class="wrap">
    <h1>${esc(page?.headline || '')}</h1>
    ${page?.subhead ? `<p class="subhead">${esc(page.subhead)}</p>` : ''}
  </div>
</section>

${sections}

<section class="close" data-sec="close">
  <div class="wrap">
    <h2>${esc(page?.close?.heading || '')}</h2>
    ${page?.close?.body ? `<p>${esc(page.close.body)}</p>` : ''}
    ${hasCta
      ? `<a class="cta" data-cta="primary" href="${esc(cta.url)}" rel="noopener">${esc(cta.label)}</a>`
      : ''}
  </div>
</section>

<footer>
  <div class="wrap">
    <p>Prepared for ${esc(page?.company || 'you')}, about ${esc(vendorName)}, and published on ${esc(siteName)}. This page is private and not indexed.</p>
  </div>
</footer>

<script>${tracker.clientScript({ endpoint: opts.endpoint || '/api/page-event', slug: opts.slug || '' })}</script>
</body>
</html>`;
}

function sectionHtml(s) {
  const items = (s.items || []).length
    ? `<ul class="items">${s.items.map(i =>
        `<li><span class="k">${esc(i.label)}</span><span class="v">${esc(i.detail)}</span></li>`).join('')}</ul>`
    : '';
  return `<section class="band" data-sec="${esc(s.role)}">
  <div class="wrap">
    ${s.eyebrow ? `<div class="label">${esc(s.eyebrow)}</div>` : ''}
    ${s.heading ? `<h2>${esc(s.heading)}</h2>` : ''}
    ${s.body ? `<div class="body">${paras(s.body)}</div>` : ''}
    ${items}
  </div>
</section>`;
}

/** The page a slug resolves to when there is nothing behind it. */
function notFound() {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>Not found</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#F4F5F8;color:#454B5A;
font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,Arial,sans-serif}
@media (prefers-color-scheme:dark){body{background:#0F1117;color:#A8B0C0}}</style>
</head><body><p>This link is no longer available.</p></body></html>`;
}

module.exports = { render, notFound, esc, paras, PAPER, SITE_NAME };
