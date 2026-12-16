'use strict';
const contract = require('../contract.json');
const ci = require('./company-intel');
const run = ({ domain, companyName, opts = {} }) => ci.enrichCompany(domain, companyName, { ...opts });
module.exports = { contract, run, ...ci };
