'use strict';
const { groundedAgent } = require('@drix/contract');
const contract = require('../contract.json');

const agent = groundedAgent({
  id: contract.name, level: contract.level, ttlDays: contract.ttl_days, minFindings: contract.min_findings,
  prompt: `You research a industry for a B2B seller. From ATOMS, extract 4 to 8 findings that are specific, current and useful in a sales conversation: regulation and deadlines, cost and staffing pressure, technology shifts, buyer behaviour, named incumbent practices. Skip anything generic enough to fit any industry.\nReturn { \"items\": [ { \"claim\": \"<one plain sentence>\", \"atoms\": [\"<atom id>\", ...] } ] }`,
  query: (ctx) => `Forces, regulation, deadlines and buyer pressures in the ${ctx.entity} industry.`,
});

/** run({ entity, inputs? }, { retrieve, callLLM, store? }) -> card */
const run = (input, deps) => agent.execute({ ...input, ...deps });

module.exports = { contract, run, agent };
