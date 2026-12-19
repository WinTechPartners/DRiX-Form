'use strict';
const contract = require('../contract.json');
const drip = require('./drip');
const linkedin = require('./linkedin');
const ACTIONS = {
  writeDrip: ({ ctx }, llm) => drip.writeDrip(ctx, llm),
  writeIndependentDrip: ({ ctx, opts }, llm) => drip.writeIndependentDrip(ctx, opts, llm),
  writeEmail: ({ ctx, opts }, llm) => drip.writeEmail(ctx, opts, llm),
  buildFacetMap: ({ ctx }, llm) => drip.buildFacetMap(ctx, llm),
  linkedinTouches: ({ input }, llm) => linkedin.buildLinkedInDrip(input, llm),
};
const run = async ({ action, ...args }, deps) => {
  const f = ACTIONS[action];
  if (!f) throw new Error('action must be one of ' + Object.keys(ACTIONS).join(', '));
  const callLLM = deps && deps.callLLM;
  if (typeof callLLM !== 'function') throw new Error('callLLM must be injected');
  return f(args, callLLM);
};
module.exports = { contract, run, drip, linkedin };
