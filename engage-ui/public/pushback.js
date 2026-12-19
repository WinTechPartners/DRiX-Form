// pushback.js — the Push Back Box.
//
// The prospect says something. The rep types three characters. The right counter
// is on screen before they finish the word.
//
// ─── WHY THIS RUNS IN THE BROWSER ────────────────────────────────────────────
//
// Calling a model on keystroke is the obvious implementation and it is
// unusable: 500-3000ms per call, billed per letter, while a stranger waits on
// the line. So nothing here is generated live. Every objection this lead could
// raise was written last night and is already sitting on the page — matching is
// a local scan over a few dozen candidates, which is microseconds.
//
// This file therefore has NO imports and no Node built-ins. It is required by
// the server for tests and served verbatim to the browser as /assets/pushback.js.
// One implementation, tested where tests are easy, executed where speed matters.
//
// ─── WHAT MAKES THE MATCHING HARD ────────────────────────────────────────────
//
// Nobody says "we already have a SOC." They say "we've got someone who handles
// that" or "that's covered" or "we use a guy." So matching the canonical text is
// hopeless — each objection family carries the surface forms people actually
// use, plus trigger words, and we match against all of them.
//
// ─── WHAT HAPPENS AT THREE CHARACTERS ────────────────────────────────────────
//
// "we" discriminates nothing. That is fine, and it is why prior probability
// carries the ranking early: at three characters the honest best guess is "the
// objections a CFO at a company this size usually raises", which is genuinely
// useful on its own. As they keep typing, evidence takes over from prior.

'use strict';

// Deliberately small. These are the words prospects lean on, not English.
const STOPWORDS = new Set([
  'a', 'an', 'the', 'we', 'i', 'you', 'they', 'it', 'is', 'are', 'was', 'do',
  'does', 'did', 'to', 'of', 'and', 'or', 'but', 'that', 'this', 'have', 'has',
  'our', 'my', 'your', 'their', 'in', 'on', 'at', 'for', 'with', 'not',
  'us', 'me', 'them', 'him', 'her', 'be', 'been', 'am', 'as', 'so', 'if',
]);

// Under prefix matching a one- or two-character token matches almost anything,
// so it is evidence of nothing. "us" in "your parent company competes with us"
// was matching "nobody would bother with us" and suppressing the far more
// useful signal that this objection is one we have never heard before.
const MIN_TOKEN = 3;

function normalize(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/['']/g, '')          // "we've" → "weve", so it tokenises whole
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokens(s) {
  return normalize(s).split(' ').filter(t => t.length >= MIN_TOKEN && !STOPWORDS.has(t));
}

/**
 * How well does what the rep typed match this objection?
 *
 * Prefix-aware on purpose: mid-typing, "budg" must match "budget". Scoring a
 * partial word as a miss would make the box useless for its entire first second.
 */
function matchScore(typed, objection) {
  const typedToks = tokens(typed);
  if (!typedToks.length) return 0;

  // Every surface form counts — the canonical wording is usually the one thing
  // nobody actually says.
  const haystacks = [objection.canonical, ...(objection.variants || [])].filter(Boolean);
  const triggerToks = new Set((objection.triggers || []).map(t => normalize(t)));

  let best = 0;
  for (const hay of haystacks) {
    const hayToks = tokens(hay);
    if (!hayToks.length) continue;

    let hits = 0;
    for (const t of typedToks) {
      // Exact token, or the typed token is the start of one in the haystack.
      if (hayToks.some(h => h === t || h.startsWith(t) || t.startsWith(h))) hits++;
    }
    best = Math.max(best, hits / typedToks.length);
  }

  // Trigger words are worth more than ordinary overlap: "in-house" or "renewal"
  // pick out an objection family far more sharply than "already" does.
  let triggerHits = 0;
  for (const t of typedToks) {
    for (const trig of triggerToks) {
      if (trig === t || trig.startsWith(t) || t.startsWith(trig)) { triggerHits++; break; }
    }
  }
  const triggerBoost = triggerToks.size ? Math.min(0.4, triggerHits * 0.2) : 0;

  return Math.min(1, best + triggerBoost);
}

/**
 * Rank the objections this lead could raise against what the rep is typing.
 *
 * @param objections  [{ id, canonical, variants[], triggers[], prior, predicted_for_account }]
 *                    `prior` is how often this family comes up for this
 *                    (solution x role x segment), from the objection library.
 * @param typed       what is in the box right now
 * @param opts.minChars  below this we show nothing — one or two letters is noise
 * @param opts.limit
 */
function rank(objections = [], typed = '', opts = {}) {
  const minChars = opts.minChars ?? 3;
  const limit = opts.limit ?? 5;
  const q = String(typed || '').trim();

  if (q.length < minChars) return { suggestions: [], reason: 'too short', typed: q };

  const scored = objections
    .filter(o => o.retired !== true)
    .map(o => {
      const match = matchScore(q, o);
      const prior = typeof o.prior === 'number' ? o.prior : 0.1;

      // Early on, the prior IS the information — three characters cannot
      // discriminate, so showing the likeliest objections for this contact is
      // the honest answer. As the query lengthens, evidence takes over.
      const priorWeight = q.length <= 4 ? 0.7 : q.length <= 8 ? 0.4 : 0.15;

      let score = (match * (1 - priorWeight)) + (prior * priorWeight);

      // An objection the card specifically predicted for THIS account beats a
      // generically common one — we had a reason to expect it here.
      if (o.predicted_for_account) score += 0.1;

      return { ...o, match, score };
    })
    // Something must actually match once they have typed enough to discriminate,
    // or the box just lists popular objections while the rep types a different one.
    .filter(s => (q.length <= 4 ? true : s.match > 0))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  return {
    typed: q,
    suggestions: scored,
    // The interesting case. Nothing matched what they are hearing, which means
    // either a new objection or one we never predicted for this segment — and
    // that is precisely what the library needs to learn next.
    unmatched: scored.length === 0 || scored.every(s => s.match === 0),
    reason: scored.length ? 'matched' : 'no match — capture as new',
  };
}

/**
 * What the box hands back when the rep commits — either picking a suggestion or
 * typing something we have never seen.
 *
 * This is the observation the objection library learns from, and it is produced
 * as a BYPRODUCT of the rep getting help. That is the only reason it will ever
 * exist: nobody fills in a post-call form, but everybody takes the counter.
 */
function commit({ objection = null, typed = '', accountId = null, repEmail = null, servedCounter = null }) {
  const heard = String(typed || '').trim();
  return {
    account_id: accountId,
    rep_email: repEmail,
    // Exactly what the prospect said, in the rep's paraphrase. For a known
    // objection this becomes a new variant, which is how matching improves.
    heard,
    objection_id: objection?.id || null,
    is_new_objection: !objection,
    counter_id: servedCounter?.id || null,
    // Recorded so the library knows whether this observation came from its
    // champion or from a deliberate exploration.
    served_as: servedCounter?.served_as || null,
    at: new Date().toISOString(),
    // Outcome is filled in later, from the transcript. The box cannot know how
    // the prospect reacted — it only knows what was said and what we offered.
    outcome: null,
    adherence: null,
  };
}

// Works as a CommonJS module server-side and as a plain script in the browser.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { rank, matchScore, commit, normalize, tokens, STOPWORDS, MIN_TOKEN };
}
if (typeof window !== 'undefined') {
  window.DRiXPushback = { rank, matchScore, commit, normalize, tokens };
}
