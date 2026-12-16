'use strict';
// Pain points at ONE level (company 6, sub-industry 4, industry 2, role 4), drawn
// only from the cited findings on other cards. A single implementation for all
// four levels. Persona shape follows the pain generator: urgency, economic_lever
// and inertia_force live under each persona.
//
// "Weighted toward the level" means the atoms for that level come first and
// carry the evidence; the other levels' findings are context, citable too.
const { groundedAgent, sourcesFor } = require('@drix/contract');
const contract = require('../contract.json');

const COUNTS = contract.counts;
const PERSONAS = 'Executive/C-Suite | CFO/Finance | CISO/Security | CTO/IT | VP Sales | VP Marketing | Operations | Practitioner | End User | General';
const FRAME = {
  company: 'specific to THIS company: only what its own atoms show; never generalise from the segment',
  subindustry: 'patterns typical of this sub-industry; no invented incidents',
  industry: 'broader forces affecting the whole industry; no invented incidents',
  role: 'owned personally by the role in context.entity_role and framed in what that role is measured on, not in what the seller sells',
};
const prompt = (level) => `You write exactly ${COUNTS[level]} ${level}-level pain points, using only ATOMS (cited findings about the company, its segment and industry, and the role). Each is ${FRAME[level]}.
Persona titles: ${PERSONAS}. urgency: high|medium|low. economic_lever: ROI|Cost-Out|Speed|Quality|Growth|Risk-Reduction. inertia_force: Sunk Cost|Change Fatigue|Risk Aversion|Political Cost|Procedural Gravity|No Forcing Function|Market Dynamics.
Each item: { "id": "<kebab>", "title": "<3-6 words>", "description": "<1 sentence>", "evidence": "<1 sentence>", "atoms": [ids],
 "persona_primary": { "title","rationale","perspective","urgency","economic_lever","inertia_force" },
 "persona_secondary": { same fields, different role } }
Return { "items": [ ... ] }`;

const agents = Object.fromEntries(Object.keys(COUNTS).map((level) => [level, groundedAgent({
  id: `${contract.name}:${level}`, level, ttlDays: contract.ttl_days || 30, minFindings: Math.ceil(COUNTS[level] / 2),
  prompt: prompt(level), query: 'pain',
  toFinding: (it, idx) => {
    if (!it.title || !it.persona_primary || !it.persona_secondary) return null;
    const { atoms, ...pain } = it;
    return { claim: `${it.title}: ${it.description || ''}`.trim(), sources: sourcesFor(atoms, idx), data: { ...pain, level } };
  },
})]));

/** Flatten cards into atoms that keep each finding's own source. The requested level's findings come first. */
function cardsRetriever(cards, level) {
  const order = [level, ...['company', 'subindustry', 'industry', 'role'].filter((l) => l !== level)];
  const atoms = [];
  for (const l of order) (cards?.[l]?.findings || []).forEach((f, i) => atoms.push({ id: `${l}#${i}`, text: f.claim, source: f.sources[0].url }));
  return async () => atoms;
}

/** run({ level, entity, cards }, { callLLM, store? }) */
async function run({ level, cards, ...input }, deps) {
  if (!agents[level]) throw new Error(`level must be one of ${Object.keys(COUNTS).join(', ')}`);
  const card = await agents[level].execute({ ...input, ...deps, retrieve: deps.retrieve || cardsRetriever(cards, level) });
  const over = card.findings.length > COUNTS[level] ? card.findings.slice(0, COUNTS[level]) : card.findings;
  return { ...card, findings: over, expected: COUNTS[level], status: card.status === 'ok' && over.length < COUNTS[level] ? 'thin' : card.status };
}

module.exports = { contract, run, agents, cardsRetriever, COUNTS };
