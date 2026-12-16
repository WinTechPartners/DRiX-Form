'use strict';
const contract = require('../contract.json');
const cs = require('./company-signals');
/** run({ domain, companyName? }) -> { email_security, tech_stack, org } (all free lookups). */
const run = async ({ domain, companyName }) => {
  const d = cs.extractDomain(domain);
  const [email_security, tech_stack, org] = await Promise.all([cs.getEmailSecurityPosture(d), cs.getTechStackSignals(d), cs.getOrgSignals(companyName || d, d)]);
  return { domain: d, email_security, tech_stack, org };
};
module.exports = { contract, run, ...cs };
