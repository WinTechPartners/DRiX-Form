const test = require('node:test'); const assert = require('node:assert/strict');
const m = require('..');
test('domain normalisation and the module surface (network lookups are not exercised offline)', () => {
  assert.equal(m.extractDomain('https://www.Acme.com/x'), 'acme.com'); assert.equal(typeof m.getEmailSecurityPosture, 'function');
});
