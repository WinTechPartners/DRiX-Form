const test = require('node:test'); const assert = require('node:assert/strict');
const m = require('..');
test('uses the injected LLM and fetcher; no competitors found gives empty sets', async () => {
  let called = 0;
  const r = await m.run({ solutionName: 'X', solutionUrl: 'https://x.example', solutionContent: 'We sell X.' }, { callLLM: async () => { called++; return { competitors: [] }; }, fetchAndStrip: async () => ({ text: '' }) });
  assert.equal(called, 1); assert.deepEqual(r.competitors_found, []);
});
