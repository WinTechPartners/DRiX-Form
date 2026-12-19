// angle.js: which way the whole kit faces.
//
// DRiX Customer and DRiX Channel write the same kinds of content (pains, the
// strategy, the questions, the emails, the call) about the same kinds of
// companies. What differs is the question every piece answers:
//
//   customer: how would THIS company USE what we sell, inside its own business?
//   channel:  how would THIS company PROFIT from SELLING what we sell to its
//             own customers?
//
// Every generator in a build would need to be told, and there are a dozen of
// them across this repo and the vendored brain. So the angle rides the async
// context of the build instead of every call signature: withAngle() wraps the
// build, and both callLLM clients read it and prepend one directive to the
// system prompt. A build with no angle (every build before handoffs existed)
// gets no directive and behaves exactly as it always has.

'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');

// One store per process, even if this file is loaded twice (the app reaches it
// by path, the brain by package name, and a copied rather than linked install
// would make those two modules). Two stores would silently drop the angle.
const KEY = Symbol.for('drix.angle.store');
const store = globalThis[KEY] || (globalThis[KEY] = new AsyncLocalStorage());

const ANGLES = ['customer', 'channel'];

const DIRECTIVES = {
  channel: [
    'ANGLE: CHANNEL PARTNER RECRUITMENT. This overrides any framing below that assumes an end buyer.',
    'The company being researched and contacted is a prospective CHANNEL PARTNER (a reseller, MSP, VAR, systems integrator, consultancy or distributor). It is NOT being asked to buy the solution for its own use.',
    'Every pain, strategy, question, email, LinkedIn note, call beat and card must answer one question: how does THIS company benefit from SELLING, delivering or bundling the solution to ITS OWN customers?',
    'Frame pains as the partner\'s business pains: revenue growth, margin, recurring revenue, services attach, differentiation from rival partners, gaps in their line card, customer churn, customer demand they cannot yet meet.',
    'Frame value as partner economics and enablement: margin and deal registration, new service lines, stickier customers, faster time to revenue, co-selling and marketing support.',
    'Assume the recipient is an owner, partner or alliance leader, sales leader or practice leader at the partner. Never pitch the solution as something the company would deploy internally for itself.',
  ].join('\n'),
  // The default. Every generator was written for this angle, so it needs no
  // directive and a customer build stays byte-identical to what it was.
  customer: '',
};

function normalize(angle) {
  const a = String(angle || '').trim().toLowerCase();
  return ANGLES.includes(a) ? a : null;
}

/** Run fn with the given angle in force for every LLM call beneath it. */
function withAngle(angle, fn) {
  const a = normalize(angle);
  return a ? store.run(a, fn) : fn();
}

function currentAngle() {
  return store.getStore() || null;
}

/** The system prompt with the current angle's directive in front, if any. */
function applyAngle(systemPrompt) {
  const d = DIRECTIVES[currentAngle()] || '';
  return d ? `${d}\n\n${systemPrompt}` : systemPrompt;
}

module.exports = { ANGLES, normalize, withAngle, currentAngle, applyAngle };
