'use strict';
const test = require('node:test'); const assert = require('node:assert/strict');
const m = require('..');
test('pain-points: loads, carries its contract, exposes run()', () => {
  assert.equal(m.contract.name, 'pain-points');
  assert.equal(typeof m.run, 'function');
});
// Whether the lifted files still equal Engage is checked by scripts/verify-engage.js and test/engage.test.js (needs ENGAGE_DIR).
