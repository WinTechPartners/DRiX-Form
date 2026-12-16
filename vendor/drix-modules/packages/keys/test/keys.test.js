const test = require('node:test'); const assert = require('node:assert/strict');
const k = require('..');
const proxied = { KEYPROXY_URL: 'https://kp.example/', KEYPROXY_TOKEN: 'pk_x' };

test('direct: provider key from the environment, provider URL', () => {
  const e = k.endpoint('openrouter', '/v1/chat/completions', { env: { OPENROUTER_API_KEY: 'sk-or' } });
  assert.equal(e.url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.deepEqual(e.headers, { Authorization: 'Bearer sk-or' });
  assert.equal(e.proxied, false); assert.equal(e.configured, true);
});
test('no key anywhere: not configured, no headers', () => {
  const e = k.endpoint('openrouter', '/v1/chat/completions', { env: {} });
  assert.equal(e.configured, false); assert.deepEqual(e.headers, {});
});
test('proxied: KeyProxy URL, prefix and the proxy token; the provider key is never needed or sent', () => {
  const e = k.endpoint('openrouter', '/v1/chat/completions', { env: { ...proxied, OPENROUTER_API_KEY: 'sk-or' } });
  assert.equal(e.url, 'https://kp.example/openrouter/v1/chat/completions');
  assert.deepEqual(e.headers, { Authorization: 'Bearer pk_x' });
  assert.equal(e.proxied, true);
  assert.equal(k.endpoint('openrouter', '', { env: proxied }).configured, true);
});
test('elevenlabs uses xi-api-key with the proxy token', () => {
  const e = k.endpoint('elevenlabs', '/v1/convai/agents/create', { env: proxied });
  assert.equal(e.url, 'https://kp.example/elevenlabs/v1/convai/agents/create');
  assert.deepEqual(e.headers, { 'xi-api-key': 'pk_x' });
});
test('every KeyProxy route goes through the proxy by default, with the right header', () => {
  const want = {
    brave: ['https://kp.example/brave/x', { Authorization: 'Bearer pk_x' }],
    tavily: ['https://kp.example/tavily/x', { Authorization: 'Bearer pk_x' }],
    gemini: ['https://kp.example/gemini/x', { Authorization: 'Bearer pk_x' }],
    jev: ['https://kp.example/jev/x', { Authorization: 'Bearer pk_x' }],
    treg: ['https://kp.example/treg/x', { 'X-Proxy-Token': 'pk_x' }],
    seamless: ['https://kp.example/seamless/x', { Token: 'pk_x' }],
  };
  for (const [n, [url, headers]] of Object.entries(want)) {
    const e = k.endpoint(n, '/x', { env: proxied });
    assert.equal(e.url, url, n); assert.deepEqual(e.headers, headers, n); assert.equal(e.proxied, true);
  }
});
test('KEYPROXY_VIA limits what goes through the proxy; the rest stays direct with the env key', () => {
  const e = k.endpoint('brave', '/res/v1/web/search', { env: { ...proxied, KEYPROXY_VIA: 'openrouter', BRAVE_API_KEY: 'bk' } });
  assert.equal(e.proxied, false); assert.equal(e.url, 'https://api.search.brave.com/res/v1/web/search');
  assert.deepEqual(e.headers, { 'X-Subscription-Token': 'bk' });
});
test('direct treg and seamless keep their own headers', () => {
  assert.deepEqual(k.endpoint('treg', '/call/a', { env: { TREG_TOKEN: 't' } }).headers, { 'X-Treg-Token': 't' });
  assert.deepEqual(k.endpoint('seamless', '/api/client/v1/x', { env: { SEAMLESS_API_KEY: 's' } }).headers, { Token: 's' });
});
test('an explicit key argument wins over the environment when direct', () => {
  assert.deepEqual(k.endpoint('brave', '', { env: { BRAVE_API_KEY: 'env' }, override: 'arg' }).headers, { 'X-Subscription-Token': 'arg' });
});
test('half a proxy config (URL without token) is ignored', () => {
  assert.equal(k.proxy({ KEYPROXY_URL: 'https://kp.example' }), null);
});

test('treg accepts TREG_API_KEY as well as TREG_TOKEN', () => {
  assert.deepEqual(k.endpoint('treg', '/call/a', { env: { TREG_API_KEY: 'a' } }).headers, { 'X-Treg-Token': 'a' });
});
