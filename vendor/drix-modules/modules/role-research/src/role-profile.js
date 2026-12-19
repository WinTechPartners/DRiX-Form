// role-profile.js: who the rep is speaking with, inferred from the role.
//
// We rarely know the person. We nearly always know the title the lead was
// written to (the contact's title, or the persona the chosen strategy aims at),
// and a title read in context says a great deal: a CISO at a mid-sized bank and
// a CISO at a SaaS startup have different bosses, different regulators,
// different fears and different next jobs. This writes that read down so a rep
// walks into the call knowing what the role's life looks like.
//
// It is a profile of the ROLE in this kind of company, never a claim about a
// person. The page says so, and the prompt forbids names and invented facts.
//
// Keyed by the role and the company's shape, not by the account: every
// mid-sized regional bank shares one "CISO" profile, so the cost is one call
// per kind of buyer, not one per lead. It is also deliberately blind to what
// the rep sells, so two vendors calling the same kind of buyer share it too.

'use strict';

const agentCache = require('./agent-cache');
const { scrub } = require('@drix/support/src/sanitize');

const REVISION = 1;

const PROMPT = `You brief a B2B sales rep on the kind of person they are about to speak with. You are given a job title and the shape of the company (industry, sub-industry, size, country). The person's name is unknown.

Describe what someone in THIS role at THIS kind of company is typically like, so the rep understands their world before the call. Be specific to the industry and the company size: a CFO at a 300 person regional bank answers to a board and bank examiners; a CFO at a 300 person software company answers to investors and lives on ARR. Generic answers that would fit any company are useless.

HARD RULES:
- This is a profile of the role in this kind of company, inferred from patterns. Never invent a name, a specific person's history, an incident at this company, or a statistic.
- Plain, concrete language a rep could repeat. No jargon for its own sake.
- No em dashes or en dashes anywhere.
- Each list item is one short sentence or phrase.

Return ONLY this JSON:
{
  "headline": "<one sentence: who this person is, e.g. 'The CISO of a mid-sized regional bank, usually a team of one to five reporting to the CIO or CRO'>",
  "background": "<two sentences: the experience and path that typically leads to this role in this industry>",
  "reports_to": "<who they usually answer to, and who they must keep happy>",
  "responsible_for": ["<what they own day to day>", "... 3 to 5"],
  "measured_on": ["<how their boss or board judges them>", "... 2 to 4"],
  "keeps_them_up": ["<what they worry about, specific to this industry and size>", "... 3 to 5"],
  "gets_them_promoted": ["<the wins that make them look good and advance them>", "... 2 to 4"],
  "career_next": "<one sentence: where this person is typically trying to go next>",
  "how_they_buy": "<one or two sentences: budget they control, who else must agree, how long it takes>",
  "earns_their_time": ["<what makes them take a call or keep listening>", "... 2 to 4"],
  "turns_them_off": ["<what makes them end the call or ignore the email>", "... 2 to 4"],
  "their_words": ["<a phrase or term they actually use about their own work>", "... 3 to 5"]
}`;

const LISTS = ['responsible_for', 'measured_on', 'keeps_them_up', 'gets_them_promoted',
  'earns_their_time', 'turns_them_off', 'their_words'];
const TEXTS = ['headline', 'background', 'reports_to', 'career_next', 'how_they_buy'];

/** Rough size bands. Exact headcount would split the cache for no gain. */
function sizeBand(profile = {}) {
  const n = Number(profile.employee_estimate) || null;
  if (n) {
    if (n < 50) return 'under 50 employees';
    if (n < 250) return '50 to 250 employees';
    if (n < 1000) return '250 to 1,000 employees';
    if (n < 5000) return '1,000 to 5,000 employees';
    return 'over 5,000 employees';
  }
  return profile.employee_range ? `${profile.employee_range} employees` : null;
}

function roleKey(title) {
  return String(title || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function shape(profile = {}) {
  return {
    industry: profile.industry || null,
    subindustry: profile.subindustry || null,
    size: sizeBand(profile),
    country: profile.country || null,
  };
}

/** Keep only the fields the page renders, as clean strings, dashes scrubbed. */
function normalize(raw, title) {
  if (!raw || typeof raw !== 'object') return null;
  const out = { title: String(title).trim() };
  for (const k of TEXTS) {
    const v = typeof raw[k] === 'string' ? raw[k].trim() : '';
    out[k] = v || null;
  }
  for (const k of LISTS) {
    out[k] = (Array.isArray(raw[k]) ? raw[k] : [])
      .map(x => (typeof x === 'string' ? x.trim() : ''))
      .filter(Boolean)
      .slice(0, 5);
  }
  const filled = TEXTS.filter(k => out[k]).length + LISTS.filter(k => out[k].length).length;
  // A headline and nothing else is not a profile worth a section.
  if (!out.headline || filled < 4) return null;
  return scrub(out);
}

/**
 * Profile the role for this kind of company.
 *
 * @param title    the contact's title, or the strategy's target persona
 * @param profile  the company profile (industry, subindustry, size, country)
 * @param callLLM  llm.callLLM
 * @returns the profile with `title` and `context`, or null when there is no
 *          title or the model returned nothing usable. Never throws: a missing
 *          profile is a thinner card, not a failed build.
 */
async function profileRole({ title, profile = {} } = {}, callLLM) {
  const key = roleKey(title);
  if (!key || typeof callLLM !== 'function') return null;
  const context = shape(profile || {});
  const inputs = { revision: REVISION, title: key, ...context };
  const cacheId = `role.drix/${encodeURIComponent(key)}`;

  const hit = await agentCache.get('role_profile', cacheId, inputs);
  if (hit?.payload) return hit.payload;

  const facts = [
    `Job title: ${String(title).trim()}`,
    `Industry: ${context.industry || 'unknown'}`,
    `Sub-industry: ${context.subindustry || 'unknown'}`,
    `Company size: ${context.size || 'unknown'}`,
    `Country: ${context.country || 'unknown'}`,
  ].join('\n');

  try {
    const raw = await callLLM(PROMPT, facts, { maxTokens: 2500, temperature: 0.4 });
    const result = normalize(raw, title);
    if (!result) return null;
    result.context = context;
    await agentCache.put('role_profile', cacheId, inputs, result);
    return result;
  } catch (e) {
    console.warn(`[role-profile] ${key} failed: ${e.message}`);
    return null;
  }
}

/**
 * The title the page is written to: the named contact's title, then the first
 * role the build was handed, then the persona the chosen strategy aims at.
 */
function targetTitle({ contact = null, roleArcs = null, strategy = null } = {}) {
  return (contact?.title && String(contact.title).trim())
    || Object.keys(roleArcs || {})[0]
    || (strategy?.target_persona && strategy.target_persona !== 'General' ? strategy.target_persona : null)
    || null;
}

/** Look a stored profile up by title, case and spacing ignored. */
function pick(profiles, title) {
  const key = roleKey(title);
  if (!key || !profiles) return null;
  return profiles[key] || null;
}

module.exports = { profileRole, targetTitle, pick, roleKey, normalize, sizeBand, PROMPT };
