const test = require('node:test'); const assert = require('node:assert/strict');
const m = require('..');
const persona = (t) => ({ title: t, rationale: 'r', perspective: 'p', urgency: 'high', economic_lever: 'Risk-Reduction', inertia_force: 'Risk Aversion' });
const cards = { company: { findings: [{ claim: 'Runs 40 plants', sources: [{ url: 'https://acme.com/about' }] }] }, industry: { findings: [{ claim: '36 hour notice rule', sources: [{ url: 'https://reg.example/rule' }] }] } };
const items = (n, last = ['company#0', 'industry#0']) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, title: `Pain ${i}`, description: 'd', evidence: 'e', atoms: i === n - 1 ? last : ['company#0', 'industry#0'], persona_primary: persona('CISO/Security'), persona_secondary: persona('Operations') }));
test('one module, four levels, counts 6/4/2/4', async () => {
  for (const [level, n] of Object.entries(m.COUNTS)) {
    const card = await m.run({ level, entity: 'e|' + level, cards }, { callLLM: async () => ({ items: items(n) }) });
    assert.equal(card.findings.length, n, level); assert.equal(card.status, 'ok'); assert.equal(card.findings[0].data.level, level);
  }
});
test('a pain citing a non-existent atom is dropped and the shortfall reads thin; extras are trimmed; unknown level rejected', async () => {
  const short = await m.run({ level: 'company', entity: 'a', cards }, { callLLM: async () => ({ items: items(6, ['bogus']) }) });
  assert.equal(short.findings.length, 5); assert.equal(short.status, 'thin');
  const extra = await m.run({ level: 'industry', entity: 'b', cards }, { callLLM: async () => ({ items: items(4) }) });
  assert.equal(extra.findings.length, 2);
  await assert.rejects(m.run({ level: 'galaxy', entity: 'x' }, {}), /level must be/);
});
