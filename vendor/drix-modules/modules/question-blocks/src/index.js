'use strict';
const contract = require('../contract.json');
const di = require('./discovery-intel');
const run = async (input, deps) => { di.bind(deps && deps.callLLM); return di.generateDiscoveryIntel(input); };
module.exports = { contract, run, ...di };
