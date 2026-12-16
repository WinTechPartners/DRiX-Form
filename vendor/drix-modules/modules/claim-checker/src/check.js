// src/agents/check.js — the one shared claim checker.
//
// Structural citation (grounded.js) proves a claim POINTS at a source. This
// asks the second question: does the source actually SAY it. Every deliverable
// card goes through here with the brief's cited findings as the corpus, using
// JEV (judge/jev.js). JEV is never a dependency: no key or an error returns
// checked:false and the card is passed through unchanged, never silently
// marked as verified.

'use strict';

const jev = require('./jev');

const DEFAULT_MIN = 0.5;

function corpusFrom(brief, card) {
  const lines = [];
  for (const [level, c] of Object.entries(brief?.cards || {})) {
    for (const f of c.findings || []) lines.push(`[${level}] ${f.claim}`);
  }
  for (const f of card.findings || []) for (const s of f.sources || []) if (s.quote) lines.push(s.quote);
  return [...new Set(lines)].join('\n');
}

/**
 * @param {Object} card     a deliverable card (findings[].claim)
 * @param {Object} brief    output of buildBrief
 * @param {Object} [opts]   { min, judge }  judge defaults to jev.checkSupported
 * @returns card + { check: { checked, min, scores, flagged: [indexes] } }
 */
async function checkCard(card, brief, { min = DEFAULT_MIN, judge = jev.checkSupported } = {}) {
  const messages = (card.findings || []).map((f, i) => ({ step: i, body: f.claim }));
  const res = messages.length ? await judge(messages, corpusFrom(brief, card)) : null;
  if (!res) return { ...card, check: { checked: false, reason: messages.length ? 'checker unavailable' : 'nothing to check' } };
  const scores = res.supported || {};
  const flagged = messages.map((m) => m.step).filter((i) => typeof scores[i] === 'number' && scores[i] < min);
  const unscored = messages.map((m) => m.step).filter((i) => typeof scores[i] !== 'number');
  return { ...card, check: { checked: true, min, scores, flagged, unscored } };
}

module.exports = { checkCard, corpusFrom };
