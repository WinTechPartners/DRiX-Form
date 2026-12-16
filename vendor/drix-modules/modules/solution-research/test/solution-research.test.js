const test = require('node:test'); const assert = require('node:assert/strict');
const m = require('..');
test('module surface; TDE reads are not exercised offline', () => { assert.equal(typeof m.researchSolution, 'function'); assert.equal(typeof m.run, 'function'); });
