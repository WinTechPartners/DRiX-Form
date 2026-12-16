// objection-db.js — the part of DRiX that gets better on its own.
//
// Everything else in this system is a guess made before the call: a model
// predicts the objections, writes counters, and nobody ever finds out whether
// they worked. This closes that loop. Transcripts come back, every counter gets
// scored on what the prospect actually did next, and the library re-ranks itself.
//
// After a few hundred calls the claim stops being "our model wrote this" and
// becomes "when a CFO at a 200-500 person company says they already have a SOC,
// this response draws a follow-up question three times more often than the one
// your team uses today." That is a different kind of product.
//
// ─── WHAT WE LEARN FROM, AND WHAT WE REFUSE TO ───────────────────────────────
//
// NOT sentiment. "The prospect seemed receptive" is unfalsifiable, and a model
// asked to judge it will produce a confident number from nothing. Behaviour is
// countable and much harder to fake: did they ask a follow-up, did they talk
// more or less, did they change the subject, did the same objection come back
// twenty minutes later in different words.
//
// ─── THE TWO WAYS THIS QUIETLY FAILS ─────────────────────────────────────────
//
// 1. SLICING TOO FINE. Thirty reps sounds like plenty until you split by
//    objection x role x segment and every cell holds three calls. We rank on the
//    Wilson lower bound, so a 1-for-1 counter never outranks 40-for-60, and a
//    cell has to earn its way past MIN_OBSERVATIONS before it is trusted at all.
//
// 2. ONLY EVER SERVING THE WINNER. If the champion is always shown, no
//    challenger is ever tested, and whatever won early on tiny numbers is locked
//    in forever. So selection explores on purpose.

'use strict';

// Below this, a counter's record is decoration. We still serve it — that is how
// it earns observations — but it is ranked by prior, not by its own numbers.
const MIN_OBSERVATIONS = Number(process.env.OBJECTION_MIN_OBS || 8);

// How often to deliberately serve a challenger instead of the champion. Too low
// and the library ossifies; too high and reps get served weak material.
const EXPLORE_RATE = Number(process.env.OBJECTION_EXPLORE_RATE || 0.2);

// ─── OUTCOMES ────────────────────────────────────────────────────────────────
//
// Ordered worst to best. Each carries the behavioural evidence that justifies
// it, because these definitions are the whole experiment — if they drift, every
// number computed from them becomes meaningless.

const OUTCOMES = {
  objection_recurred: {
    score: 0,
    means: 'The same objection came back later in the call, reworded. The clearest '
      + 'possible evidence the counter did not resolve anything.',
  },
  shut_down: {
    score: 0,
    means: 'The prospect ended the conversation, or moved to end it, right after.',
  },
  brushed_away: {
    score: 0.15,
    means: 'The prospect changed the subject, gave a one-word acknowledgement, or '
      + 'the rep moved on without the prospect engaging at all.',
  },
  neutral: {
    score: 0.4,
    means: 'The conversation continued without the objection resolving or hardening. '
      + 'No evidence either way.',
  },
  engaged: {
    score: 0.8,
    means: 'The prospect asked a follow-up question, or their share of the talking '
      + 'went up after the counter. The strongest routine signal that it landed.',
  },
  advanced: {
    score: 1,
    means: 'A next step was agreed in the same exchange. Rare, and worth more than '
      + 'everything else.',
  },
};

// Whether the rep used what we wrote at all. This moves faster than outcome data
// and costs nothing: a counter every rep silently declines to say is a bad
// counter long before there is enough outcome evidence to prove it.
const ADHERENCE = {
  used: 'Said substantially what we wrote.',
  adapted: 'Same argument, their own words. Counts as a use — reps should sound like themselves.',
  ignored: 'Answered the objection some other way, or not at all. The counter itself failed to persuade the REP.',
  not_reached: 'The objection never came up on this call.',
};

// ─── WHAT A COUNTER IS ───────────────────────────────────────────────────────
//
// Bullet points, not a paragraph.
//
// Everyone writes objection handling as prose: a tidy two to four sentence
// rebuttal. It reads well in a document and it is useless on a call. Nobody
// reads a paragraph with a prospect on the line, and a rep who tries sounds
// like they are reading, because they are.
//
// What a rep can actually use is a handful of short phrases they can glance at
// and then say in their own words. The bullets carry the SUBSTANCE, the rep
// supplies the sentence. That also fixes a second problem: a scripted counter
// makes thirty reps say the same words to the same territory, which is its own
// tell.
//
// Everything downstream takes an array. `toPoints` is the one place that
// decides what happens to a counter written before this change: it becomes a
// single bullet rather than being chopped into fake ones, because splitting a
// paragraph on full stops produces bullets nobody wrote and they read like it.

const MAX_POINT_WORDS = 14;

function toPoints(counter) {
  if (Array.isArray(counter)) {
    return counter.map(c => String(c || '').trim()).filter(Boolean);
  }
  const t = String(counter || '').trim();
  return t ? [t] : [];
}

/** Is this still a paragraph wearing a bullet's clothes? */
function isProse(point) {
  return String(point || '').trim().split(/\s+/).filter(Boolean).length > MAX_POINT_WORDS;
}

// Rendering and prompting both need one string sometimes: the voice agent's
// context, a QC payload, a log line. Joined rather than reformatted, so nothing
// silently turns bullets back into prose a rep might read aloud.
function pointsToText(counter) {
  return toPoints(counter).join(' · ');
}

// ─── SCORING ─────────────────────────────────────────────────────────────────

/**
 * Wilson lower bound at 95%.
 *
 * A plain win rate makes 1-of-1 look perfect and 40-of-60 look worse, which is
 * exactly backwards for deciding what to put in front of a rep. Wilson asks
 * "what is the worst this could plausibly be, given how much we have seen" —
 * so confidence has to be earned with volume.
 */
function wilsonLowerBound(successes, trials, z = 1.96) {
  if (!trials) return 0;
  const p = successes / trials;
  const denom = 1 + (z * z) / trials;
  const centre = p + (z * z) / (2 * trials);
  const margin = z * Math.sqrt((p * (1 - p) + (z * z) / (4 * trials)) / trials);
  return Math.max(0, (centre - margin) / denom);
}

/**
 * Turn a counter's observation history into the numbers used to rank it.
 *
 * `successes` is deliberately fractional — an "engaged" is worth more than a
 * "neutral" but less than an "advanced", and collapsing all three to a boolean
 * would throw away most of what the transcript told us.
 */
function scoreCounter(observations = []) {
  const reached = observations.filter(o => o.adherence !== 'not_reached');
  const spoken = reached.filter(o => o.adherence === 'used' || o.adherence === 'adapted');

  const successes = spoken.reduce((n, o) => n + (OUTCOMES[o.outcome]?.score ?? 0.4), 0);
  const trials = spoken.length;

  return {
    trials,
    // How many times the objection actually AROSE. Adherence is judged on this,
    // not on `trials` — a counter every rep declines to say accumulates almost
    // no trials, so gating it behind trial volume meant the single fastest
    // signal in the system could never fire. The counter nobody will say is
    // exactly the one that never earns the right to be judged.
    encounters: reached.length,
    adherence_trusted: reached.length >= MIN_OBSERVATIONS,
    // What reps do with it, which is a verdict in itself.
    adherence_rate: reached.length ? spoken.length / reached.length : null,
    ignored_count: reached.filter(o => o.adherence === 'ignored').length,
    raw_rate: trials ? successes / trials : null,
    // The ranking number. Low and untrusted until the volume is there.
    confidence: wilsonLowerBound(successes, trials),
    trusted: trials >= MIN_OBSERVATIONS,
    // Called out separately because it is the least ambiguous failure we can see.
    recurrence_rate: trials
      ? spoken.filter(o => o.outcome === 'objection_recurred').length / trials
      : null,
  };
}

/**
 * Pick which counter to put on the card.
 *
 * Not simply "the best one". A library that always serves its champion stops
 * learning the moment it has a champion, and whatever won on the first handful
 * of calls stays winning forever. So: mostly exploit, sometimes explore, and
 * always prefer an untested counter over a tested-and-mediocre one when
 * exploring — an unknown has more to teach us than a known disappointment.
 *
 * @param candidates [{ id, text, stats }]  stats from scoreCounter()
 * @param rand       injectable for deterministic tests
 */
function selectCounter(candidates = [], { rand = Math.random } = {}) {
  // A human retirement is absolute — it must not come back as an exploration
  // pick. Something a manager pulled for over-claiming does not get to reappear
  // on a card because the bandit was curious.
  const live = candidates.filter(c => c.override !== 'retired');
  if (!live.length) return null;

  const ranked = [...live].sort((a, b) => {
    const A = a.stats || {}, B = b.stats || {};
    // Trusted evidence outranks untrusted, whatever the raw numbers say.
    if (A.trusted !== B.trusted) return A.trusted ? -1 : 1;
    return (B.confidence ?? 0) - (A.confidence ?? 0);
  });

  const champion = ranked[0];
  const challengers = ranked.slice(1);
  if (!challengers.length) return { ...champion, served_as: 'champion' };

  if (rand() < EXPLORE_RATE) {
    // Untested first: a counter with no observations teaches us more than one
    // we already know is mediocre.
    const untested = challengers.filter(c => !(c.stats?.trials));
    const pool = untested.length ? untested : challengers;
    const pick = pool[Math.floor(rand() * pool.length)];
    return { ...pick, served_as: 'challenger' };
  }

  return { ...champion, served_as: 'champion' };
}

// ─── THE AI DECIDES; A HUMAN CAN OVERRULE IT ─────────────────────────────────
//
// Labelling and retirement happen automatically — at thirty reps nobody is going
// to hand-score transcripts, and a loop that needs human input to close does not
// close. But every automatic decision is overridable, and every override is
// recorded with who and why.
//
// The recording is not bookkeeping. It is the only way to answer the question
// that decides whether any of this is trustworthy: HOW OFTEN IS THE LABELLER
// WRONG? If a manager corrects a third of the labels, every number computed
// downstream is noise wearing a lab coat, and we need to know that rather than
// keep publishing confidence intervals over it.

const OVERRIDE = {
  pinned: 'A human requires this stay in the library regardless of its numbers. '
    + 'Compliance-mandated wording usually lives here — legally required phrasing '
    + 'does not get to lose a popularity contest.',
  retired: 'A human pulled it regardless of its numbers. Something the stats cannot '
    + 'see: it is off-message, it over-claims, or it made a customer angry once.',
};

/**
 * Should this counter be retired?
 *
 * Deliberately conservative — pulling material on thin evidence shrinks the
 * library to nothing, and a library of one counter cannot be A/B tested.
 *
 * @param counter.override  'pinned' | 'retired' | null — a human's standing decision
 */
function shouldRetire(stats = {}, counter = {}) {
  // A human's standing decision short-circuits the arithmetic, in both
  // directions, and says plainly that it did so.
  if (counter.override === 'pinned') {
    return {
      retire: false, decided_by: 'human', overrode_ai: true,
      reason: `pinned by ${counter.override_by || 'a human'}`
        + (counter.override_reason ? `: ${counter.override_reason}` : ''),
    };
  }
  if (counter.override === 'retired') {
    return {
      retire: true, decided_by: 'human', overrode_ai: true,
      reason: `retired by ${counter.override_by || 'a human'}`
        + (counter.override_reason ? `: ${counter.override_reason}` : ''),
    };
  }

  const verdict = (retire, reason) => ({ retire, reason, decided_by: 'ai', overrode_ai: false });

  // Checked FIRST, and on its own volume threshold. Reps voting with their feet
  // is evidence that arrives long before any outcome data, and waiting for
  // outcomes on a counter nobody will say means waiting forever.
  if (stats.adherence_trusted && stats.adherence_rate != null && stats.adherence_rate < 0.25) {
    return verdict(true, `reps decline to say it ${Math.round((1 - stats.adherence_rate) * 100)}% of the time`);
  }

  if (!stats.trusted) return verdict(false, 'not enough observations yet');
  if (stats.recurrence_rate > 0.4) {
    return verdict(true, `the objection comes back ${Math.round(stats.recurrence_rate * 100)}% of the time it is used`);
  }
  if (stats.confidence < 0.15) {
    return verdict(true, 'consistently fails to move the conversation');
  }
  return verdict(false, 'performing acceptably');
}

/**
 * A human's correction of one observation. The AI's original label is KEPT
 * rather than overwritten — throwing it away would destroy the only record of
 * whether the labeller can be trusted.
 */
function applyLabelOverride(observation, { outcome, adherence, by, reason }) {
  return {
    ...observation,
    outcome: outcome || observation.outcome,
    adherence: adherence || observation.adherence,
    label_source: 'human',
    // Preserved on purpose — this is what labellerAgreement() reads.
    ai_outcome: observation.ai_outcome ?? observation.outcome,
    ai_adherence: observation.ai_adherence ?? observation.adherence,
    overridden_by: by || null,
    override_reason: reason || null,
    overridden_at: new Date().toISOString(),
  };
}

/**
 * How often does a human disagree with the automatic label?
 *
 * The health check on the entire experiment. Every confidence interval in this
 * module rests on the labeller being roughly right; if it is not, they are
 * decoration. Watch this before trusting anything else here.
 */
function labellerAgreement(observations = []) {
  const reviewed = observations.filter(o => o.label_source === 'human');
  if (!reviewed.length) {
    return { reviewed: 0, agreement: null, verdict: 'nothing reviewed yet — the labeller is unaudited' };
  }
  const agreed = reviewed.filter(o => o.outcome === o.ai_outcome && o.adherence === o.ai_adherence).length;
  const agreement = agreed / reviewed.length;
  return {
    reviewed: reviewed.length,
    agreement,
    // Disagreement on which specific labels — a labeller that only confuses
    // neutral and brushed_away is a different problem from one that cannot tell
    // engaged from shut_down.
    confusions: reviewed
      .filter(o => o.outcome !== o.ai_outcome)
      .map(o => ({ ai_said: o.ai_outcome, human_said: o.outcome })),
    verdict: agreement >= 0.85 ? 'labeller looks trustworthy'
      : agreement >= 0.7 ? 'labeller is drifting — review the rubric'
      : 'labeller is unreliable; treat every number in this module as provisional',
  };
}

module.exports = {
  OUTCOMES, ADHERENCE, OVERRIDE, MIN_OBSERVATIONS, EXPLORE_RATE,
  toPoints, isProse, pointsToText, MAX_POINT_WORDS,
  wilsonLowerBound, scoreCounter, selectCounter, shouldRetire,
  applyLabelOverride, labellerAgreement,
};
