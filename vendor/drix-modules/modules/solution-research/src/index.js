'use strict';
const contract = require('../contract.json');
const tde = require('@drix/company-research/src/tde-client');
/** run({ solution_url }, { callLLM }) -> tde.getSolution(solution_url, callLLM), exactly as Engage's solution agent. */
const run = async ({ solution_url }, deps = {}) => {
  if (typeof deps.callLLM !== 'function') throw new Error('callLLM must be injected');
  return tde.getSolution(solution_url, deps.callLLM);
};
module.exports = { contract, run, tde };
