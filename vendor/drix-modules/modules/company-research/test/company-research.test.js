const test = require('node:test'); const assert = require('node:assert/strict');
const m = require('..');
test('module surface; network layers are not exercised offline', () => { assert.equal(typeof m.enrichCompany, 'function'); assert.equal(m.extractDomain('https://www.Acme.com/x'), 'acme.com'); });

test('the free signal functions exist once: company-research re-exports company-signals', () => {
  const s = require('@drix/company-signals');
  for (const f of ['getEmailSecurityPosture', 'getTechStackSignals', 'getOrgSignals', 'extractDomain']) assert.equal(m[f], s[f], f);
});
