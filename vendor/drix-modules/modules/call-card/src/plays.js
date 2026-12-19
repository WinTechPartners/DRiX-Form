// plays.js — the pre-call card generator.
//
// Arctic Wolf's SDRs already cold call at volume. This module does not add a
// calling motion — it makes the call they were going to make anyway land better,
// by handing the rep a card they can read in ten seconds before they dial:
//
//   why now  → the dated trigger that makes this call relevant
//   who      → the person to ask for
//   opener   → what to say, grounded in that trigger
//   objections → what they will push back with, and the points to have ready
//   qualify  → the three questions that decide if this is real
//
// Every artifact is precomputed and stored (see sdr_cards in db.js). The rep-facing
// read is a primary-key lookup, never a generation — a rep between dials has
// ~30 seconds and a DRiX run takes 30–90.
//
// Follows the qc.js convention: the LLM function is INJECTED by the caller and
// every prompt pins the exact JSON shape, because the app's callLLM parses JSON
// but enforces no schema.

'use strict';

const { detectVendors, scoreIcpFit, SIGNAL_PACKS } = require('@drix/support/src/packs');
const consequence = require('@drix/consequence/src/consequence');
const sanitize = require('@drix/support/src/sanitize');
const personClient = require('@drix/support/src/person-client');

// 3000 was not enough for a reasoning model. glm-5.2 spent the whole budget
// thinking and returned finish_reason "length" with an empty body, so the card
// came back null and the page said "card generation returned nothing usable",
// which was true and told nobody anything. llm.js now fences the reasoning
// share, and the card gets room for the card.
const LLM_OPTS = { maxTokens: 14000, temperature: 0.4, retries: 1 };

// ─── PROMPT ──────────────────────────────────────────────────────────────────

const CARD_JSON_SHAPE = `
Return ONLY valid JSON, no markdown fences, exactly this shape:
{
  "why_now": "<ONE sentence giving the reason to call. Prefer a dated event if one was supplied. If none was, cite the strongest applicable pain from the MOST SPECIFIC tier available (company, then title, then sub-industry, then industry) and say plainly that it is a pattern rather than a dated event. NEVER say there is no reason to call.>",
  "why_now_basis": "<one of: event | company_pain | title_pain | subindustry_pain | industry_pain>",
  "opener": "<2-3 sentences the rep SAYS OUT LOUD when the prospect picks up. Conversational, contractions, no corporate voice. Reference the trigger in the first sentence. End with a question.>",
  "voicemail": "<Under 20 seconds spoken (~45 words). Name, company, one reason, callback ask. No pitch.>",
  "objections": [
    {"objection": "<what they will actually say, in their words. One sentence, spoken.>",
     "really_means": "<ONE short sentence, under about 20 words, naming what is actually behind it. Almost never the same as what they said: 'no budget' in Q4 usually means 'not a priority', and 'we already have someone' usually means 'I do not want a project'. This is read at a glance during a call, so a second sentence is a second sentence nobody reads.>",
     "counter_points": ["<3 to 5 BULLET POINTS, not a script. Each is a short phrase, under about 10 words, naming a thing the rep should have ready to talk to. A rep glances at these with a prospect on the line; they do not read them aloud. NEVER write a full sentence, never write dialogue, never use 'I' or quotation marks. Order them the way the conversation goes: acknowledge first, then the angle that reframes it, then the specific thing to ask for.>"],
     "then_ask": "<the question that follows, written out in full and spoken verbatim. This one IS a script, unlike the points above, because a question is asked word for word and a badly worded question gets a badly worded answer. It is what actually moves the call: it makes them say something specific about their own situation.>",
     "if_they_hold_points": ["<2 to 3 BULLET POINTS for when the counter does not land. Same rule as counter_points: short phrases, not sentences, never dialogue. Usually: stop pushing, get one piece of information, leave a door open. Losing gracefully beats arguing.>"],
     "grounded_in": "<which supplied fact makes this counter true, or 'general' if none>"}
  ],
  "qualify": ["<question 1>", "<question 2>", "<question 3>"],
  "tone": "<one line of delivery guidance for the opener — how to say it, not what to say>",
  "displacement": "<if an incumbent vendor is known, the specific angle against it; otherwise empty string>",
  "claims_made": ["<every factual assertion about THIS prospect that appears anywhere above, one per line>"]
}

HANDLING A DISCLOSED INCIDENT (signal 'breach_history') — READ THIS CAREFULLY:

If the prospect had a disclosed security incident, they ALREADY KNOW. You are not
revealing anything, and a card written as though you were will make the rep sound
absurd. The value is the opposite: it is a dated, specific thing the buyer already
carries, which lets the rep ask what it COST them — a number the prospect says out
loud themselves.

So for a 'breach_history' signal:
- The opener REFERENCES it briefly and moves straight to a question. Never explains
  it back to them, never states consequences they lived through.
- Most of the value goes in "qualify". Aim those questions at cost and aftermath:
  what it ran to all in, how long recovery took, whether customers were lost,
  what the cyber-insurance renewal looked like afterwards. Insurance is often the
  sharpest of these — post-incident premium hikes are brutal and it opens budget.
- "tone" MUST warn the rep to be curious, not accusatory. "You got breached"
  delivered flat is rubbing their nose in it and the call is over.
- NEVER claim the solution would have prevented it. You do not know that, and it
  is the fastest way to lose credibility with a security buyer.

THERE IS ALWAYS A REASON TO CALL. READ THIS CAREFULLY:

A dated event is the BEST reason, not the only one. Most accounts will never have
one, and a card that shrugs and says "no fresh trigger, this is a cold touch" is
useless to the rep holding it. You are given pain at up to four levels:

  company_pain      — drawn from THIS company's own profile. Strongest non-event
                      reason. Cite it as something true of their business, never
                      as something you detected or audited.
  title_pain        — what the person being called personally owns. Use when the
                      contact's role is known.
  subindustry_pain  — the pattern in their specific segment ("MSPs serving
                      regulated clients").
  industry_pain     — the broad force. Weakest, but still a reason.

Use the MOST SPECIFIC tier you were actually given.

THE HEDGE IS MANDATORY, NOT STYLISTIC. When why_now_basis is any *_pain, the
why_now sentence MUST carry an explicit pattern marker. Allowed markers:
"most", "usually", "typically", "tends to", "we often see", "in our experience",
"companies in that position generally". A pain sentence with no marker asserts
you inspected them, and it will be rejected.

The trap is mixing a profile FACT with a pain INFERENCE and stating both as fact.
The profile may establish what tools they run. It does NOT establish that those
tools are poorly integrated, that their team is stretched, or that anything is
going wrong. That half is always a pattern.

  FAIL: "Acme runs Guardz, Macrium and NINJIO as separate tools, which creates
        integration overhead and visibility gaps."
        (tools = fact, "creates overhead" = inference asserted as fact)
  PASS: "Acme runs Guardz, Macrium and NINJIO, and most MSPs carrying three
        separate consoles tell us the swivel-chair between them is where things
        get missed."
        (fact stated as fact, consequence stated as pattern, invites a yes or no)

The two examples above are SHAPES, not scripts. Never reuse their wording. A
phrase that appears on every card in a territory is a tell, and a rep who reads
the same simile to four prospects in a row sounds like a robot.

You are not claiming to have inspected them. You are saying this is common in
their position and asking whether it is true for them.

HARD RULES:
- Ground every factual claim in the SIGNALS, PAIN or SOLUTION data supplied. Invent nothing.
- Never state a headcount, budget, tool, incident, or person that was not supplied to you.
- "claims_made" must list every prospect-specific factual assertion you made. This is
  checked by a separate verification agent. Omitting one is a failure.
- The rep says these words on a live call. Anything you invent, they will say aloud and be wrong.
- Exactly 5 objections, ranked most-likely first.`;

const CARD_PROMPT = `You are a senior SDR coach building a pre-call card for a rep who is about to dial this account. The rep has roughly ten seconds to read it.

You are given: the prospect account, the signals DRiX detected about them, who the rep sells for, and the ICP thesis.

Write for the EAR, not the page. The opener is spoken. Short sentences. No "I hope this finds you well", no "I wanted to reach out", no "solutions provider". A real person calling another real person about a specific thing they noticed.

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

${CARD_JSON_SHAPE}`;

// ─── SIGNAL → PROMPT TEXT ────────────────────────────────────────────────────

// Compact the stored signal rows into something an LLM can reason over without
// burning context on payload noise. Recency is included because "why now"
// depends on it — a trigger from yesterday reads differently to one from March.
function summarizeSignals(signals = {}, { now = Date.now() } = {}) {
  const out = [];
  for (const [key, sig] of Object.entries(signals || {})) {
    if (!sig) continue;
    const changedAt = sig.changed_at || sig.changedAt || null;
    const ageDays = changedAt ? Math.floor((now - new Date(changedAt).getTime()) / 86400000) : null;
    out.push({
      signal: key,
      summary: sig.label || '',
      detail: sig.payload || sig.detail || null,
      age_days: ageDays,
      freshness: ageDays == null ? 'unknown' : ageDays <= 7 ? 'fresh' : ageDays <= 30 ? 'recent' : 'stale',
    });
  }
  // Freshest first — the trigger the opener should use is at the top.
  return out.sort((a, b) => (a.age_days ?? 9999) - (b.age_days ?? 9999));
}

// ─── BATTLECARD JOIN ─────────────────────────────────────────────────────────
//
// company-intel detects which vendors an account runs; competitive-intel writes
// offensive battlecard atoms per competitor. Nothing connected them, so a rep
// hearing "we already use CrowdStrike" got a generic answer. This picks the
// battlecard that matches the detected incumbent.

function selectBattlecards(incumbentVendors = [], battlecardAtoms = []) {
  if (!incumbentVendors.length || !battlecardAtoms.length) return [];
  const matches = [];
  for (const vendor of incumbentVendors) {
    const escaped = vendor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\b${escaped}\\b`, 'i');
    const hits = battlecardAtoms.filter((a) => {
      const text = a.claim || a.text || a.content || String(a);
      const against = a.competitor || a.against || '';
      return re.test(against) || re.test(text);
    });
    if (hits.length) {
      matches.push({
        vendor,
        points: hits.slice(0, 3).map(a => a.claim || a.text || a.content || String(a)),
      });
    }
  }
  return matches;
}

// ─── CARD BUILDER ────────────────────────────────────────────────────────────

/**
 * Build one pre-call card.
 *
 * @param input {
 *   account:      { domain, company_name, employee_count? },
 *   signals:      { <key>: {label, payload, changed_at} }   — from db.getSignals or pulseCompany
 *   solution:     { name, summary, proof_points: [] }       — what the rep sells
 *   contact:      { name, title, linkedin_url } | null      — from the full tier, optional
 *   battlecards:  [ atoms ]                                 — from competitive-intel, optional
 *   signalPack:   'security' | 'generic'
 * }
 * @param callLLM the app's callLLM(systemPrompt, userContent, opts) → parsed JSON
 * @returns the card object, or null if generation failed.
 */
// Pain, tiered, for the "there is always a reason to call" fallback. The title
// tier is not a separate generation: painIntel biases persona_primary toward the
// contact's role, so a pain whose owner matches the person being called IS the
// title-level reason and is promoted accordingly.
function painForPrompt(painGroups, contactTitle) {
  if (!painGroups) return null;
  // The card's writer sees every company pain, not four of them. It picks the
  // angle it opens on, and a chooser shown a truncated list chooses from a
  // truncated list. The tiers are capped at what the generator produces.
  const CAP = { company: 6, subindustry: 4, industry: 2 };
  const shape = (list, tier) => (Array.isArray(list) ? list : []).slice(0, CAP[tier] || 4).map(p => ({
    tier,
    pain: p.title || '',
    what_it_is: p.description || '',
    owned_by: p.persona_primary?.title || null,
    their_words: p.persona_primary?.perspective || null,
    urgency: p.persona_primary?.urgency || null,
    economic_lever: p.persona_primary?.economic_lever || null,
    inertia: p.persona_primary?.inertia_force || null,
  })).filter(p => p.pain);

  const company = shape(painGroups.company_pain, 'company');
  const sub = shape(painGroups.subindustry_pain, 'subindustry');
  const industry = shape(painGroups.industry_pain, 'industry');

  const title = String(contactTitle || '').toLowerCase();
  const ownedByThem = title
    ? [...company, ...sub, ...industry].filter(p => p.owned_by && title.includes(String(p.owned_by).split('/')[0].toLowerCase()))
    : [];

  return {
    company_pain: company,
    title_pain: ownedByThem,
    subindustry_pain: sub,
    industry_pain: industry,
  };
}


// The fields on a card where a presumption can hide. The opener and voicemail
// are already covered by checkSpokenLines; these are the ones that were not.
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

/**
 * Find presumptions in a card's objection points and rewrite them in place.
 *
 * One model call for the whole card rather than one per point: a card carries
 * at most a dozen bullets and they are short.
 *
 * Failure is not fatal. If the repair call fails, the offending points are
 * dropped rather than shipped, because a point that presumes a fact is worse
 * than one fewer point: the rep says it out loud and cannot defend it.
 */
async function repairPresumptions(card, account, callLLM) {
  const objections = Array.isArray(card?.objections) ? card.objections : [];
  if (!objections.length) return;

  // Flatten to addressable slots so a repair can be written straight back.
  const slots = [];
  objections.forEach((o, oi) => {
    for (const field of PRESUMPTION_FIELDS) {
      const list = Array.isArray(o?.[field]) ? o[field] : [];
      const hits = consequence.checkPresumptions({ [field]: list });
      for (const h of hits) slots.push({ oi, field, index: h.index, text: list[h.index], why: h.why, fix: h.fix });
    }
  });
  if (!slots.length) return;

  console.warn(`[plays] ${account.domain}: ${slots.length} counter point(s) presumed a fact about the prospect, repairing`);

  let out = null;
  try {
    out = await callLLM(REPAIR_PROMPT, JSON.stringify({
      points: slots.map((s, i) => ({ i, point: s.text, what_is_wrong: s.why, shape_of_the_fix: s.fix })),
    }), { maxTokens: 2000, temperature: 0.3, retries: 1 });
  } catch (e) {
    console.warn(`[plays] presumption repair failed for ${account.domain}: ${e.message}`);
  }

  const fixed = new Map();
  for (const f of (out?.fixed || [])) {
    if (typeof f?.i === 'number' && typeof f?.point === 'string' && f.point.trim()) {
      fixed.set(f.i, f.point.trim());
    }
  }

  // Apply back to front within each list so earlier indexes stay valid when a
  // point has to be dropped.
  const drops = [];
  slots.forEach((slot, i) => {
    const replacement = fixed.get(i);
    const list = card.objections[slot.oi][slot.field];
    if (!Array.isArray(list)) return;
    // A repair that still presumes something is not a repair.
    const stillBad = replacement
      ? consequence.checkPresumptions({ x: [replacement] }).length > 0
      : true;
    if (replacement && !stillBad) list[slot.index] = replacement;
    else drops.push(slot);
  });

  for (const slot of drops.sort((a, b) => b.index - a.index)) {
    const list = card.objections[slot.oi][slot.field];
    if (Array.isArray(list)) list.splice(slot.index, 1);
  }
  if (drops.length) {
    console.warn(`[plays] ${account.domain}: dropped ${drops.length} point(s) that could not be repaired`);
  }
}

async function buildCard(input, callLLM) {
  const {
    account = {}, signals = {}, solution = {}, contact = null,
    battlecards = [], signalPack = 'security', painGroups = null, profile = null,
  } = input || {};

  if (typeof callLLM !== 'function') throw new Error('plays: callLLM must be injected');
  if (!account.domain) throw new Error('plays: account.domain is required');

  const pack = SIGNAL_PACKS[signalPack] || SIGNAL_PACKS.generic;
  const summarized = summarizeSignals(signals);
  // Translate findings into what can be said to a non-technical person who just
  // picked up the phone, and rank by whether it can carry a cold open at all.
  const framed = consequence.translate(summarized, { title: contact?.title });

  // Incumbents: prefer the dedicated signal, fall back to scanning signal labels
  // so a card still names a competitor when the pulse predates that signal.
  const incumbents = signals.incumbent_vendors?.payload?.vendors
    || detectVendors(summarized.map(s => `${s.summary} ${JSON.stringify(s.detail || '')}`), pack.vendors || []);

  const matchedBattlecards = selectBattlecards(incumbents, battlecards);

  const openRoles = signals.open_roles?.payload?.detail
    || signals.open_roles?.payload?.roles
    || [];
  const fit = scoreIcpFit({
    employeeCount: account.employee_count ?? null,
    employeeRange: profile?.employee_range || null,
    openRoles: Array.isArray(openRoles) ? openRoles : [],
    profile,
    signalPack,
  });

  const payload = {
    prospect: {
      company: account.company_name || account.domain,
      domain: account.domain,
      employee_count: account.employee_count ?? 'unknown',
      industry: profile?.industry || account.industry || null,
      summary: account.summary || profile?.summary || profile?.description || '',
      company_profile: profile,
    },
    contact: contact ? { name: contact.name, title: contact.title, ...personClient.backgroundFor(contact) } : null,

    // The signals are NOT handed over raw. Passing `summarized` here is what
    // produced openers like "your site is missing two security headers" — the
    // writer was given a technical label and asked to make conversation out of
    // it. Now each finding arrives already split into what we may SAY
    // (consequence) and what we merely KNOW (evidence), with the weak,
    // everybody-has-this findings marked as unusable for an opener.
    reasons_to_call: framed.openers,
    corroboration_after_they_engage: framed.support,
    internal_only_never_speak: framed.internal.map(f => ({ signal: f.signal, evidence: f.evidence })),
    has_a_dated_event: framed.canColdOpen,
    // Used when there is no dated event, which is most accounts. Never empty
    // in practice: industry pain always applies to somebody.
    pain_reasons_to_call: painForPrompt(painGroups, contact?.title),
    known_incumbent_vendors: incumbents,
    battlecard_points: matchedBattlecards,
    solution: {
      name: solution.name || 'the solution',
      summary: solution.summary || '',
      proof_points: (solution.proof_points || []).slice(0, 8),
    },
    icp_thesis: pack.icp ? {
      target: `${pack.icp.employeeMin}–${pack.icp.employeeMax} employees, sweet spot ${pack.icp.sweetSpotMin}–${pack.icp.sweetSpotMax}`,
      profile: `No full in-house SOC. Security team of ${pack.icp.maxSecurityHeadcount} or fewer — overwhelmed by alert fatigue and tool sprawl, but sophisticated enough to know they need more.`,
      fit_assessment: fit,
    } : null,
  };

  let card;
  try {
    card = await callLLM(`${CARD_PROMPT}\n\n${consequence.CONVERSATION_RULES}`, JSON.stringify(payload), LLM_OPTS);
  } catch (err) {
    console.error(`[plays] card generation failed for ${account.domain}: ${err.message}`);
    return null;
  }
  if (!card || typeof card.opener !== 'string') {
    console.error(`[plays] card generation returned no usable card for ${account.domain}`);
    return null;
  }

  // Repair anything that presumed a fact about the prospect.
  //
  // QC on Bank OZK failed the card for two counters: "A small team can't watch
  // alerts around the clock" and "most banks your size have someone". Neither
  // used jargon, so the spoken-line check did not see them. Both asserted the
  // prospect's team size, which nothing established and which they know the
  // answer to, so a wrong guess costs the credibility of everything after it.
  //
  // Asking the prompt more nicely is not a fix, because the prompt already asks
  // and the model already agreed. This checks the output and repairs it, which
  // is the same discipline the drip's continuity rule follows.
  await repairPresumptions(card, account, callLLM);

  return sanitize.scrub({
    account_domain: account.domain,
    company_name: account.company_name || account.domain,
    why_now: card.why_now || '',
    why_now_basis: card.why_now_basis || (input.painGroups ? 'pain' : 'event'),
    opener: card.opener || '',
    voicemail: card.voicemail || '',
    objections: Array.isArray(card.objections) ? card.objections.slice(0, 5) : [],
    qualify: Array.isArray(card.qualify) ? card.qualify.slice(0, 4) : [],
    tone: card.tone || '',
    displacement: card.displacement || '',
    claims_made: Array.isArray(card.claims_made) ? card.claims_made : [],
    // Non-LLM fields — computed, so they are always trustworthy.
    contact: contact || null,
    fit,
    incumbent_vendors: incumbents,
    signals_used: summarized.map(s => ({ signal: s.signal, summary: s.summary, freshness: s.freshness })),
    // What to say if they ask "how would you know that?" — credible answered,
    // creepy volunteered, so it rides along separately from the spoken lines.
    proof_if_asked: [...framed.openers, ...framed.support].map(f => ({ signal: f.signal, proof: f.proof_if_asked })),
    cold_touch: !framed.canColdOpen,
    // Who this was written for. QC needs it to know which vocabulary is
    // allowed, and a card angled at a CFO must not be reused for an IT director.
    written_for_role: framed.role,
    built_at: new Date().toISOString(),
  });
}

module.exports = {
  // Exported so the repair can be tested against the real card that failed QC,
  // rather than only through a full generation.
  repairPresumptions,
 buildCard, selectBattlecards, summarizeSignals, CARD_PROMPT };
