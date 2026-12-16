const test = require('node:test'); const assert = require('node:assert/strict');
const m = require('..');
const atoms = [{ id: 'a', text: 'Ohio plant', source: 'https://acme.com/n' }];
const sec = (role, cta = null) => ({ role, heading: 'H', body: 'B', cta, atoms: ['a'] });
test('unknown roles dropped, one CTA enforced', async () => {
  const ok = await m.run({ entity: 'x', roles: ['hero', 'proof', 'ask'] }, { retrieve: async () => atoms, callLLM: async () => ({ items: [sec('hero'), sec('invented'), sec('proof'), sec('ask', 'Book 15 minutes')] }) });
  assert.equal(ok.findings.length, 3); assert.equal(ok.status, 'ok');
  const two = await m.run({ entity: 'y', roles: ['hero', 'proof', 'ask'] }, { retrieve: async () => atoms, callLLM: async () => ({ items: [sec('hero', 'Go'), sec('proof'), sec('ask', 'Book')] }) });
  assert.equal(two.status, 'thin'); assert.match(two.problems[0], /calls to action/);
  await assert.rejects(m.run({ entity: 'z' }, {}), /roles/);
});
test('page assembles headline, subhead, sections with eyebrow/items, and a fact-free close', async () => {
  const roles = ['hero', 'problem', 'outcomes', 'close'];
  const it = (role, extra = {}) => ({ role, eyebrow: 'Why it matters', heading: `${role} heading`, body: `${role} body`, items: [{ label: 'L', detail: 'D' }], cta: null, atoms: ['a'], ...extra });
  const reply = { items: [it('hero'), it('problem'), it('problem'), it('outcomes', { cta: 'Book' }), it('close', { atoms: [], fact_free: true })] };
  const c = await m.run({ entity: 'p1', roles }, { retrieve: async () => atoms, callLLM: async () => reply });
  assert.equal(c.status, 'ok'); assert.equal(c.page.headline, 'hero heading'); assert.equal(c.page.subhead, 'hero body');
  assert.deepEqual(c.page.roles_used, ['hero', 'problem', 'outcomes', 'close']);
  assert.equal(c.page.sections[0].items[0].label, 'L'); assert.equal(c.page.close.heading, 'close heading');
  const noClose = await m.run({ entity: 'p2', roles }, { retrieve: async () => atoms, callLLM: async () => ({ items: [it('hero'), it('problem')] }) });
  assert.equal(noClose.status, 'thin'); assert.equal(noClose.page, null);
  const numbered = await m.run({ entity: 'p3', roles }, { retrieve: async () => atoms, callLLM: async () => ({ items: [it('hero'), it('problem'), it('close', { atoms: [], fact_free: true, body: 'Join 500 teams' })] }) });
  assert.equal(numbered.page, null, 'a fact-free close may not carry a number');
});
