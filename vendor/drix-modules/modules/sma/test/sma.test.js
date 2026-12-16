const test = require('node:test'); const assert = require('node:assert/strict');
const m = require('..');
const retrieve = async () => [{ id: 'v1', text: 'The platform includes 24x7 SOC monitoring.', source: 'https://vendor.example/soc' }];
test('answers only with cited atoms; refuses out of scope and unanswerable', async () => {
  const good = await m.run({ question: 'Is there a SOC?', scope: 'solution', entity: 'v' }, { retrieve, callLLM: async () => ({ answer: 'Yes, 24x7 SOC.', atoms: ['v1'] }) });
  assert.equal(good.answered, true); assert.equal(good.sources[0].url, 'https://vendor.example/soc');
  assert.equal((await m.run({ question: 'Price?', scope: 'solution', entity: 'v' }, { retrieve, callLLM: async () => ({ answer: '$5k', atoms: ['nope'] }) })).answered, false);
  assert.equal((await m.run({ question: 'x', scope: 'individual', entity: 'a' }, { retrieve, callLLM: async () => ({}) })).answered, false);
  assert.equal((await m.run({ question: 'x', scope: 'industry', entity: 'a' }, { retrieve: async () => [], callLLM: async () => ({}) })).answered, false);
});
