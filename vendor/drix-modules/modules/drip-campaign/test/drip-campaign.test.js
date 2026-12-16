const test = require('node:test'); const assert = require('node:assert/strict');
const m = require('..');
const atoms = [0, 1].map((i) => ({ id: `a${i}`, text: `fact ${i}`, source: `https://acme.com/${i}` }));
const body = 'We noticed the Ohio plant and the IT hire at Acme. '.repeat(3);
const em = (seq, day, subject = 'Ohio plant IT planning', extra = {}) => ({ seq, channel: 'email', day, subject, body, atoms: ['a0', 'a1'], ...extra });
const li = (seq, day, kind, text, extra = {}) => ({ seq, channel: 'linkedin', day, kind, text, atoms: ['a0'], ...extra });
const call = (seq, day, opener = 'Hi, how have you been?') => ({ seq, channel: 'call', day, opener, reason: 'Saw the Ohio plant news', questions: ['a?', 'b?'], if_gatekeeper: 'g', atoms: ['a0'] });
const good = () => [em(1, 0), li(2, 1, 'note', 'Saw the Ohio plant news.', { follows: 1 }), em(3, 3, 'New plant, new exposure', { follows: 1 }), call(4, 4, undefined),
  li(5, 6, 'dm', 'Who owns plant IT there?', { follows: 2 }), em(6, 8, 'A short checklist for you'), call(7, 10), li(8, 12, 'dm', 'Worth a short chat?'), em(9, 14, 'One more angle on Ohio'),
  em(10, 18, 'Leaving the door open', { body: 'No worries if timing is off. I will leave it here.', atoms: [], fact_free: true })];
const run = (items) => m.run({ entity: 'acme.com|ciso' }, { retrieve: async () => atoms, callLLM: async () => ({ thread: 't', items }) });

test('a coherent 5+3+2 sequence passes and comes back ordered with a timeline', async () => {
  const card = await run(good());
  assert.deepEqual(card.problems, []); assert.equal(card.status, 'ok');
  assert.equal(card.findings.length, 10); assert.deepEqual(card.timeline.map((t) => t.day), [0, 1, 3, 4, 6, 8, 10, 12, 14, 18]);
});
test('bad touches are dropped, and the shortfall is reported rather than hidden', async () => {
  const items = good(); items[0].subject = 'Quick question'; items[3].opener = 'Did I catch you at a bad time?';
  const card = await run(items);
  assert.equal(card.status, 'thin'); assert.equal(card.findings.length, 8);
  assert.ok(card.problems.some((p) => /email/.test(p)) && card.problems.some((p) => /call/.test(p)));
});
test('sequence rules: days may not run backwards; follows must point at an earlier touch', async () => {
  const items = good(); items[5].day = 2; items[4].follows = 9;
  const card = await run(items);
  assert.ok(card.problems.some((p) => /dated before/.test(p))); assert.ok(card.problems.some((p) => /not an earlier touch/.test(p)));
});
