'use strict';
const contract = require('../contract.json');
const si = require('./strategy-intel');
/** run({ input, strategy_mix?, flowMode?, portfolio? }, { callLLM }) */
const run = async ({ input, strategy_mix, flowMode, portfolio }, deps) => {
  si.bind(deps && deps.callLLM);
  const base = typeof input === 'string' ? JSON.parse(input) : input;
  return si.generateStrategies(strategy_mix ? { ...base, strategy_mix } : base, { flowMode, portfolio: Boolean(portfolio) });
};
module.exports = { contract, run, ...si };
