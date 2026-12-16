const test = require('node:test'); const assert = require('node:assert/strict');
const m = require('..');
test('module surface; scans hit the network and are not exercised offline', () => { assert.equal(typeof m.scanIndividual, 'function'); });
