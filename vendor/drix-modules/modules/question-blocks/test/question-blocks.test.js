const test = require('node:test'); const assert = require('node:assert/strict');
const m = require('..');
test('the prompt no longer asks for an email campaign; zero questions is an error', async () => {
  assert.ok(!/emailCampaign/.test(m.DISCOVERY_INTEL_PROMPT)); assert.match(m.DISCOVERY_INTEL_PROMPT, /exactly 3 questions/);
  const q = { stage: 'OPENING', question: 'q?', positive_responses: [{ response: 'r', next_step: 'n' }], neutral_negative_responses: [{ response: 'r', pivot: 'p' }] };
  const ok = await m.run({ customerName: 'Acme', customer: { atoms: [] } }, { callLLM: async () => ({ questions: [q, q, q], painIndicators: [] }) });
  assert.equal(ok.questions.length, 3);
  await assert.rejects(m.run({ customerName: 'Acme' }, { callLLM: async () => ({ questions: [] }) }), /no questions/);
});
