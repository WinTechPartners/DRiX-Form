'use strict';
const contract = require('../contract.json');
const { smsAgent, withCompliance, playbook } = require('./sms');

/** run({ entity, context:{strategy}, inputs? }, { retrieve, callLLM, store? }) -> card + reseller_note */
const run = async (input, deps) => withCompliance(await smsAgent.execute({ ...input, ...deps }));

module.exports = { contract, run, agent: smsAgent, playbook };
