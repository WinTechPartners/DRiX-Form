'use strict';
const contract = require('../contract.json');
const { ask, SCOPES } = require('./sma');
/** run({ question, scope, entity }, { retrieve, callLLM }) */
const run = (input, deps) => ask(input, deps);
module.exports = { contract, run, SCOPES };
