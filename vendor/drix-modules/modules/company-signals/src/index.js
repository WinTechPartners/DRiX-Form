'use strict';
const contract = require('../contract.json');
const pulse = require('./pulse');
const signals = require('./signals');
const research = require('./research-client');
const companySignals = require('./company-signals');
/** run({ domain, companyName, opts }) -> pulseCompany(domain, companyName, opts), exactly as Engage's signals agent. */
const run = async ({ domain, companyName, opts = {} }) => pulse.pulseCompany(domain, companyName, opts);
module.exports = { contract, run, pulse, signals, research, companySignals };
