const test = require('node:test'); const assert = require('node:assert/strict');
const { defineAgent } = require('..');
const { memoryStore } = require('@drix/cache');
const src = [{ url: 'https://acme.com/about', quote: 'We run 40 plants.' }];
test('uncited findings are dropped; failures never cached; cache keyed on inputs', async () => {
  const a = defineAgent({ id: 'x', level: 'company', minFindings: 1, run: async () => ({ findings: [{ claim: 'cited', sources: src }, { claim: 'none' }, { claim: 'bad', sources: [{ url: 'javascript:1' }] }] }) });
  assert.equal((await a.execute({ entity: 'e' })).findings.length, 1);
  let n = 0; const store = memoryStore();
  const b = defineAgent({ id: 'y', level: 'role', run: async () => { n++; return { findings: [1, 2, 3].map((i) => ({ claim: `c${i}`, sources: src })) }; } });
  await b.execute({ entity: 'e', store, inputs: { k: 1 } }); assert.equal((await b.execute({ entity: 'e', store, inputs: { k: 1 } })).cached, true);
  await b.execute({ entity: 'e', store, inputs: { k: 2 } }); assert.equal(n, 2);
  const bad = defineAgent({ id: 'z', level: 'role', run: async () => { throw new Error('boom'); } });
  assert.equal((await bad.execute({ entity: 'e', store })).status, 'failed'); assert.equal((await bad.execute({ entity: 'e', store })).cached, false);
  assert.equal(await store.expire('e', ['y']), 2);
});
test('a source keeps its atom_id so a host can tell which fact backed a claim', async () => {
  const a = defineAgent({ id: 'k', level: 'company', minFindings: 1, run: async () => ({ findings: [{ claim: 'c', sources: [{ url: 'https://acme.com/about', atom_id: 7 }] }] }) });
  assert.equal((await a.execute({ entity: 'e' })).findings[0].sources[0].atom_id, '7');
});
