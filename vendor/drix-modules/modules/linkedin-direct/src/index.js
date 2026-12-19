'use strict';
const contract = require('../contract.json');
const solo = require('./linkedin-solo');
const run = async ({ input }, deps) => {
  const callLLM = deps && deps.callLLM;
  if (typeof callLLM !== 'function') throw new Error('callLLM must be injected');
  return solo.buildLinkedInDrip(input, callLLM);
};
module.exports = { contract, run, solo };
