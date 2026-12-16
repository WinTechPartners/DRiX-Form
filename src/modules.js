'use strict';
// Calls DRiX-Modules over HTTP: POST {module}/run with the module's input JSON.
// The modules hold every provider key and send their own LLM, search and lookup calls through
// KeyProxy. This service holds none of them, so there is nothing here to route.
//
// Paid people lookups (treg, individual-research) are never called from this service.

const FORBIDDEN = new Set(['individual-research']);

function moduleUrl(name, env = process.env) {
  const own = env[`MODULE_URL_${name.toUpperCase().replace(/-/g, '_')}`];
  if (own) return own.replace(/\/+$/, '');
  const t = env.MODULE_URL_TEMPLATE;
  return t ? t.replace('{name}', name).replace(/\/+$/, '') : null;
}

function makeClient({ env = process.env, fetchImpl = fetch } = {}) {
  return async function callModule(name, input, { timeoutMs = 60000 } = {}) {
    if (FORBIDDEN.has(name)) throw new Error(`${name} is a paid lookup and is off`);
    const base = moduleUrl(name, env);
    if (!base) throw new Error(`no URL for module ${name}`);
    const res = await fetchImpl(`${base}/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(env.MODULE_API_KEY ? { Authorization: `Bearer ${env.MODULE_API_KEY}` } : {}) },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { throw new Error(`${name} answered non-JSON (${res.status})`); }
    if (!res.ok) throw new Error(`${name} ${res.status}: ${data?.error || text.slice(0, 120)}`);
    return data;
  };
}

module.exports = { makeClient, moduleUrl, FORBIDDEN };
