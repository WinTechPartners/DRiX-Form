const test = require('node:test'); const assert = require('node:assert/strict');
const { memoryStore, SCHEMA } = require('..');
test('memory store honours ttl and expire; schema defines the shared table', async () => {
  let t = 1000; const s = memoryStore(() => t);
  await s.put('k', { agent: 'a', entity: 'e' }, 1); assert.ok(await s.get('k'));
  t += 2 * 864e5; assert.equal(await s.get('k'), null);
  assert.match(SCHEMA, /agent_cards/);
});
