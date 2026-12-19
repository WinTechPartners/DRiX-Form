'use strict';
const contract = require('../contract.json');
const cadence = require('./cadence');
const run = async (input, deps) => {
  const callLLM = deps && deps.callLLM;
  if (typeof callLLM !== 'function') throw new Error('callLLM must be injected');
  return cadence.buildCadence(input, callLLM);
};
module.exports = { contract, run, ...cadence };
