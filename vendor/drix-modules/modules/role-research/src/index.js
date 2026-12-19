'use strict';
const contract = require('../contract.json');
const glue = require('./glue');
const roleProfile = require('./role-profile');
const agentCache = require('./agent-cache');
/** run({ results: { identity, strategy? }, input: { contact?, employee_count? } }, { callLLM }) -> [role profile] | null, as Engage's role agent. */
const run = async ({ results, input }, deps) => {
  if (!deps || typeof deps.callLLM !== 'function') throw new Error('callLLM must be injected');
  glue.llm.callLLM = deps.callLLM;
  return glue.run({ results: results || {}, input: input || {} });
};
module.exports = { contract, run, roleProfile, agentCache };
