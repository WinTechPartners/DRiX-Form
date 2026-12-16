'use strict';
// The ElevenLabs adapter. The module never calls ElevenLabs itself; it calls this
// interface, so tests use a fake and Engage can swap the vendor without touching prompts.
//   create(payload) -> agent_id      update(id, payload) -> true | false (404: gone)      remove(id) -> void
// Credentials come from @drix/keys: through KeyProxy when KEYPROXY_URL and KEYPROXY_TOKEN are set, otherwise
// the direct key. An explicit apiKey (tests, or a host that holds its own) always goes direct.
function httpElevenLabs({ apiKey = null, fetchImpl = globalThis.fetch, base = null, env = process.env } = {}) {
  const ep = () => require('@drix/keys').endpoint('elevenlabs', '/v1/convai/agents', { env, override: apiKey });
  const root = () => base || ep().url;
  const h = () => ({ ...(apiKey ? { 'xi-api-key': apiKey } : ep().headers), 'Content-Type': 'application/json' });
  const need = () => { if (!apiKey && !ep().configured) throw new Error('ELEVENLABS_API_KEY not configured (or set KEYPROXY_URL and KEYPROXY_TOKEN)'); };
  return {
    get configured() { return Boolean(apiKey) || ep().configured; },
    async create(payload) {
      need();
      const r = await fetchImpl(`${root()}/create`, { method: 'POST', headers: h(), body: JSON.stringify(payload), signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(`ElevenLabs ${r.status}: ${(await r.text()).slice(0, 300)}`);
      return (await r.json()).agent_id;
    },
    async update(id, payload) {
      need();
      const r = await fetchImpl(`${root()}/${encodeURIComponent(id)}`, { method: 'PATCH', headers: h(), body: JSON.stringify(payload), signal: AbortSignal.timeout(30000) });
      if (r.ok) return true;
      if (r.status === 404) return false;
      throw new Error(`ElevenLabs update ${r.status}: ${(await r.text()).slice(0, 300)}`);
    },
    async remove(id) { need(); await fetchImpl(`${root()}/${encodeURIComponent(id)}`, { method: 'DELETE', headers: (({ 'Content-Type': _c, ...rest }) => rest)(h()) }).catch(() => {}); },
  };
}
module.exports = { httpElevenLabs };
