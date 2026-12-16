const test = require('node:test'); const assert = require('node:assert/strict');
const m = require('..');
const atoms = [0, 1, 2, 3, 4].map((i) => ({ id: `a${i}`, text: `atom ${i}`, source: i === 4 ? null : `https://s.example/${i}` }));
test('cites only supplied sourced atoms; thin with nothing; LLM not called when empty', async () => {
  const callLLM = async () => ({ items: [0, 1, 2].map((i) => ({ claim: `fact ${i}`, atoms: [`a${i}`] })).concat([{ claim: 'invented', atoms: ['zzz'] }, { claim: 'unsourced atom', atoms: ['a4'] }]) });
  const card = await m.run({ entity: 'banking|x|y' }, { retrieve: async () => atoms, callLLM });
  assert.equal(card.findings.length, 3);
  let called = false;
  const thin = await m.run({ entity: 'unknown' }, { retrieve: async () => [], callLLM: async () => { called = true; } });
  assert.equal(thin.status, 'thin'); assert.equal(called, false);
});
