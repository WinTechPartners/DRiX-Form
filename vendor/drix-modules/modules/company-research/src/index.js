'use strict';
const contract = require('../contract.json');
const tde = require('./tde-client');
const firmographics = require('./firmographics');
const profile = require('./company-profile');
/** run({ action, args: [...] }, { callLLM? }) calls the Engage function of that name with those arguments. */
const run = async ({ action, args = [] }, deps = {}) => {
  const f = tde[action] || firmographics[action];
  if (typeof f !== 'function' || action === 'tdeRequest') throw new Error('unknown action ' + action);
  const a = [...args]; if (action === 'getSolution' && deps.callLLM) a[1] = deps.callLLM;
  return f(...a);
};
module.exports = { contract, run, tde, firmographics, profile };
