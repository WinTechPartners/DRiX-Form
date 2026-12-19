'use strict';
const contract = require('../contract.json');
const discoveryIntel = require('./discovery-intel');
/** run({customer, solutionIntel, painGroups, chosenStrategy, customerName, customerWebsite, industryName}) -> Engage's discovery intel, exactly. */
const run = async (input) => discoveryIntel.generateDiscoveryIntel(input || {});
module.exports = { contract, run, discoveryIntel };
