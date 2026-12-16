'use strict';
const test = require('node:test');
const assert = require('node:assert');
const v = require('../src');

function fakeEL() {
  const calls = [];
  let n = 0;
  return {
    calls, gone: new Set(),
    async create(p) { calls.push(['create', p]); return `agent_${++n}`; },
    async update(id, p) { calls.push(['update', id, p]); return !this.gone.has(id); },
    async remove(id) { calls.push(['remove', id]); },
  };
}
const mk = () => ({ elevenlabs: fakeEL(), agentStore: v.memoryAgentStore() });

test('sma: created once, reused for the same account and voice, new for a different voice', async () => {
  const d = mk();
  const a = { domain: 'Example-Bank.com', solutionUrl: 'https://s.example/x', context: 'CTX', accountName: 'Example Bank' };
  const r1 = await v.run({ action: 'sma', ...a }, d);
  const r2 = await v.run({ action: 'sma', ...a }, d);
  const r3 = await v.run({ action: 'sma', ...a, voiceId: 'warm' }, d);
  assert.equal(r1.reused, false); assert.equal(r2.reused, true); assert.equal(r2.agent_id, r1.agent_id);
  assert.notEqual(r3.agent_id, r1.agent_id);
  assert.equal(d.elevenlabs.calls.filter((c) => c[0] === 'create').length, 2);
  const payload = d.elevenlabs.calls[0][1];
  assert.match(payload.conversation_config.agent.prompt.prompt, /ACCOUNT INTELLIGENCE:\nCTX/);
  assert.match(payload.conversation_config.agent.prompt.prompt, /1-2 spoken sentences/);
  assert.equal(payload.conversation_config.agent.first_message, 'Example Bank — go ahead.');
});
test('ttl: an expired agent is replaced and the old one removed at the vendor', async () => {
  const d = { ...mk(), ttlMs: 1000 };
  let t = 0; d.now = () => t;
  const a = { domain: 'a.com', solutionUrl: 's', context: 'c' };
  const r1 = await v.run({ action: 'sma', ...a }, d);
  t = 5000;
  const r2 = await v.run({ action: 'buyer', domain: 'a.com', solutionUrl: 's', drill: 'pitch', buyer: {} }, d);
  assert.ok(d.elevenlabs.calls.some((c) => c[0] === 'remove' && c[1] === r1.agent_id));
  assert.equal(r2.reused, false);
});
test('partner: stance changes the opener and the key; unknown stance falls back to normal', async () => {
  const d = mk();
  const base = { action: 'partner', domain: 'a.com', solutionUrl: 's', strategyId: 'st1', strategyTitle: 'Play', context: 'c', brief: 'b', accountName: 'Acme' };
  const h = await v.run({ ...base, stance: 'hostile' }, d);
  const n = await v.run({ ...base, stance: 'bogus' }, d);
  assert.notEqual(h.agent_id, n.agent_id);
  assert.match(d.elevenlabs.calls[0][1].conversation_config.agent.first_message, /not sold on this one/);
  assert.match(d.elevenlabs.calls[1][1].conversation_config.agent.first_message, /Let us weigh it/);
});
test('buyer: uses the buyer voice and greets with the buyer name; subject changes the key', async () => {
  const d = mk();
  const base = { action: 'buyer', domain: 'a.com', solutionUrl: 's', drill: 'objection', buyer: { you_are: { name: 'Dana', company: 'Acme' } } };
  const a = await v.run({ ...base, subject: 'We have an MSP' }, d);
  const b = await v.run({ ...base, subject: 'No budget' }, d);
  assert.notEqual(a.agent_id, b.agent_id);
  const p = d.elevenlabs.calls[0][1];
  assert.equal(p.conversation_config.tts.voice_id, v.DEFAULT_VOICES.buyer);
  assert.equal(p.conversation_config.agent.first_message, 'Dana.');
  assert.match(p.conversation_config.agent.prompt.prompt, /Subject: We have an MSP/);
});
test('sync: first call creates, unchanged prompt makes no vendor call, changed prompt updates in place, deleted agent is recreated', async () => {
  const d = mk();
  let prompt = v.accountVoicePrompt('one');
  d.build = async () => ({ name: 'Acme', prompt });
  const id1 = (await v.run({ action: 'sync', accountId: 'acc1' }, d)).agent_id;
  const calls0 = d.elevenlabs.calls.length;
  assert.equal((await v.run({ action: 'sync', accountId: 'acc1' }, d)).agent_id, id1);
  assert.equal(d.elevenlabs.calls.length, calls0);
  prompt = v.accountVoicePrompt('two');
  assert.equal((await v.run({ action: 'sync', accountId: 'acc1' }, d)).agent_id, id1);
  assert.equal(d.elevenlabs.calls.at(-1)[0], 'update');
  prompt = v.accountVoicePrompt('three'); d.elevenlabs.gone.add(id1);
  const id2 = (await v.run({ action: 'sync', accountId: 'acc1' }, d)).agent_id;
  assert.notEqual(id2, id1);
  assert.equal(d.elevenlabs.calls.at(-1)[0], 'create');
});
test('sync: concurrent refreshes of one account share one run; account agents are never reaped', async () => {
  const d = { ...mk(), ttlMs: 1 };
  let builds = 0; d.build = async () => { builds++; await new Promise((r) => setTimeout(r, 10)); return { name: 'A', prompt: 'p' }; };
  const [a, b] = await Promise.all([v.run({ action: 'sync', accountId: 'x' }, d), v.run({ action: 'sync', accountId: 'x' }, d)]);
  assert.equal(a.agent_id, b.agent_id); assert.equal(builds, 1);
  await v.reap({ elevenlabs: d.elevenlabs, agentStore: d.agentStore, ttlMs: 1, now: () => Date.now() + 1e9 });
  assert.ok(await d.agentStore.get('account::x'));
});
test('account prompt keeps the rep_voice placeholder so one agent serves every rep', () => {
  assert.match(v.accountVoicePrompt('ctx'), /\{\{rep_voice\}\}/);
  assert.deepEqual(v.accountPayload({ name: 'A', prompt: 'p' }).conversation_config.agent.dynamic_variables, { dynamic_variable_placeholders: { rep_voice: '' } });
});
test('http adapter: sends the key, maps 404 on update to false, throws with the status otherwise', async () => {
  const seen = [];
  const mkFetch = (status) => async (url, opts) => { seen.push([url, opts]); return { ok: status < 300, status, text: async () => 'boom', json: async () => ({ agent_id: 'z9' }) }; };
  assert.equal(await v.httpElevenLabs({ apiKey: 'k', fetchImpl: mkFetch(200) }).create({}), 'z9');
  assert.equal(seen[0][1].headers['xi-api-key'], 'k');
  assert.equal(await v.httpElevenLabs({ apiKey: 'k', fetchImpl: mkFetch(404) }).update('id', {}), false);
  await assert.rejects(() => v.httpElevenLabs({ apiKey: 'k', fetchImpl: mkFetch(500) }).update('id', {}), /ElevenLabs update 500/);
  await assert.rejects(() => v.httpElevenLabs({ apiKey: '' }).create({}), /not configured/);
});
test('unknown action throws', async () => { await assert.rejects(() => v.run({ action: 'x' }, mk()), /action must be/); });
test('elevenlabs through KeyProxy: proxy URL and the proxy token, no provider key', async () => {
  const seen = [];
  const fetchImpl = async (url, opts) => { seen.push([url, opts]); return { ok: true, status: 200, json: async () => ({ agent_id: 'p1' }), text: async () => '' }; };
  const el = v.httpElevenLabs({ fetchImpl, env: { KEYPROXY_URL: 'https://kp.example', KEYPROXY_TOKEN: 'pk_1' } });
  assert.equal(await el.create({}), 'p1');
  assert.equal(seen[0][0], 'https://kp.example/elevenlabs/v1/convai/agents/create');
  assert.equal(seen[0][1].headers['xi-api-key'], 'pk_1');
  assert.equal(el.configured, true);
});
