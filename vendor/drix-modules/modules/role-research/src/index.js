'use strict';
const { groundedAgent } = require('@drix/contract');
const contract = require('../contract.json');

const agent = groundedAgent({
  id: contract.name, level: contract.level, ttlDays: contract.ttl_days, minFindings: contract.min_findings,
  prompt: `You brief a B2B rep on a ROLE in a kind of company (never a named person). From ATOMS extract 6 to 12 findings across: who they report to and must keep happy, what they own, how they are measured, what worries them, what gets them promoted, where they go next, how they buy (budget, who else agrees), what earns their time, what turns them off, and words they use about their work. Start each claim with its aspect in brackets, e.g. \"[measured_on] ...\". Specific to this industry and size; skip anything that fits any role anywhere.\nReturn {{ \"items\": [ {{ \"claim\": \"[aspect] <one plain sentence>\", \"atoms\": [\"<atom id>\", ...] }} ] }}`,
  query: (ctx) => `What the ${String(ctx.entity).split('|')[0]} role is responsible for, measured on and worried about in ${String(ctx.entity).split('|')[1] || 'this industry'}.`,
});

/** run({ entity, inputs? }, { retrieve, callLLM, store? }) -> card */
const run = (input, deps) => agent.execute({ ...input, ...deps });

module.exports = { contract, run, agent };
