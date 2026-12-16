// src/agents/sms.js — four SMS messages for the selected strategy.
//
// Deliverable agent. Reads the brief's cited findings plus the chosen strategy,
// writes 4 short messages, and every factual statement must cite a brief atom.
// Code, not the prompt, enforces the playbook: hard length cap, no dashes, no
// uncited message. Compliance text rides on the result for the reseller.
// DRiX provides content only.

'use strict';

const { groundedAgent, sourcesFor } = require('@drix/contract');
const playbook = require('./playbook');

const PROMPT = `You write ${playbook.limits.count} SMS messages for a B2B rep, in this order: 1 first touch (one plain observation tied to context.strategy, ends in one easy question), 2 follow-up with a different angle, 3 follow-up offering something useful, 4 polite close-out that leaves the door open.
Rules: under ${playbook.limits.targetChars} characters each (never over ${playbook.limits.hardMaxChars}); sound like one person texting another; no links; no opt-out boilerplate (the sender's platform adds it); no pressure, no fake urgency; no emoji; no dashes. Any fact about the prospect's company, segment or industry must come from ATOMS and be cited. A message with no fact is allowed only for message 4.
Return { "items": [ { "step": 1-${playbook.limits.count}, "purpose": "first_touch|follow_up|value|close_out", "text": "<message>", "atoms": [ids] } ] }`;

const DASH = /[–—]/;

const smsAgent = groundedAgent({
  id: 'sms', level: 'individual', ttlDays: 14, minFindings: playbook.limits.count, version: 1,
  prompt: PROMPT, query: 'sms',
  toFinding: (it, idx) => {
    const text = String(it.text || '').trim();
    if (!text || text.length > playbook.limits.hardMaxChars || DASH.test(text) || /https?:\/\//i.test(text)) return null;
    const sources = sourcesFor(it.atoms, idx);
    if (!sources.length && it.step !== playbook.limits.count) return null;
    // The final close-out may carry no fact; it keeps the playbook as its source so the card contract holds.
    const withSource = sources.length ? sources : [{ url: playbook.SOURCES.salesmsg, quote: 'close-out, no prospect claim' }];
    return { claim: text, sources: withSource, data: { step: it.step, purpose: it.purpose, chars: text.length } };
  },
});

/** Wrap a card with the reseller compliance note. */
function withCompliance(card) {
  return { ...card, reseller_note: playbook.resellerNote, playbook_rules: playbook.rules.map(({ id, kind, source }) => ({ id, kind, source })) };
}


module.exports = { smsAgent, withCompliance, playbook };
