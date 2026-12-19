// Preloaded (node -r) into BOTH sides of the comparison. Replaces everything outside the code under test:
// the model, TDE and the open web. Every model request is recorded verbatim (system prompt, user content, options).
// The canned answers are deterministic and sized to the shapes Engage's prompts declare, so every agent runs.
'use strict';
const fs = require('fs');
const OUT = process.env.EQ_OUT;
const calls = [];
const unmatched = [];
const NDBT = require('./fixtures').ndbt;
const answers = require('./answers');

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body), headers: new Map() });
const realFetch = global.fetch;
global.fetch = async (url, init = {}) => {
  url = String(url);
  if (url.includes('openrouter.ai')) {
    const b = JSON.parse(init.body);
    const system = b.messages.find((m) => m.role === 'system').content;
    const user = b.messages.find((m) => m.role === 'user').content;
    calls.push({ kind: 'llm', model: b.model, max_tokens: b.max_tokens, temperature: b.temperature, response_format: b.response_format || null, reasoning: b.reasoning || null, system, user });
    const content = answers.respond(system, user, unmatched);
    return json({ choices: [{ message: { content: JSON.stringify(content) }, finish_reason: 'stop' }] });
  }
  if (url.startsWith(process.env.TDE_BASE_URL || 'http://tde.test')) {
    const p = url.slice((process.env.TDE_BASE_URL || 'http://tde.test').length);
    calls.push({ kind: 'tde', method: init.method || 'GET', path: p, body: init.body || null });
    return json(NDBT.tde(p, init.body ? JSON.parse(init.body) : null, calls));
  }
  calls.push({ kind: 'web-blocked', url });
  return json({}, 503);
};
// Nothing resolves, instantly, on both sides.
const dns = require('dns');
const dnsErr = () => Object.assign(new Error('stub: no network'), { code: 'ENODATA' });
for (const k of Object.keys(dns)) if (/^(lookup|resolve)/.test(k) && typeof dns[k] === 'function') dns[k] = (...a) => { const cb = a[a.length - 1]; if (typeof cb === 'function') cb(dnsErr()); else return Promise.reject(dnsErr()); };
for (const k of Object.keys(dns.promises)) if (typeof dns.promises[k] === 'function') dns.promises[k] = async () => { throw dnsErr(); };
process.on('exit', () => fs.writeFileSync(OUT, JSON.stringify({ calls, unmatched }, null, 1)));
