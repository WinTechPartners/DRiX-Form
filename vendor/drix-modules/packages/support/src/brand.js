// brand.js — every lead page wears the prospect's colours.
//
// A rep opens a lead and should know whose it is before reading a word. Same
// layout every time, but Ridgeline's page is Ridgeline blue and Globex's page is
// Globex green — and the company's own mark sits at the top.
//
// It also solves a plainer problem: thirty identical dark pages are impossible
// to tell apart, so a rep has to hunt for the name on every one.
//
// ─── WHERE A BRAND COLOUR ACTUALLY LIVES ─────────────────────────────────────
//
// In descending order of how much the company meant it:
//
//   <meta name="theme-color">      they chose this deliberately, for browsers
//   manifest.json theme_color      same, for installed apps
//   CSS custom properties          --brand, --primary and friends, in their own
//                                  stylesheet. Named by them, so high confidence.
//   the most-used non-neutral hex  a fallback. Weak, and treated as such.
//
// ─── CONTRAST IS NOT OPTIONAL ────────────────────────────────────────────────
//
// A brand colour is chosen to look good on a billboard, not to be legible as
// small text on our background. Pale yellow, near-white, near-black — all real,
// all unreadable if used directly. So the extracted colour is never used raw: it
// is darkened or lightened until it clears WCAG AA against the surface behind
// it, and the original is kept for large blocks where contrast does not apply.
//
// The result is a page that is recognisably theirs and still readable, which is
// the whole point. A branded page a rep cannot read is worse than a plain one.

'use strict';

const { canonicalUrl } = require('@drix/support/src/canonical');

const FETCH_TIMEOUT_MS = Number(process.env.BRAND_TIMEOUT_MS || 8000);

// ─── COLOUR MATHS ────────────────────────────────────────────────────────────

function parseHex(hex) {
  const h = String(hex || '').trim().replace(/^#/, '');
  const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16),
  };
}

const toHex = ({ r, g, b }) =>
  '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');

/** WCAG relative luminance. */
// The ground the accent will actually sit on. Must track --bg in base.css:
// a palette corrected against the wrong background is worse than no palette,
// because it looks deliberate. Was #fbfbf9 while the product was light.
const PAGE_BG = "#0a0e13";

function luminance({ r, g, b }) {
  const f = v => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function mix(a, b, t) {
  return { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t };
}

/**
 * Push a colour toward black or white until it clears `target` contrast against
 * `bg`, whichever direction gets there — so a pale brand darkens and a very dark
 * one lightens, rather than always doing one and ruining half of them.
 *
 * Returns the original when it already passes, because a brand that works
 * unmodified should be used unmodified.
 */
function ensureContrast(colour, bg, target = 4.5) {
  if (contrast(colour, bg) >= target) return colour;

  const bgIsDark = luminance(bg) < 0.5;
  const toward = bgIsDark ? { r: 255, g: 255, b: 255 } : { r: 0, g: 0, b: 0 };

  let best = colour;
  for (let t = 0.05; t <= 1; t += 0.05) {
    const candidate = mix(colour, toward, t);
    best = candidate;
    if (contrast(candidate, bg) >= target) break;
  }
  return best;
}

// Neutrals are not brands. Every site is full of greys, black and white, and
// picking one of those produces a page that looks like the default — which is
// exactly what we are trying to escape.
function isNeutral({ r, g, b }) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const saturation = max === 0 ? 0 : (max - min) / max;
  return saturation < 0.18 || max < 28 || min > 232;
}

// ─── EXTRACTION ──────────────────────────────────────────────────────────────

const HEX_RE = /#([0-9a-f]{6}|[0-9a-f]{3})\b/gi;

/**
 * Pull a brand colour and mark out of a page's HTML.
 * Pure, so it is testable without a network.
 */
function extractFromHtml(html, baseUrl) {
  const found = [];
  const abs = (u) => {
    if (!u) return null;
    try { return new URL(u, baseUrl).toString(); } catch { return null; }
  };

  // 1. theme-color — deliberate, and the strongest signal available.
  const theme = html.match(/<meta[^>]+name=["']theme-color["'][^>]+content=["']([^"']+)["']/i)
    || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']theme-color["']/i);
  if (theme && parseHex(theme[1])) found.push({ hex: theme[1], source: 'theme-color', confidence: 0.9 });

  // 2. CSS custom properties they named themselves.
  for (const m of html.matchAll(/--(?:brand|primary|accent|main)[a-z-]*\s*:\s*(#[0-9a-f]{3,6})\b/gi)) {
    found.push({ hex: m[1], source: 'css-variable', confidence: 0.75 });
  }

  // 3. Most frequent non-neutral hex in inline styles. Weak, and ranked as such.
  const tally = new Map();
  for (const m of html.matchAll(HEX_RE)) {
    const rgb = parseHex(m[1]);
    if (!rgb || isNeutral(rgb)) continue;
    const key = toHex(rgb);
    tally.set(key, (tally.get(key) || 0) + 1);
  }
  const top = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
  if (top && top[1] >= 3) found.push({ hex: top[0], source: 'frequency', confidence: 0.4 });

  // The mark. apple-touch-icon first — it is the one designed to be seen at size.
  const icon =
    html.match(/<link[^>]+rel=["'][^"']*apple-touch-icon[^"']*["'][^>]+href=["']([^"']+)["']/i)
    || html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["'][^"']*apple-touch-icon[^"']*["']/i)
    || html.match(/<link[^>]+rel=["'][^"']*icon[^"']*["'][^>]+href=["']([^"']+)["']/i);

  const og = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
  const name = html.match(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)["']/i);

  const usable = found
    .filter(f => { const c = parseHex(f.hex); return c && !isNeutral(c); })
    .sort((a, b) => b.confidence - a.confidence);

  return {
    colour: usable[0] ? toHex(parseHex(usable[0].hex)) : null,
    source: usable[0]?.source || null,
    confidence: usable[0]?.confidence || 0,
    candidates: usable.slice(0, 4).map(f => ({ ...f, hex: toHex(parseHex(f.hex)) })),
    logo: abs(icon?.[1]) || null,
    og_image: abs(og?.[1]) || null,
    site_name: name?.[1] || null,
  };
}

/**
 * Derive the full set of tokens the page needs from one brand colour.
 *
 * @param bgHex the surface the accent will sit on, so contrast is computed
 *              against the real background rather than assumed.
 */
function paletteFrom(brandHex, bgHex = PAGE_BG) {
  const bg = parseHex(bgHex) || { r: 255, g: 255, b: 255 };
  const brand = parseHex(brandHex);

  if (!brand || isNeutral(brand)) {
    // No usable brand. Say so rather than inventing one — a page that quietly
    // pretends to be branded when it is not is worse than an honest default.
    return { ok: false, accent: null, accent_text: null, accent_ink: null, accent_wash: null };
  }

  const readable = ensureContrast(brand, bg, 4.5);
  const white = { r: 255, g: 255, b: 255 }, black = { r: 0, g: 0, b: 0 };

  return {
    ok: true,
    // Full strength, for fills, rules and the mark — contrast rules do not
    // apply to a block of colour.
    accent: toHex(brand),
    // Adjusted, for anything that is TEXT on the page background.
    accent_text: toHex(readable),
    // What to write ON the accent, picked by whichever wins on their colour.
    accent_ink: contrast(brand, white) >= contrast(brand, black) ? '#ffffff' : '#0d0f13',
    // A tint for panel backgrounds — their colour, at a strength that leaves
    // body text on top of it comfortably legible.
    accent_wash: toHex(mix(brand, bg, 0.92)),
    accent_edge: toHex(mix(brand, bg, 0.72)),
    contrast_ratio: Math.round(contrast(readable, bg) * 10) / 10,
  };
}

/** Fetch a site and read its brand. Degrades to nulls — never throws. */
async function readBrand(url) {
  const target = canonicalUrl(url);
  if (!target) return { colour: null, logo: null, error: 'no url' };
  try {
    const res = await fetch(target, {
      redirect: 'follow',
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; DRiX-Engage/1.0)' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return { colour: null, logo: null, error: `HTTP ${res.status}` };
    const html = (await res.text()).slice(0, 400_000);
    return extractFromHtml(html, res.url || target);
  } catch (e) {
    return { colour: null, logo: null, error: e.message };
  }
}

module.exports = {
  readBrand, extractFromHtml, paletteFrom, PAGE_BG,
  parseHex, toHex, contrast, luminance, ensureContrast, isNeutral,
};
