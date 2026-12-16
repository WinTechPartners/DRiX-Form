const test = require('node:test'); const assert = require('node:assert/strict');
const m = require('..');
const atoms = [{ id: 'a', text: 'Ohio plant', source: 'https://acme.com/n' }];
test('four standalone DMs; over-limit, linked, dashed and uncited are dropped', async () => {
  const it = (step, text, a = ['a']) => ({ step, kind: 'dm', text, atoms: a });
  const callLLM = async () => ({ items: [it(1, 'Saw the Ohio plant. Who owns IT there?'), it(2, 'x'.repeat(501)), it(2, 'See http://x.co'), it(2, 'Plants like Ohio need IT early. Thoughts?'),
    it(3, 'No cite here.', []), it(3, 'Ohio fits a pattern we see. Open to a note?'), it(4, 'Last one: worth a short chat on Ohio?')] });
  const card = await m.run({ entity: 'acme.com|p' }, { retrieve: async () => atoms, callLLM });
  assert.equal(card.findings.length, 4); assert.equal(card.status, 'ok'); assert.match(card.reseller_note, /does not send/);
});
