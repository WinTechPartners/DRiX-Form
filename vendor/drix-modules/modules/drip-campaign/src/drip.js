// drip.js, the five emails, written here.
//
// WHY THIS EXISTS
//
// SDR's drip used to be delegated to DRiX Mail, on the reasoning that DRiX Mail
// was the email engine of record and enforced two rules this repo did not: the
// five emails are ONE accumulating case, and every factual claim traces back to
// a supplied atom.
//
// Three things were wrong with that.
//
// First, it never ran. mail-client returns null when it has no sender domain,
// and only pulse-runner ever supplied one, so every drip a rep has seen from
// the lead page came from the thin fallback writer and nothing said so.
//
// Second, the service rejects the credentials. Both SDR's key and Leads' key
// come back "Invalid or revoked API key", so the drip is broken on both sides
// of that seam right now.
//
// Third, and the part that makes the other two moot: writing the words of an
// email is not the same job as sending one. Delivery deserves a service of its
// own. Copy, for a company this repo already researched, using pain this repo
// already generated, anchored on a strategy this repo already chose, does not.
// Every input was already here. Only the prompt was somewhere else.
//
// So the rules move here rather than the work moving away. They are good rules,
// and their absence is exactly why the fallback drip read as generic:
//
//   CONTINUITY   the five are one accumulating case. Each email after the first
//                builds on a specific point an earlier one raised. Five emails
//                that could be read in any order are five cold emails, and the
//                fourth one gets the same response as the first.
//
//   GROUNDING    nothing is asserted that was not supplied. No invented figure,
//                incident, date, headcount or system. A prospect who spots one
//                fabricated detail correctly stops believing the other four.
//
//   ROLE         written to the named title. A drip that reads the same to a
//                CFO and a CTO was written to neither.
//
// Continuity and grounding are checked after generation, in code, not merely
// asked for in the prompt. The checks are advisory and surface as warnings on
// the page rather than failing the build, because a flagged drip a rep can read
// and fix beats no drip at all.

'use strict';

const personClient = require('@drix/support/src/person-client');

const DAYS = ['Day 1', 'Day 4', 'Day 8', 'Day 14', 'Day 21'];

const DRIP_PROMPT = `You write the five email drip for one salesperson approaching one company.

THE ONE RULE THAT MATTERS MOST

The five emails are ONE accumulating case, not five independent pitches that happen to share a pain. Every email after the first must explicitly reference or build on a specific observation, angle or question raised in an earlier email in this sequence. The prospect sees all five. If email four could have been email one, you have written five cold emails instead of a sequence, and you have failed.

GROUNDING

Every statement of fact must come from FACTS, a list of atoms, each with an id. FACTS holds what the seller's product is and does, and what is publicly known about the company you are writing to. A statement of fact is anything about the product, what it does or saves, what the market or other companies do, what the company is or offers, or any number. If it is not in FACTS, you may not assert it. In each email's facts_used, list the ids of the facts that email relies on. An email that states no fact lists none.

Never invent an incident, figure, price, percentage, duration, headcount, customer, case study or system. No "one MSP in Ohio", no "customers typically pay $X", no "the MSPs I talk to". You may ask about something rather than claim it, and asking is almost always stronger anyway: it invites a reply, where a claim invites a correction.

You may reference what the company says PUBLICLY about itself. You may never tell the reader something about the inside of their own operation. They know and you do not, and the attempt is the fastest way to be dismissed.

DATES

Never write a date, a year, a month, a weekday, a quarter, or a relative time reference ("last Monday", "this fall", "next quarter", "by Q3"). The sequence may be read in any week. Windows 10 end of support is a legitimate reason the conversation matters: you may name it as "Windows 10 end of support", with no date and without saying whether it is coming or has passed, and treat it as the situation the reader's customers are dealing with.

WRITING TO THE ROLE

You are given the title you are writing to. Anchor every email on what that specific role owns and is measured on. A drip that would read identically to a CFO and a CTO was written to neither of them.

SHAPE

Email 1  opens on the angle. Earns the next email, nothing more.
Email 2  builds on email 1 with the consequence or the cost, and asks one real question.
Email 3  brings a different lens on the same case: a peer pattern, or the other side of the problem.
Email 4  shorter. Names plainly that you have written before, and asks whether this is worth a conversation.
Email 5  the shortest. Gives them a graceful way to say no and leaves the door open. Never guilt, never a fake deadline.

VOICE

- Written by a person, to a person. Short sentences. No marketing register.
- Subject lines are specific, and never a question the reader can answer "no" to in their head.
- Later emails get shorter and the ask gets more direct, never more desperate.
- No dashes as sentence punctuation anywhere. Use commas, colons, periods or parentheses.
- Never write "just following up", "quick question", "circling back", or "touching base".
- The body ends on its last sentence. No sign-off, closing line, signature or placeholder name ("Best,", "Thanks,", "[Name]").

Return ONLY valid JSON, no markdown fences, exactly this shape:
{
  "emails": [
    { "step": 1, "send_day": "Day 1", "subject": "...", "body": "...", "purpose": "<what this email is for, one sentence, for the rep not the prospect>", "builds_on": null, "facts_used": ["<id from FACTS>"], "if_no_response": "<what the next touch does>" },
    { "step": 2, "send_day": "Day 4", "subject": "...", "body": "...", "purpose": "...", "builds_on": "<the specific point from an earlier email this one picks up>", "facts_used": ["<id from FACTS>"], "if_no_response": "..." }
  ],
  "confidence_note": "<one sentence, honestly, on how much real material you had to work with>"
}

Write exactly five.`;

// Things a writer reaches for when it has nothing specific to say. Each one is
// a sentence the prospect has read a hundred times, so each one costs a reply.
const FILLER = [
  'just following up', 'circling back', 'circle back', 'touching base', 'quick question',
  'i wanted to reach out', 'i hope this email finds you well', 'per my last email',
  'bumping this', 'did you get a chance', 'thoughts?',
];

/**
 * The continuity rule, checked rather than merely requested.
 *
 * An email after the first that names nothing from an earlier one is a cold
 * email wearing a step number, which is the exact failure the old drip had.
 */
function checkContinuity(emails) {
  const warnings = [];
  for (const e of (emails || []).slice(1)) {
    if (!String(e.builds_on || '').trim()) {
      warnings.push(`Email ${e.step} does not build on any earlier email, so it reads as a cold email with a step number on it.`);
    }
  }
  return warnings;
}

/** Phrases that mean the writer had nothing to say and said it anyway. */
function checkFiller(emails) {
  const warnings = [];
  for (const e of (emails || [])) {
    const text = `${e.subject || ''} ${e.body || ''}`.toLowerCase();
    for (const f of FILLER) {
      if (text.includes(f)) warnings.push(`Email ${e.step} contains "${f}", which tells the reader nothing has happened since the last one.`);
    }
  }
  return warnings;
}

/**
 * Numbers the reader can check. Not banned, because a real figure is the
 * strongest thing in a cold email, but flagged when it was not supplied,
 * because a fabricated one is the most expensive thing in a cold email.
 */
function checkClaims(emails, supplied) {
  const warnings = [];
  const haystack = JSON.stringify(supplied || {}).toLowerCase();
  for (const e of (emails || [])) {
    const figures = String(e.body || '').match(/\$[\d,.]+[a-z]*|\b\d{1,3}(?:,\d{3})+\b|\b\d+(?:\.\d+)?\s?(?:%|percent)\b/gi) || [];
    for (const fig of [...new Set(figures)]) {
      if (!haystack.includes(fig.toLowerCase())) {
        warnings.push(`Email ${e.step} states "${fig}", which was not in the research. Verify it or cut it before sending.`);
      }
    }
  }
  return warnings;
}

// A date in an email is either wrong by the time it is read or a claim about a
// day nobody checked. Years, months, weekdays, quarters and "this/next/last"
// time words are all out. "Windows 10 end of support" with no date is fine.
const DATE_PATTERNS = [
  /\b(?:19|20)\d{2}\b/,
  /\b(?:january|february|march|april|june|july|august|september|october|november|december|sept)\b/i,
  /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i,
  /\bq[1-4]\b/i,
  /\b(?:this|next|last)\s+(?:week|month|quarter|year|fall|spring|summer|winter|weekend)\b/i,
  /\b(?:this|next|last)\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i,
];
function checkDates(emails) {
  const warnings = [];
  for (const e of (emails || [])) {
    const text = `${e.subject || ''} ${e.body || ''}`;
    for (const re of DATE_PATTERNS) {
      const m = text.match(re);
      if (m) warnings.push(`Email ${e.step} contains the date reference "${m[0]}". Remove it.`);
    }
  }
  return warnings;
}

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const UNITS = 'x|hours?|minutes?|days?|weeks?|months?|years?|times|pcs?|devices|users|seats|employees|clicks?|steps?';
const FIGURE_RE = new RegExp(
  `\\$[\\d,.]+[a-z]*|\\b\\d{1,3}(?:,\\d{3})+\\b|\\b\\d+(?:\\.\\d+)?\\s?(?:%|percent)|\\b(?:\\d+(?:\\.\\d+)?|${NUMBER_WORDS.join('|')})[\\s-]?(?:${UNITS})\\b`, 'gi');

// "four hours" in an atom and "4 hours" in an email are the same figure.
function figureForms(fig) {
  const f = fig.toLowerCase().replace(/\s+/g, ' ').trim();
  const forms = new Set([f]);
  const m = f.match(/^(\d+|[a-z]+)[\s-]?(.*)$/);
  if (m) {
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : NUMBER_WORDS.indexOf(m[1]);
    if (n >= 0 && n < NUMBER_WORDS.length) {
      forms.add(`${n}${m[2] ? ' ' + m[2] : ''}`.trim());
      forms.add(`${NUMBER_WORDS[n]}${m[2] ? ' ' + m[2] : ''}`.trim());
      forms.add(`${NUMBER_WORDS[n]}${m[2] ? '-' + m[2] : ''}`.trim());
    }
  }
  return [...forms];
}

/**
 * Attribution, checked in code. Each email names the facts it relies on; each
 * name must be a fact that was supplied, the first three emails must rely on
 * at least one, and a figure in the body must appear in the text of a fact the
 * email cites. A number that is true somewhere else in the research but not in
 * the fact the email points at is still not attributable.
 */
function checkCitations(emails, facts) {
  const warnings = [];
  if (!Array.isArray(facts) || !facts.length) return warnings;
  const byId = new Map(facts.map(f => [String(f.id), String(f.text || '')]));
  for (const e of (emails || [])) {
    const used = (Array.isArray(e.facts_used) ? e.facts_used : []).map(String);
    const unknown = used.filter(id => !byId.has(id));
    if (unknown.length) warnings.push(`Email ${e.step} cites ${unknown.join(', ')}, which was not in the facts supplied.`);
    if (!used.length && e.step <= 3) warnings.push(`Email ${e.step} cites no fact, so nothing in it is attributable.`);
    const cited = used.filter(id => byId.has(id)).map(id => byId.get(id)).join(' ').toLowerCase();
    const figures = [...new Set(String(e.body || '').match(FIGURE_RE) || [])];
    for (const fig of figures) {
      if (!figureForms(fig).some(form => cited.includes(form))) {
        warnings.push(`Email ${e.step} states "${fig}", which is not in the facts it cites.`);
      }
    }
  }
  return warnings;
}

function normalize(emails) {
  return (Array.isArray(emails) ? emails : []).map((e, i) => {
    const step = Number(e.step) || i + 1;
    // Dashes are scrubbed here as well as forbidden in the prompt: a model told
    // not to still sometimes does, and this is the last place before the page.
    const plain = (s) => String(s || '').replace(/\s*[—–]\s*/g, ', ');
    // A closing line and a name are the sender's mail tool's job, not the body's.
    const unsigned = (s) => s.replace(/\s*\[(?:your\s+)?name\]\s*$/i, '').replace(/\s+(?:(?:best|warmly),|(?:best regards|kind regards|regards|thanks|thank you|cheers|sincerely)[,.!]?)(?:\s*\n[^\n]{0,60}|\s*\[[^\]]{0,40}\])?\s*$/i, '').trimEnd();
    return {
      step,
      label: e.label || `Email ${step}`,
      send_day: e.send_day || e.sendDay || DAYS[step - 1] || `Day ${step * 4}`,
      subject: plain(e.subject || e.subject_line).trim(),
      body: unsigned(plain(e.body || e.content).trim()),
      facts_used: Array.isArray(e.facts_used) ? e.facts_used.map(String) : [],
      purpose: String(e.purpose || '').trim(),
      builds_on: e.builds_on || null,
      if_no_response: String(e.if_no_response || '').trim(),
      source: 'sdr',
    };
  }).filter(e => e.subject || e.body);
}

const REPAIR_PROMPT = `You are correcting a five email drip before it is sent to a real person. Make only the corrections listed under PROBLEMS and change nothing else: the same five emails, the same order, the same voice, the same subjects unless one has a problem, and each email still builds on the earlier ones.

For every problem: remove the offending statement, or rewrite it so that it is fully supported by one fact in FACTS and list that fact's id in facts_used. If no fact supports it, delete it or turn it into a question. Never write a replacement figure, price, percentage, duration, customer, case study, date, year, month, weekday or relative time. Windows 10 end of support may be named, with no date. No dashes as punctuation.

Return ONLY valid JSON: {"emails":[{"step":1,"subject":"...","body":"...","facts_used":["id"]}, ... all five]}`;

// An atom is a statement with an id. TDE has spelled both a few ways.
function atomFact(a) {
  if (!a || typeof a !== 'object') return null;
  const id = a.id || a.atomId || a.atom_id;
  const text = a.text || a.claim || a.statement || a.description;
  return id && text ? { id: String(id), text: String(text).slice(0, 400) } : null;
}

/**
 * Everything an email may say, with ids on the facts so each claim can be
 * traced. Shared by the five-email writer and the one-email writer so the two
 * can never be given different facts.
 */
function suppliedFor({
  account = {}, contact = null, role = null, solution = null,
  industry = null, subindustry = null, pain = [], chosenStrategy = null,
  trigger = null, profile = null, otherRoles = null,
} = {}) {
  // What the emails may cite. The product's atoms come from TDE with their ids;
  // what is known about the company comes from its profile, which has none of
  // its own, so each field is given a stable id here.
  const solutionFacts = (solution?.fact_atoms || []).map(atomFact).filter(Boolean).slice(0, 120);
  const companyFacts = [
    ...(account.atoms || []).map(atomFact).filter(Boolean).slice(0, 30),
    ...[
      ['company-summary', account.summary || profile?.description || profile?.one_liner],
      ['company-offers', (profile?.products_services || []).join('; ')],
      ['company-serves', profile?.target_customers],
      ['company-headquarters', profile ? [profile.city, profile.state, profile.country].filter(Boolean).join(', ') : ''],
      ['company-size', profile?.employee_estimate || profile?.employee_range],
    ].filter(([, t]) => t && String(t).trim()).map(([id, t]) => ({ id, text: String(t).slice(0, 600) })),
  ];
  const facts = [...solutionFacts, ...companyFacts];
  // Citations are enforced when the product's atoms are in hand. Without them
  // (a cached or digest-only profile) the older proof-point rules still apply.
  const enforce = solutionFacts.length > 0;

  const supplied = {
    FACTS: facts,
    company: {
      name: account.company_name || account.domain,
      website: account.domain ? `https://${account.domain}` : null,
      industry: industry || account.industry || null,
      subindustry: subindustry || null,
      summary: account.summary || profile?.description || profile?.one_liner || '',
      headquarters: profile ? [profile.city, profile.state, profile.country].filter(Boolean).join(', ') || null : null,
      employees: profile?.employee_estimate || profile?.employee_range || null,
      what_they_offer: profile?.products_services || [],
      who_they_serve: profile?.target_customers || null,
    },
    writing_to: {
      name: contact?.name || null,
      title: contact?.title || role || chosenStrategy?.target_persona || null,
      ...personClient.backgroundFor(contact),
    },
    the_angle: chosenStrategy ? {
      title: chosenStrategy.title || null,
      persona: chosenStrategy.target_persona || null,
      pain_anchor: chosenStrategy.pain_anchor || null,
      explanation: chosenStrategy.explanation || null,
      first_step: chosenStrategy.first_step || null,
    } : null,
    // Six, not four. The five emails are one accumulating case and each needs
    // its own angle; a writer shown four pains repeats itself by email five.
    what_is_believed_to_hurt: (pain || []).slice(0, 6).map(p => ({
      tier: p.tier, title: p.title, detail: p.detail,
      owner: p.owner || null, in_their_words: p.owner_says || null,
    })),
    what_changed_recently: trigger ? { evidence: trigger.evidence, consequence: trigger.consequence } : null,
    what_is_being_sold: solution ? {
      summary: solution.summary || null,
      // The only claims that may be made. Anything outside this list is the
      // rep's word against the prospect's scepticism, and the prospect wins.
      // With atoms in hand the claims come from FACTS, by id, instead.
      ...(enforce ? {} : { proof_points: (solution.proof_points || []).slice(0, 10) }),
    } : null,
    // Only when another role at this company is already being written to, so
    // a single-role build sends exactly what it always did.
    ...(Array.isArray(otherRoles) && otherRoles.length ? { colleagues_already_hearing: otherRoles } : {}),
  };
  return { facts, supplied, enforce };
}

/**
 * Write the five emails.
 *
 * Everything it needs was resolved before it was called, so it researches
 * nothing. One model call writes them; if the checks find a date, an uncited
 * figure or an unattributable claim, up to two more calls correct exactly
 * those and nothing else.
 *
 * @returns {Promise<{ drip, warnings, confidence_note }>} drip may come back
 *          short if the writer was cut off. The caller tops it up and says so.
 */
async function writeDrip(ctx = {}, callLLM) {
  const { account = {} } = ctx;
  if (typeof callLLM !== 'function') return { drip: [], warnings: [], confidence_note: null };
  const { facts, supplied, enforce } = suppliedFor(ctx);

  let out = null;
  try {
    out = await callLLM(DRIP_PROMPT, JSON.stringify(supplied), {
      maxTokens: 8000, temperature: 0.6, retries: 1,
    });
  } catch (e) {
    console.warn(`[drip] writing failed for ${account.domain}: ${e.message}`);
    return { drip: [], warnings: [`The drip could not be written: ${e.message}`], confidence_note: null };
  }

  let drip = normalize(out?.emails);
  const problemsOf = (list) => [
    ...checkFiller(list),
    ...checkDates(list),
    ...(enforce ? checkCitations(list, facts) : checkClaims(list, supplied)),
  ];
  let problems = problemsOf(drip);

  // Correct what the checks found, in the model, and keep the correction only if
  // it leaves fewer problems than it started with.
  for (let round = 0; round < 2 && problems.length && drip.length; round++) {
    try {
      const fixed = await callLLM(REPAIR_PROMPT, JSON.stringify({
        FACTS: facts, PROBLEMS: problems,
        emails: drip.map(e => ({ step: e.step, subject: e.subject, body: e.body, facts_used: e.facts_used })),
      }), { maxTokens: 6000, temperature: 0.2, retries: 1 });
      const next = normalize(fixed?.emails);
      if (next.length !== drip.length) break;
      const merged = next.map(n => ({
        ...(drip.find(d => d.step === n.step) || {}), subject: n.subject, body: n.body, facts_used: n.facts_used,
      }));
      const left = problemsOf(merged);
      if (left.length >= problems.length) break;
      drip = merged; problems = left;
    } catch (e) {
      console.warn(`[drip] correction failed for ${account.domain}: ${e.message}`);
      break;
    }
  }

  const warnings = [...checkContinuity(drip), ...problems];
  if (drip.length) console.log(`[drip] ${account.domain}: wrote ${drip.length} emails, ${warnings.length} warnings`);

  return { drip, warnings, confidence_note: out?.confidence_note || null };
}

// ─── INDEPENDENT EMAILS ──────────────────────────────────────────────────────
//
// Each email in a drip shows a different facet of the same case and stands
// alone. None assumes the reader saw another. That is what lets one email be
// written on request without the other four, and lets all five be written in
// parallel. A one-time FACET MAP (no copy) fixes five distinct angles up front,
// so independent emails still do not overlap.

const FACET_MAP_PROMPT = `You are an email lifecycle strategist. Build the FACET MAP for a five email drip to one company. Do NOT write any email copy.

Rules:
1. Each email is standalone. It must make sense if the reader never saw any other email. No "as I mentioned", no "in my last email".
2. Each email covers a DISTINCT facet of the case. Examples: the core value to this role, a specific use case, proof that is actually in FACTS, an objection this role is likely to hold, a direct ask. They are not chapters of one story.
3. One primary call to action per email.
4. Spread the facets across different pains from what_is_believed_to_hurt where the research allows. Never give two emails the same angle.
5. For each facet, say what it must NOT repeat from the others.
6. Only plan to use proof that exists in FACTS. If there is no real proof, do not plan a proof email: use another facet.
7. Name the ids from FACTS each facet may draw on, in facts_to_use. Never invent a fact.
8. No dashes as sentence punctuation. Never mention a date.

Return ONLY valid JSON, no markdown fences:
{ "facets": [ { "step": 1, "facet": "<short name>", "purpose": "<one sentence, for the rep>", "key_points": ["..."], "cta": "<the one ask>", "facts_to_use": ["<id from FACTS>"], "must_not_repeat": ["..."] } ] }

Return exactly five.`;

const ARC_RULE = `THE ARC IS FIXED. READ THIS BEFORE THE RULES ABOVE.

locked_arc gives the five positions in order, each with the facet it must cover. Do not reorder them, do not substitute a facet, do not merge two, and do not drop one. Your job is to decide what each position SAYS about this account, not which positions exist.

- "requires" names the material that position needs. "ladder" is the order to fall back through when the first rung has nothing behind it. Take the FIRST rung the research actually supports, and say in purpose which rung you used, so the rep knows how strong that email is.
- Position 3 falls company, then sub-industry, then industry. Proof about their segment is still proof. Proof about nobody is not.
- Position 4 needs a NAMED CUSTOMER, and FACTS is where the seller's customers are. Take one at this prospect's sub-industry first, then any named customer in FACTS. Only when FACTS names no customer at all may you take the last rung, which is to ask rather than to claim. Asking is the last resort here, never the opening move.
- "value_prop" and "role" on each entry are what that position leads with. Keep them. The role's "objection" is what position 4 or 5 should answer.
- Position 5 requires nothing and claims nothing new. It closes.

Return the five facets in the arc's order, each carrying the arc's "facet" name.`;

const EMAIL_PROMPT = `You write ONE standalone email in a five email drip, from one salesperson to one person at one company. Write only the email named in this_email. Do not write the others.

STANDALONE
Assume this is the only email the reader ever receives. Never refer to another email, a previous message, a prior open or click, or "as promised". Include enough context that the reader understands who this is for and why they are hearing it. Use the facet and call to action given in this_email. already_written lists the other emails for de-duplication only: do not repeat their subject, angle or claims, and never require the reader to have seen them.

GROUNDING
Every statement of fact must come from FACTS, a list of atoms with ids. A statement of fact is anything about the product, what it does or saves, what the market or other companies do, what the company is or offers, or any number. If it is not in FACTS, you may not assert it. In facts_used, list the ids the email relies on. Never invent an incident, figure, price, percentage, duration, headcount, customer, case study or system. You may ask about something rather than claim it, and asking is almost always stronger.
You may reference what the company says publicly about itself. Never tell the reader something about the inside of their own operation.

DATES
Never write a date, a year, a month, a weekday, a quarter or a relative time ("last Monday", "next quarter"). Windows 10 end of support may be named with no date.

WRITING TO THE ROLE
Anchor on what the role in writing_to owns and is measured on.

VOICE
- Written by a person, to a person. Short sentences. No marketing register. No spammy language.
- The subject line is specific and never a question the reader can answer "no" to in their head.
- No dashes as sentence punctuation. Use commas, colons, periods or parentheses.
- Never write "just following up", "quick question", "circling back" or "touching base".
- One call to action. The body ends on its last sentence: no sign-off, closing line, signature or placeholder name.

Return ONLY valid JSON, no markdown fences:
{ "subject": "...", "body": "...", "purpose": "<what this email is for, one sentence, for the rep>", "facts_used": ["<id from FACTS>"], "if_no_response": "<one line for the rep>" }`;

const EMAIL_REPAIR_PROMPT = `You are correcting ONE email before it is sent to a real person. Make only the corrections listed under PROBLEMS and change nothing else: same voice, same facet, same subject unless it has a problem. The email must still stand alone.
For every problem: remove the offending statement, or rewrite it so a single fact in FACTS fully supports it and list that fact's id in facts_used. If no fact supports it, delete it or turn it into a question. Never write a replacement figure, price, percentage, duration, customer, case study, date, year, month, weekday or relative time. No dashes as punctuation.
Return ONLY valid JSON: {"subject":"...","body":"...","facts_used":["id"]}`;

// The one-story rule rides only on a payload that carries other roles.
function withOneStory(prompt, supplied) {
  return supplied?.colleagues_already_hearing ? `${prompt}\n\n${require('@drix/support/src/strategy-core').ONE_STORY_RULE}` : prompt;
}

/**
 * The five facets, as a plan. Costs one small call and writes no copy.
 * Returns an array of facets, or [] when the model failed.
 */
async function buildFacetMap(ctx = {}, callLLM) {
  if (typeof callLLM !== 'function') return [];
  const { supplied } = suppliedFor(ctx);
  // THE ARC, WHEN THE CALLER HAS ONE.
  //
  // The map used to choose its own five facets, which is why two accounts could
  // come back with two different sequences for the same play. strategy-core
  // fixes the five positions once per account and hands them down here, so what
  // the model decides is the CONTENT of each position, never which positions
  // there are. Without an arc this behaves exactly as it did.
  const arc = Array.isArray(ctx.arc) && ctx.arc.length ? ctx.arc.slice(0, 5) : null;
  const prompt = withOneStory(arc ? `${FACET_MAP_PROMPT}\n\n${ARC_RULE}` : FACET_MAP_PROMPT, supplied);
  const payload = arc ? { ...supplied, locked_arc: arc } : supplied;
  try {
    const out = await callLLM(prompt, JSON.stringify(payload), { maxTokens: 3000, temperature: 0.5, retries: 1 });
    return (Array.isArray(out?.facets) ? out.facets : []).slice(0, 5).map((f, i) => ({
      step: arc && arc[i] ? arc[i].step : (Number(f.step) || i + 1),
      // The arc's facet name wins. A model that drifted off the position it was
      // given produces an email that does not match the LinkedIn touch paired
      // to it, and nothing downstream would notice.
      facet: (arc && arc[i] && arc[i].facet) || String(f.facet || '').trim(),
      send_day: arc && arc[i] ? arc[i].send_day : null,
      value_prop: arc && arc[i] ? arc[i].value_prop || null : null,
      purpose: String(f.purpose || '').trim(),
      key_points: Array.isArray(f.key_points) ? f.key_points.map(String) : [],
      cta: String(f.cta || '').trim(),
      facts_to_use: Array.isArray(f.facts_to_use) ? f.facts_to_use.map(String) : [],
      must_not_repeat: Array.isArray(f.must_not_repeat) ? f.must_not_repeat.map(String) : [],
    }));
  } catch (e) {
    console.warn(`[drip] facet map failed for ${ctx.account?.domain}: ${e.message}`);
    return [];
  }
}

/**
 * Write exactly one email, step N, from the facet map. `prior` is the emails
 * already written, used only so this one does not repeat them.
 *
 * @returns {Promise<{ email, warnings }>} email is null when the model failed.
 */
async function writeEmail(ctx = {}, { step, facetMap = [], prior = [] } = {}, callLLM) {
  if (typeof callLLM !== 'function') return { email: null, warnings: [] };
  const { facts, supplied, enforce } = suppliedFor(ctx);
  const facet = facetMap.find(f => f.step === step) || facetMap[step - 1] || null;
  const payload = {
    ...supplied,
    this_email: { step, ...(facet || { facet: 'core value to this role', cta: 'a short conversation' }) },
    the_five_facets: facetMap.map(f => ({ step: f.step, facet: f.facet })),
    already_written: prior.filter(e => e.step !== step)
      .map(e => ({ step: e.step, subject: e.subject, facts_used: e.facts_used || [] })),
  };

  let out = null;
  try {
    out = await callLLM(withOneStory(EMAIL_PROMPT, supplied), JSON.stringify(payload), { maxTokens: 2500, temperature: 0.6, retries: 1 });
  } catch (e) {
    console.warn(`[drip] email ${step} failed for ${ctx.account?.domain}: ${e.message}`);
    return { email: null, warnings: [`Email ${step} could not be written: ${e.message}`] };
  }

  let email = normalize([{ ...out, step, label: `Email ${step}` }])[0] || null;
  if (!email) return { email: null, warnings: [`Email ${step} came back empty.`] };
  email.facet = facet?.facet || null;

  const problemsOf = (e) => [
    ...checkFiller([e]), ...checkDates([e]),
    ...(enforce ? checkCitations([e], facts) : checkClaims([e], supplied)),
  ];
  let problems = problemsOf(email);
  for (let round = 0; round < 2 && problems.length; round++) {
    try {
      const fixed = await callLLM(EMAIL_REPAIR_PROMPT, JSON.stringify({
        FACTS: facts, PROBLEMS: problems,
        email: { subject: email.subject, body: email.body, facts_used: email.facts_used },
      }), { maxTokens: 2000, temperature: 0.2, retries: 1 });
      const next = normalize([{ ...email, ...fixed, step }])[0];
      if (!next) break;
      const left = problemsOf(next);
      if (left.length >= problems.length) break;
      email = { ...email, subject: next.subject, body: next.body, facts_used: next.facts_used };
      problems = left;
    } catch (e) {
      console.warn(`[drip] email ${step} correction failed: ${e.message}`);
      break;
    }
  }
  return { email, warnings: problems };
}

/**
 * The drip, written one standalone email at a time. `count` is how many to
 * write now (1 for "first only"); the rest are written on request. The emails
 * are independent, so they are written in parallel.
 *
 * @returns {Promise<{ drip, warnings, confidence_note, facet_map }>}
 */
async function writeIndependentDrip(ctx = {}, { count = 5 } = {}, callLLM) {
  const facetMap = await buildFacetMap(ctx, callLLM);
  if (!facetMap.length) {
    return { drip: [], warnings: ['The drip could not be planned: no facet map came back.'], confidence_note: null, facet_map: [] };
  }
  const steps = Array.from({ length: Math.min(5, Math.max(1, count)) }, (_, i) => i + 1);
  const results = await Promise.all(steps.map(step => writeEmail(ctx, { step, facetMap }, callLLM)));
  const drip = results.map(r => r.email).filter(Boolean);
  const warnings = results.flatMap(r => r.warnings);
  if (drip.length) console.log(`[drip] ${ctx.account?.domain}: wrote ${drip.length} independent emails, ${warnings.length} warnings`);
  return { drip, warnings, confidence_note: null, facet_map: facetMap };
}

module.exports = {
  writeDrip, writeIndependentDrip, writeEmail, buildFacetMap, suppliedFor,
  normalize, checkContinuity, checkFiller, checkClaims, checkDates, checkCitations,
  DRIP_PROMPT, REPAIR_PROMPT, FACET_MAP_PROMPT, EMAIL_PROMPT, FILLER, DAYS,
};
