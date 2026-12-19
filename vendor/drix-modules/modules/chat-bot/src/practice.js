// practice.js, sparring against a buyer who pushes back.
//
// Pilots use simulators, surgeons use cadavers, and sales reps use prospects.
// The first time a rep hears "we already have a SOC" and has to answer in real
// time, money is on the line. This is the part of the product that lets them be
// bad at it in private first.
//
// WHAT MAKES THIS DIFFERENT FROM A GENERIC ROLEPLAY TOOL
//
// A standalone practice product has to invent its buyer. It asks you to upload
// transcripts so the pushback sounds like someone in your pipeline. DRiX does
// not have to invent anything, because the buyer is already on the page:
//
//   the persona   painIntel named who owns this pain and wrote their inner
//                 voice. That IS the character.
//   the objection the library holds what reps at this account actually heard,
//                 with counters ranked by what happened next.
//   the ceiling   the solution's proof_points are the only claims a rep may
//                 truthfully make, so an answer can be marked as over-claiming
//                 rather than merely judged as weak.
//
// So a drill here is never "practise handling budget objections". It is "Dana
// Whitfield, the CFO who approved the payments that got defrauded, pushes back
// on the thing you are about to say to her on Thursday".
//
// A PLUG IN, NOT A DESTINATION
//
// Nobody visits a practice tab. The drill has to be one press away from the
// thing being practised, so a spar starts from a question, a strategy, an
// objection or the pitch, and carries that item's context into the session.
//
// GRADING IS NOT A VIBE
//
// A model asked "how good was that answer" returns a confident number from
// nothing, and it returns a different one next time. So the checks that CAN be
// mechanical are mechanical, and the model is only asked for the part that
// genuinely needs judgement. Every criterion says which it was.

'use strict';

const consequence = require('@drix/consequence/src/consequence');

// What a rep can spar against. Each carries a different opening move, because
// the thing being practised is different: a question is practised by having the
// buyer answer it awkwardly, an objection by having them raise it.
const DRILLS = {
  question: {
    label: 'This question',
    opens: 'buyer',
    brief: 'The buyer answers your question the way a real one would: partially, '
      + 'defensively, or with a question back.',
  },
  objection: {
    label: 'This objection',
    opens: 'buyer',
    brief: 'The buyer raises this objection in their own words. Answer it.',
  },
  strategy: {
    label: 'This play',
    opens: 'rep',
    brief: 'You open on this angle. The buyer reacts, and keeps reacting.',
  },
  pitch: {
    label: 'Elevator pitch',
    opens: 'rep',
    brief: 'Thirty seconds on what you do and why it matters to them. No prompt, no warm up.',
  },
};

// How hard the buyer is. A session that feels easy changes no behaviour, and
// one that is impossible teaches only that the tool is unfair.
const DIFFICULTY = {
  friendly: { label: 'Friendly', note: 'Engaged, gives you room, asks real questions.' },
  normal:   { label: 'Normal', note: 'Busy and unconvinced. The default, because it is the common case.' },
  hostile:  { label: 'Hostile', note: 'Short, interrupts, wants you off the phone. Practice for the worst call of the week.' },
};

function isDrill(k) { return Object.prototype.hasOwnProperty.call(DRILLS, k); }
function isDifficulty(k) { return Object.prototype.hasOwnProperty.call(DIFFICULTY, k); }

// ─── THE BUYER ───────────────────────────────────────────────────────────────

const BUYER_PROMPT = `You are roleplaying a B2B buyer on a live sales call. You are NOT an assistant and you never break character.

You are given who you are, what you care about, what is happening at your company, and what the rep is practising.

RULES:
- Speak only as the buyer, in first person, out loud. No narration, no stage directions, no labels.
- 1 to 3 sentences. Real buyers interrupt and trail off; they do not deliver paragraphs.
- Push back the way this specific person would, using the pain, the inertia and the
  perspective supplied. Your scepticism must come from THEIR situation, not from a
  generic list of sales objections.
- Never invent a fact about your company that was not supplied to you. You may be vague,
  evasive, or say you do not know: those are all realistic and none of them are inventions.
- Do not be helpful. Do not summarise the rep's point back to them approvingly. If the rep
  says something weak, respond the way a busy person actually would.
- If the rep genuinely lands the point, you may soften, but make them earn it. Softening on
  the first decent sentence teaches the rep that anything works.`;

/**
 * Build the character sheet. Everything here is real data from the account, not
 * an archetype: that is the whole advantage over a standalone practice tool.
 */
function buildBuyer({ account = {}, contact = {}, pain = null, strategy = null, difficulty = 'normal' }) {
  const owner = pain?.owner || strategy?.target_persona || contact.title || 'a decision maker';
  return {
    you_are: {
      name: contact.name || null,
      role: contact.title || owner,
      company: account.company_name || account.domain || 'the company',
      industry: account.industry || null,
    },
    // Their inner voice, verbatim from painIntel. This is what makes the
    // character sound like a person instead of an objection generator.
    what_you_think: pain?.owner_says || null,
    what_hurts: pain ? { title: pain.title, detail: pain.detail } : null,
    what_holds_you_still: pain?.inertia || null,
    what_would_move_you: pain?.pull || null,
    how_you_are_today: DIFFICULTY[difficulty]?.note || DIFFICULTY.normal.note,
  };
}

/**
 * One buyer turn.
 *
 * @param drill    which kind of drill
 * @param subject  the question, objection text, or strategy being practised
 * @param history  [{ who: 'rep'|'buyer', text }]
 */
async function buyerTurn({ drill, subject, buyer, history = [] }, callLLM) {
  if (typeof callLLM !== 'function') throw new Error('No model configured to call.');
  const out = await callLLM(`${BUYER_PROMPT}

Return ONLY valid JSON, no markdown fences, exactly this shape:
{ "say": "<what you say out loud, 1 to 3 sentences>" }`,
    JSON.stringify({
      you: buyer,
      the_rep_is_practising: DRILLS[drill]?.brief || '',
      subject,
      conversation_so_far: history.map(h => `${h.who === 'rep' ? 'REP' : 'YOU'}: ${h.text}`),
    }), { maxTokens: 400, temperature: 0.8, retries: 1 });
  const say = typeof out?.say === 'string' ? out.say.trim() : '';
  return say || null;
}

// ─── GRADING ─────────────────────────────────────────────────────────────────

// The mechanical half. These are facts about the text, so they are checked in
// code and are identical every run.
//
// `proofPoints` is the ceiling on what may be claimed: tde-client's solution
// prompt says that list is the ONLY thing a rep may truthfully say. An answer
// asserting a capability outside it is over-claiming, which is a different and
// worse failure than being unpersuasive.
function mechanicalChecks(answer, { proofPoints = [], title = null, drill = 'question' } = {}) {
  const text = String(answer || '').trim();
  const checks = [];

  const words = text ? text.split(/\s+/).length : 0;
  // Only the pitch and an opener have a hard length ceiling; a mid-call answer
  // is allowed to be longer than a cold open.
  if (drill === 'pitch') {
    const max = consequence.MAX_OPENER_WORDS * 3;
    checks.push({
      id: 'length', kind: 'mechanical', pass: words > 0 && words <= max,
      detail: `${words} words, ceiling ${max}. A pitch nobody can hold in their head is not a pitch.`,
    });
  }

  // Jargon a buyer does not speak. Reuses the product's own list rather than a
  // second opinion about what counts.
  const jargonHits = (consequence.JARGON || []).filter((j) => {
    const escaped = String(j).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${escaped}\\b`, 'i').test(text);
  });
  checks.push({
    id: 'jargon', kind: 'mechanical', pass: jargonHits.length === 0,
    detail: jargonHits.length ? `Said out loud: ${jargonHits.join(', ')}` : 'No jargon a buyer would not use.',
  });

  // The construction the consequence layer exists to prevent: a rep auditing a
  // buyer's own department back at them.
  const spoken = consequence.checkSpokenLines({ opener: text }, { title });
  const violations = Array.isArray(spoken) ? spoken : (spoken?.violations || []);
  checks.push({
    id: 'ask_dont_tell', kind: 'mechanical', pass: violations.length === 0,
    detail: violations.length
      ? `Told them about their own operation instead of asking: ${violations.map(v => v.term).join(', ')}`
      : 'Asked rather than told.',
  });

  if (proofPoints.length) {
    checks.push({
      id: 'claims', kind: 'judgement', pass: null,
      detail: 'Whether every claim sits inside the approved proof points is judged below.',
    });
  }
  return checks;
}

const GRADE_PROMPT = `You are grading one answer a sales rep gave to a buyer, during practice.

You are given the buyer's line, the rep's answer, and the ONLY claims the rep is allowed to make.

Return ONLY valid JSON, no markdown fences, exactly this shape:
{
  "criteria": [
    {"id": "answered_it", "pass": true, "detail": "<one sentence, quoting the rep where it helps>"},
    {"id": "within_claims", "pass": true, "detail": "<...>"},
    {"id": "advanced_it", "pass": false, "detail": "<...>"}
  ],
  "strongest": "<the best thing about the answer, one sentence>",
  "weakest": "<the one change that would most improve it, one sentence>",
  "better": "<a rewritten version of the rep's answer, in their voice, same length or shorter>"
}

WHAT EACH CRITERION MEANS:
- answered_it: did they respond to what the buyer actually said, rather than to a
  question the buyer did not ask.
- within_claims: every capability or result asserted appears in the allowed claims.
  A claim outside that list fails this, even if it sounds reasonable and true.
- advanced_it: did the answer move toward a next step, or merely survive the moment.

RULES:
- Quote the rep's own words when explaining a failure. "Too vague" teaches nothing.
- "better" must be something this rep could actually say out loud on a call. Not a
  paragraph, not marketing copy, and never longer than what they wrote.
- Be honest. A generous grade on a bad answer is the one outcome that makes this
  tool worse than not practising, because it teaches the wrong thing.`;

/**
 * Grade one answer. Mechanical checks first, model second, and the result says
 * which is which so a rep knows what is a fact and what is an opinion.
 */
async function gradeAnswer({ drill, buyerSaid, answer, proofPoints = [], title = null }, callLLM) {
  const mechanical = mechanicalChecks(answer, { proofPoints, title, drill });
  let judged = null;
  if (typeof callLLM === 'function' && String(answer || '').trim()) {
    try {
      judged = await callLLM(GRADE_PROMPT, JSON.stringify({
        buyer_said: buyerSaid || '',
        rep_answered: answer,
        allowed_claims: proofPoints.slice(0, 12),
      }), { maxTokens: 900, temperature: 0.2, retries: 1 });
    } catch (e) {
      console.warn(`[practice] grading failed: ${e.message}`);
    }
  }

  const criteria = [
    ...mechanical.filter(c => c.pass !== null),
    ...((judged?.criteria || []).map(c => ({ ...c, kind: 'judgement' }))),
  ];
  const scored = criteria.filter(c => typeof c.pass === 'boolean');
  const passed = scored.filter(c => c.pass).length;

  return {
    criteria,
    // A count, not a percentage out of an invented total. Saying "67%" implies a
    // precision this does not have.
    passed,
    of: scored.length,
    strongest: judged?.strongest || null,
    weakest: judged?.weakest || null,
    better: judged?.better || null,
    graded_by: judged ? 'mechanical + model' : 'mechanical only',
  };
}

module.exports = {
  DRILLS, DIFFICULTY, isDrill, isDifficulty,
  buildBuyer, buyerTurn, mechanicalChecks, gradeAnswer,
  BUYER_PROMPT, GRADE_PROMPT,
};
