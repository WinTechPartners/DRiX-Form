const test = require('node:test'); const assert = require('node:assert/strict');
test('callLLM goes through KeyProxy with the proxy token when configured', async () => {
  const saved = { ...process.env }; const realFetch = global.fetch;
  process.env.KEYPROXY_URL = 'https://kp.example'; process.env.KEYPROXY_TOKEN = 'pk_9'; delete process.env.OPENROUTER_API_KEY;
  let seen;
  global.fetch = async (url, opts) => { seen = [url, opts]; return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }] }), text: async () => '' }; };
  try {
    const { callLLM, isConfigured } = require('..');
    assert.equal(isConfigured(), true);
    const out = await callLLM('sys', 'user', { retries: 0 });
    assert.deepEqual(out, { ok: true });
    assert.equal(seen[0], 'https://kp.example/openrouter/v1/chat/completions');
    assert.equal(seen[1].headers.Authorization, 'Bearer pk_9');
  } finally { global.fetch = realFetch; for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved); }
});
