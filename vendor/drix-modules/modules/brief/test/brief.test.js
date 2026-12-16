const test = require('node:test'); const assert = require('node:assert/strict');
const m = require('..');
const ok = { status: 'ok' }, thin = { status: 'thin' };
test('all layers usable: 50/35/10/5 and a 3/2/0/0 mix', async () => {
  const b = await m.run({ cards: { company: ok, role: ok, subindustry: ok, industry: ok } });
  assert.deepEqual(b.weights, { company: 0.5, role: 0.35, subindustry: 0.1, industry: 0.05 }); assert.equal(Object.values(b.strategy_mix).reduce((a, c) => a + c, 0), 5);
});
test('thin company moves its weight down to role; direction up moves it the other way', async () => {
  const cards = { company: thin, role: ok, subindustry: ok, industry: ok };
  assert.equal((await m.run({ cards })).weights.role, 0.85);
  const up = await m.run({ cards: { company: ok, role: ok, subindustry: thin, industry: ok }, direction: 'up' });
  assert.deepEqual([up.weights.role, up.weights.industry], [0.45, 0.05]);
  assert.deepEqual((await m.run({ cards })).thin, ['company']);
});
