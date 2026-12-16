const test = require('node:test'); const assert = require('node:assert/strict');
const { warmSegment, tdeRetriever, _resetForTests } = require('..');
test('warmSegment searches, drops social and duplicates, creates the collection, ingests by URL, debounces', async () => {
  _resetForTests(); const calls = [];
  const search = async () => [{ url: 'https://www.fdic.gov/rules' }, { url: 'https://www.linkedin.com/pulse/x' }, { url: 'https://www.fdic.gov/rules' }, { url: 'https://abanet.org/report' }];
  const tde = async (m, p, b) => { calls.push([m, p, b]); return {}; };
  const r = await warmSegment({ kind: 'industry', name: 'Community Banking', deps: { search, tde } });
  assert.equal(r.id, 'segment_industry_community_banking'); assert.deepEqual(r.urls, ['https://www.fdic.gov/rules', 'https://abanet.org/report']);
  assert.equal(calls.filter((c) => c[1] === '/ingest').length, 2);
  assert.equal((await warmSegment({ kind: 'industry', name: 'Community Banking', deps: { search, tde } })).skipped, 'recently tried');
});
test('retriever: parses atoms_used; [] on error or no key; a missing segment triggers a warm', async () => {
  const ok = async () => ({ ok: true, json: async () => ({ atoms_used: [{ atomId: 'x', text: 't', sourceUrl: 'https://s' }, 'bare'] }) });
  assert.deepEqual(await tdeRetriever({ apiKey: 'k', fetchImpl: ok })({ entity: 'banking' }), [{ id: 'x', text: 't', source: 'https://s' }]);
  assert.deepEqual(await tdeRetriever({ apiKey: '', fetchImpl: ok })({ entity: 'b' }), []);
  _resetForTests(); const seen = [];
  const f = async (url, o) => { seen.push(url); return url.includes('/reconstruct/') ? { ok: false } : { ok: true, json: async () => ({}) }; };
  assert.deepEqual(await tdeRetriever({ apiKey: 'k', fetchImpl: f, warm: async () => [{ url: 'https://example.org/a' }] })({ entity: 'banking', level: 'industry' }), []);
  await new Promise((r) => setTimeout(r, 20)); assert.ok(seen.some((u) => u.includes('/ingest')));
});
