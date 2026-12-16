'use strict';
const test = require('node:test');
const assert = require('node:assert');
const m = require('../src');

// Lines are written the way a rep or the model would say them, not copied from the regexes.
test('presumption: asserting their team size is caught', async () => {
  const r = await m.run({ action: 'checkPresumptions', fields: { counter_points: ['Banks your size usually run this with a small team.'] } });
  assert.ok(r.length >= 1);
  assert.equal(r[0].field, 'counter_points');
});
test('presumption: a confirmable pattern passes', async () => {
  const r = await m.run({ action: 'checkPresumptions', fields: { counter_points: ['Most companies in your position start by asking who owns this today.'] } });
  assert.equal(r.length, 0);
});
test('presumption: your small team is caught', async () => {
  const r = await m.run({ action: 'checkPresumptions', fields: { x: 'With your small team this is hard to staff.' } });
  assert.ok(r.length >= 1);
});
test('unknown action throws', async () => {
  await assert.rejects(() => m.run({ action: 'nope' }), /action must be one of/);
});
test('checkSpokenLines returns violations array shape for a clean card', async () => {
  const r = await m.run({ action: 'checkSpokenLines', card: { opener: 'How have you been?', voicemail: 'Quick note about how teams like yours handle backup.' }, title: 'CFO' });
  assert.ok(r && (Array.isArray(r) || Array.isArray(r.violations)));
});
test('exports the guard sets other modules rely on', () => {
  for (const k of ['PRESUMPTIONS', 'SCAN_CONSTRUCTIONS', 'checkPresumptions', 'translate']) assert.ok(m[k], k);
});
