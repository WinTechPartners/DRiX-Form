const test = require('node:test'); const assert = require('node:assert/strict');
const m = require('..');
const card = { findings: [{ claim: 'a', sources: [{ url: 'https://x', quote: 'q' }] }, { claim: 'b', sources: [{ url: 'https://x' }] }, { claim: 'c', sources: [{ url: 'https://x' }] }] };
test('flags low scores; unavailable judge is never reported as verified', async () => {
  const out = await m.run({ card, brief: { cards: {} } }, { judge: async () => ({ supported: { 0: 0.9, 1: 0.2 } }) });
  assert.deepEqual(out.check.flagged, [1]); assert.deepEqual(out.check.unscored, [2]);
  assert.equal((await m.run({ card, brief: { cards: {} } }, { judge: async () => null })).check.checked, false);
});
