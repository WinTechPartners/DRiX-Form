// complete.js, finishing what the token cap cut off.
//
// WHY THIS EXISTS
//
// The discovery prompt asks for exactly 3 questions and exactly 5 emails. The
// Bank OZK page shipped with one question and no emails at all. Nothing was
// broken in the sense of throwing: the model hit its output cap mid JSON,
// salvageJSON closed the open braces, and a valid looking object came back
// holding whatever had finished streaming. Questions are early in the schema so
// one survived. emailCampaign is last, so it was gone entirely.
//
// Every layer behaved. llm.js logged "Response truncated". The salvage worked.
// The page rendered what it was given. The only thing missing was anyone
// asking whether what came back was the shape that was ordered.
//
// THE RULE
//
// A list with a required length is checked against that length. If it is short,
// we ask for the rest, telling the model exactly what already exists so it
// writes the missing items rather than a different version of the same ones.
// A top up is a small prompt producing a few items, so it is nowhere near the
// cap that caused the problem.
//
// If the top up also comes back short, the caller is told plainly. A page that
// says "three of five emails, the engine was cut off" is honest. A page that
// silently shows one question while the product promises three teaches a rep
// that the tool is unreliable, and they are right.

'use strict';

/**
 * Bring a list up to its required length by asking for only the missing items.
 *
 * @param have      the list as it came back, possibly short or undefined
 * @param want      how many there should be
 * @param describe  (item) => a short string identifying it, so the model can
 *                  see what exists and not rewrite it
 * @param ask       (missing, existing) => Promise<array>, the top up call
 * @param label     for logging
 * @returns {Promise<{ list, complete, asked_for, got }>}
 */
async function topUp({ have, want, describe, ask, label = 'list' }) {
  const list = Array.isArray(have) ? have.filter(Boolean) : [];
  if (list.length >= want) return { list: list.slice(0, want), complete: true, asked_for: 0, got: 0 };

  const missing = want - list.length;
  console.warn(`[complete] ${label}: got ${list.length} of ${want}, asking for ${missing} more`);

  let extra = [];
  try {
    const existing = list.map(describe).filter(Boolean);
    extra = await ask(missing, existing);
    extra = Array.isArray(extra) ? extra.filter(Boolean) : [];
  } catch (e) {
    console.warn(`[complete] ${label}: top up failed: ${e.message}`);
  }

  const merged = list.concat(extra).slice(0, want);
  if (merged.length < want) {
    console.warn(`[complete] ${label}: still short, ${merged.length} of ${want}`);
  } else {
    console.log(`[complete] ${label}: completed to ${want}`);
  }
  return { list: merged, complete: merged.length >= want, asked_for: missing, got: extra.length };
}

/**
 * Was this object produced by closing the braces on a cut off response?
 * A caller that knows the answer can decide to verify rather than trust.
 */
function looksTruncated(obj, spec) {
  for (const [key, want] of Object.entries(spec || {})) {
    const v = obj?.[key];
    if (!Array.isArray(v) || v.length < want) return true;
  }
  return false;
}

module.exports = { topUp, looksTruncated };
