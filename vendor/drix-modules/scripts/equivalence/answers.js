'use strict';
// Deterministic model answers, keyed on the opening words of each Engage prompt.
const pain = (level, n, who) => Array.from({ length: n }, (_, i) => ({
  id: `${level}-${i + 1}`, level, title: `Fixture ${level} pain ${i + 1}`, description: `[fixture] ${level} pain ${i + 1}.`, evidence: `[fixture] evidence ${i + 1}`,
  persona_primary: { title: who || 'CTO/IT', inner_voice: '[fixture]', urgency: 'high', economic_lever: 'Risk-Reduction', inertia_force: 'Change Fatigue' },
  persona_secondary: { title: 'CFO/Finance', inner_voice: '[fixture]', urgency: 'medium', economic_lever: 'Cost-Out', inertia_force: 'Sunk Cost' },
}));
const strategies = () => ({
  strategies: Array.from({ length: 5 }, (_, i) => ({ id: `s${i + 1}`, title: `Fixture strategy ${i + 1}`, target_persona: 'CTO/IT', secondary_persona: 'CFO/Finance', pain_anchor: `Fixture company pain ${i + 1}`, strategy_force: 'balanced', confidence: 70, explanation: '[fixture] why', customer_pain: '[fixture]' })),
  top_pick_id: 's1', top_pick_reasoning: '[fixture]',
});
const q = (stage) => ({ stage, question: `[fixture] ${stage} question`, purpose: '[fixture]', positive_responses: [{ response: '[fixture]', next_step: '[fixture]' }, { response: '[fixture]', next_step: '[fixture]' }], neutral_negative_responses: [{ response: '[fixture]', pivot: '[fixture]' }, { response: '[fixture]', pivot: '[fixture]' }] });
const table = [
  [/^You are extracting what a sales rep may TRUTHFULLY say/, () => ({ name: 'Guardz', summary: '[fixture] A security platform.', proof_points: ['[fixture] proof one', '[fixture] proof two'], competitors: ['[fixture] Competitor'], battlecards: [{ competitor: '[fixture] Competitor', claim: '[fixture] claim' }] })],
  [/^You are an elite B2B sales strategist and coach/, () => ({ score: 70, whoIsThis: '[fixture]', primaryLead: '[fixture]', painIndicators: [1, 2, 3, 4].map((i) => ({ label: `[fixture] ${i}`, explanation: '[fixture]' })), questions: [q('opening'), q('deepening'), q('advancement')], emailCampaign: [1, 2, 3, 4, 5].map((step) => ({ step, label: '[fixture]', sendDay: `Day ${step}`, subject: '[fixture]', body: '[fixture]' })) })],
  [/^Pain-surfacing phase of TDE/, () => ({ company_pain: pain('company', 6), subindustry_pain: pain('subindustry', 4), industry_pain: pain('industry', 2), confidence_note: '[fixture]' })],
  [/strateg/i, () => strategies(), 'strategies'],
];
module.exports.respond = (system, user, unmatched) => {
  const head = system.slice(0, 160);
  for (const [re, f, tag] of table) if (re.test(tag ? head : system.slice(0, 80))) return f();
  unmatched.push(head.replace(/\s+/g, ' '));
  return {};
};
