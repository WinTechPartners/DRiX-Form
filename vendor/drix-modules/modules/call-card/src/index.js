'use strict';
const contract = require('../contract.json');
const plays = require('./plays');
/** run({ ...buildCard args }, { callLLM }) -> Engage's pre-call card (opener, voicemail, objections with counters, ...). */
const run = async (input, deps) => {
  const callLLM = deps && deps.callLLM;
  if (typeof callLLM !== 'function') throw new Error('callLLM must be injected');
  return plays.buildCard(input, callLLM);
};
module.exports = { contract, run, plays };
