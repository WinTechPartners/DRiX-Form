'use strict';
// sanitize.js — house style, enforced after generation rather than requested
// before it.
//
// Two problems, one pass:
//
// 1. DASHES. House rule is zero em/en dashes in anything a customer or rep
//    sees. A prompt instruction is a request; a model under a token budget
//    ignores it. This is deterministic.
//
// 2. CORRUPTION. Observed live: a generated em dash reached storage as U+FFFD,
//    so a discovery question rendered as "OPENING <?> Discovery" on the rep's
//    screen. Whatever mangles the byte, the character must never survive to the
//    page — replacing it here means a bad encode degrades to a comma instead of
//    a visible glitch.
//
// Applied to generated copy only, never to a digest or a URL.

const DASHY = /\s*[\u2014\u2013\uFFFD]\s*/g;

function scrubString(s) {
  if (typeof s !== 'string' || !s) return s;
  return s
    .replace(DASHY, ', ')
    // A dash between two spaces became ", " above; collapse any doubled
    // punctuation that creates.
    .replace(/,\s*,/g, ',')
    .replace(/,\s*([.;:!?])/g, '$1')
    .replace(/\s+,/g, ',')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Deep-clone with every string scrubbed. Arrays and objects preserved. */
function scrub(value) {
  if (typeof value === 'string') return scrubString(value);
  if (Array.isArray(value)) return value.map(scrub);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = scrub(v);
    return out;
  }
  return value;
}

/** True when any banned character survives. Used by the tests. */
function isClean(value) {
  return !/[\u2014\u2013\uFFFD]/.test(JSON.stringify(value ?? ''));
}

module.exports = { scrub, scrubString, isClean };
