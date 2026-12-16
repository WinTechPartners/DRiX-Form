const test = require('node:test'); const assert = require('node:assert/strict');
const m = require('..');
test('mix is added to the prompt; a mis-shaped response is repaired; total failure returns an empty list', async () => {
  const seen = [];
  const strat = (n) => ({ id: `s${n}`, title: `T${n}`, explanation: 'e' });
  const out = await m.run({ input: { customer: { name: 'Acme' } }, strategy_mix: { company: 3, role: 2 } }, { callLLM: async (p, u) => { seen.push([p, u]); return { options: [strat(1), strat(2)] }; } });
  assert.equal(out.strategies.length, 2); assert.match(seen[0][0], /STRATEGY MIX/); assert.match(seen[0][1], /"strategy_mix":\{"company":3,"role":2\}/);
  const none = await m.run({ input: {} }, { callLLM: async () => { throw new Error('down'); } });
  assert.deepEqual(none, { strategies: [] });
});

test('portfolio addendum is carried (Engage SDR page sells a product line) and the mix rule is appended', async () => {
  const m = require('..');
  let seen;
  await m.run({ input: { customer: { name: 'A' } }, portfolio: true, strategy_mix: { company: 3, role: 2 } }, { callLLM: async (prompt) => { seen = prompt; return { strategies: [] }; } }).catch(() => {});
  assert.match(seen, /THE REP SELLS A PRODUCT LINE/);
  assert.match(seen, /STRATEGY MIX/);
});
