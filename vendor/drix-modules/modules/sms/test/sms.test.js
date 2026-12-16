const test = require('node:test'); const assert = require('node:assert/strict');
const sms = require('..');
const atoms = [{ id: 'a1', text: 'Opening a 3rd plant in Ohio', source: 'https://acme.com/news' }, { id: 'a2', text: 'Hiring a plant IT manager', source: 'https://acme.com/jobs' }];
const m = (step, text, a = ['a1']) => ({ step, purpose: 'x', text, atoms: a });
test('four cited messages, limits enforced in code, compliance note attached', async () => {
  const callLLM = async () => ({ items: [m(1, 'Saw the Ohio plant news. Who owns plant IT security there?'), m(2, 'x'.repeat(161)), m(2, 'New plants usually mean new OT exposure — worth a chat?'),
    m(2, 'Curious how Ohio fits your rollout plan?', ['a2']), m(3, 'Happy to share a checklist.', []), m(3, 'We wrote a short checklist on new plant IT. Want it?'), m(4, 'No worries if timing is off. I will leave it here.', [])] });
  const card = await sms.run({ entity: 'acme.com|p1' }, { retrieve: async () => atoms, callLLM });
  assert.deepEqual(card.findings.map((f) => f.data.step), [1, 2, 3, 4]); assert.equal(card.status, 'ok');
  assert.match(card.reseller_note, /never sends/);
});
