'use strict';
const contract = require('../contract.json');
const ci = require('./competitive-intel');
const run = (input, deps) => ci.discoverCompetitors({ ...input, callLLM: deps.callLLM, fetchAndStrip: deps.fetchAndStrip });
module.exports = { contract, run, ...ci };
