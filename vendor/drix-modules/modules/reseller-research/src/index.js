'use strict';
const contract = require('../contract.json');
const rr = require('./reseller-research');
const run = (input) => rr.researchReseller(input);
module.exports = { contract, run, resolveVendor: rr.resolveVendor, researchReseller: rr.researchReseller };
