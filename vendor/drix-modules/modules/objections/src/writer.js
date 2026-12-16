'use strict';
// Objection COUNTER WRITING, moved out of DRiX-Engage plays.js (CARD_PROMPT,
// CARD_JSON_SHAPE, REPAIR_PROMPT, repairPresumptions). Prompt text is copied
// verbatim; only the pre-call-card parts (opener, voicemail, qualify) stay behind.
// The LLM and the presumption checker are injected, so this has no dependency on
// Engage and can be tested without a key.

const WRITER_PROMPT = `You are a senior SDR coach writing the objection section of a pre-call card for a rep who is about to dial this account. The rep has roughly ten seconds to read it.

You are given: the prospect account, who the rep sells for, the solution, the known incumbent vendors, and battlecard points.

Write for the EAR, not the page.

The objection list is the most valuable part of this card, and it is where a thin card gets a rep hung up on. Give the five the rep will actually hit on THIS account, given what is known about them, not generic ones. If the account is known to run a competing tool, one objection must be about that tool.

Go DEEP on each one. A one-line comeback is worthless on a live call, because the prospect says the objection and then keeps talking, and the rep needs to know what is underneath it, what to say, what to ask next, and when to stop. Every objection gets all four:

- really_means: what is actually behind it. People rarely object with their real reason. "No budget" in Q4 is usually "not a priority this year". "We already have someone" is usually "I do not want to run a project". Name the real one.
- counter_points: BULLETS, not a paragraph and not a script. Nobody reads a paragraph
  with a prospect on the line, and a rep who tries to recite one sounds like they are
  reading, because they are. These are the things to have ready, in the order the
  conversation goes, so a rep can glance down and then say it in their own words.
  Write "their MSP covers uptime, not 3am alerts", never "That's fair, and most MSPs
  are contracted for uptime rather than watching alerts at three in the morning."
  The first bullet still acknowledges the objection as reasonable, because a rep who
  argues makes the prospect defend their position harder, and a defended position is
  much more expensive to move than an undefended one.
  NEVER assert a fact about this prospect that you were not given. Not their team
  size, not their headcount, not their budget, not what tools they run, not that
  they are stretched or short-staffed. "A small team can't watch alerts" and
  "most banks your size have someone" both guess at a number nobody supplied, and
  the prospect knows the real one, so a wrong guess costs you everything you say
  after it. Make it a pattern they can confirm or correct ("most regional banks
  have someone on call"), or make it a question. The point survives either way;
  only the guess is lost.
- then_ask: the question that follows. This is the part that moves the call, because it makes them say something specific about their own situation instead of repeating the brush-off.
- if_they_hold: what to do when it does not land. Usually stop pushing, get one useful piece of information, and leave the door open. A rep who knows how to lose gracefully gets called back; one who argues does not.

Return ONLY valid JSON, no markdown fences, exactly this shape:
{
  "objections": [
    {"objection": "<what they will actually say, in their words. One sentence, spoken.>",
     "really_means": "<ONE short sentence, under about 20 words, naming what is actually behind it. Almost never the same as what they said: 'no budget' in Q4 usually means 'not a priority', and 'we already have someone' usually means 'I do not want a project'. This is read at a glance during a call, so a second sentence is a second sentence nobody reads.>",
     "counter_points": ["<3 to 5 BULLET POINTS, not a script. Each is a short phrase, under about 10 words, naming a thing the rep should have ready to talk to. A rep glances at these with a prospect on the line; they do not read them aloud. NEVER write a full sentence, never write dialogue, never use 'I' or quotation marks. Order them the way the conversation goes: acknowledge first, then the angle that reframes it, then the specific thing to ask for.>"],
     "then_ask": "<the question that follows, written out in full and spoken verbatim. This one IS a script, unlike the points above, because a question is asked word for word and a badly worded question gets a badly worded answer. It is what actually moves the call: it makes them say something specific about their own situation.>",
     "if_they_hold_points": ["<2 to 3 BULLET POINTS for when the counter does not land. Same rule as counter_points: short phrases, not sentences, never dialogue. Usually: stop pushing, get one piece of information, leave a door open. Losing gracefully beats arguing.>"],
     "grounded_in": "<which supplied fact makes this counter true, or 'general' if none>"}
  ],
}`;

const PRESUMPTION_FIELDS = ['counter_points', 'if_they_hold_points'];

const REPAIR_PROMPT = `You are fixing sales talking points that assert something about a prospect which nobody established.

Each point is a short bullet a rep glances at during a live call. You are given the point, what is wrong with it, and the shape the fix should take.

THE RULE

The underlying point is almost always right. Do not delete it and do not replace it with something vaguer. Move it from an ASSERTION about this prospect into a PATTERN they can confirm or correct, or into a QUESTION.

"A small team can't watch alerts around the clock" becomes "a team can't cover 3am without dedicated coverage": same point, asserts nothing.
"most banks your size have someone" becomes "most regional banks have someone on call": same point, no guess at their size.

RULES
- Keep it a BULLET. Short phrase, under about 10 words, no full sentences, no dialogue, no "I", no quotation marks.
- Keep the original meaning. A fix that loses the argument is not a fix.
- Never substitute a different unestablished fact for the one you removed.
- No dashes as sentence punctuation.

Return ONLY valid JSON, no markdown fences:
{ "fixed": [ {"i": 0, "point": "<the repaired bullet>"} ] }`;

const FIELDS = ['objection', 'really_means', 'counter_points', 'then_ask', 'if_they_hold_points', 'grounded_in'];

/** Shape one model objection: keep only the declared fields, bullets as string arrays. */
function normalise(o) {
  if (!o || typeof o.objection !== 'string' || !o.objection.trim()) return null;
  const arr = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()) : []);
  return {
    objection: o.objection.trim(),
    really_means: typeof o.really_means === 'string' ? o.really_means.trim() : '',
    counter_points: arr(o.counter_points),
    then_ask: typeof o.then_ask === 'string' ? o.then_ask.trim() : '',
    if_they_hold_points: arr(o.if_they_hold_points),
    grounded_in: typeof o.grounded_in === 'string' && o.grounded_in.trim() ? o.grounded_in.trim() : 'general',
  };
}

/**
 * Find presumptions in objection bullets and rewrite them in place (one LLM call
 * for the whole set). If repair fails or the repair still presumes, the bullet is
 * dropped: a point that presumes a fact is worse than one fewer point.
 * `check` is consequence.checkPresumptions, injected.
 */
async function repairPresumptions(objections, { callLLM, check, label = 'objections' }) {
  const list = Array.isArray(objections) ? objections : [];
  const slots = [];
  list.forEach((o, oi) => {
    for (const field of PRESUMPTION_FIELDS) {
      const pts = Array.isArray(o && o[field]) ? o[field] : [];
      for (const h of check({ [field]: pts })) slots.push({ oi, field, index: h.index, text: pts[h.index], why: h.why, fix: h.fix });
    }
  });
  if (!slots.length) return { repaired: 0, dropped: 0 };

  let out = null;
  try {
    out = await callLLM(REPAIR_PROMPT, JSON.stringify({
      points: slots.map((s, i) => ({ i, point: s.text, what_is_wrong: s.why, shape_of_the_fix: s.fix })),
    }), { maxTokens: 2000, temperature: 0.3, retries: 1 });
  } catch (e) { out = null; }

  const fixed = new Map();
  for (const f of (out && out.fixed) || []) {
    if (typeof f?.i === 'number' && typeof f?.point === 'string' && f.point.trim()) fixed.set(f.i, f.point.trim());
  }
  const drops = [];
  let repaired = 0;
  slots.forEach((slot, i) => {
    const r = fixed.get(i);
    const stillBad = r ? check({ x: [r] }).length > 0 : true;
    if (r && !stillBad) { list[slot.oi][slot.field][slot.index] = r; repaired++; } else drops.push(slot);
  });
  for (const slot of drops.sort((a, b) => b.index - a.index)) list[slot.oi][slot.field].splice(slot.index, 1);
  return { repaired, dropped: drops.length };
}

/**
 * writeObjections({ account, contact, solution, incumbents, battlecards, painGroups }, { callLLM, check })
 * Returns { objections: [exactly up to 5], repair: {repaired, dropped} } or null when the model returns nothing usable.
 */
async function writeObjections(input, deps) {
  const { callLLM, check } = deps || {};
  if (typeof callLLM !== 'function') throw new Error('objections: callLLM must be injected');
  if (typeof check !== 'function') throw new Error('objections: check (consequence.checkPresumptions) must be injected');
  const { account = {}, contact = null, solution = {}, incumbents = [], battlecards = [], painGroups = null } = input || {};
  if (!account.domain) throw new Error('objections: account.domain is required');

  const payload = {
    account: { domain: account.domain, company_name: account.company_name || account.domain, employee_count: account.employee_count ?? 'unknown', industry: account.industry || null, summary: account.summary || '' },
    contact: contact ? { name: contact.name, title: contact.title } : null,
    pain_reasons_to_call: painGroups || null,
    known_incumbent_vendors: incumbents,
    battlecard_points: battlecards,
    solution: { name: solution.name || 'the solution', summary: solution.summary || '', proof_points: (solution.proof_points || []).slice(0, 8) },
  };
  let res;
  try { res = await callLLM(WRITER_PROMPT, JSON.stringify(payload), { maxTokens: 8000, temperature: 0.4, retries: 1 }); } catch (e) { return null; }
  const objections = (Array.isArray(res && res.objections) ? res.objections : []).map(normalise).filter(Boolean).slice(0, 5);
  if (!objections.length) return null;
  const repair = await repairPresumptions(objections, { callLLM, check });
  return { objections, repair };
}

module.exports = { WRITER_PROMPT, REPAIR_PROMPT, PRESUMPTION_FIELDS, FIELDS, normalise, repairPresumptions, writeObjections };
