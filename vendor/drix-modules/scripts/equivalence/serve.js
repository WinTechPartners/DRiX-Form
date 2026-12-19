// Live comparison runner. Deployed twice into the staging-modules environment: once on Engage main, once on the modules.
// Same file on both sides (the Engage service gets it through EQ_SCRIPT_B64). It records every model and TDE request the build makes
// and returns them with the hydrate result. No database: DATABASE_URL is deliberately not set, so nothing is written.
//   POST /start  {input}  (Bearer EQ_TOKEN) -> {id}        GET /result/:id -> {state, calls, result, error, ms}
'use strict';
const http = require('http'), crypto = require('crypto'), path = require('path');
const jobs = new Map();
let current = null;
const realFetch = global.fetch;
global.fetch = async (url, init = {}) => {
  const u = String(url);
  const llm = u.includes('openrouter.ai') || u.includes('/v1/chat/completions');
  const tde = process.env.TDE_BASE_URL && u.startsWith(process.env.TDE_BASE_URL);
  if (!current || !(llm || tde)) return realFetch(url, init);
  const rec = { kind: llm ? 'llm' : 'tde', at: Date.now() };
  try {
    const body = init.body ? JSON.parse(init.body) : null;
    if (llm && body) Object.assign(rec, { model: body.model, max_tokens: body.max_tokens, temperature: body.temperature, system: body.messages.find((m) => m.role === 'system')?.content, user: body.messages.find((m) => m.role === 'user')?.content });
    else { rec.method = init.method || 'GET'; rec.path = u.slice(process.env.TDE_BASE_URL.length); }
  } catch { rec.unparsed = true; }
  current.calls.push(rec);
  const res = await realFetch(url, init);
  if (llm) { const c = res.clone(); c.json().then((j) => { rec.answer = j?.choices?.[0]?.message?.content; rec.finish = j?.choices?.[0]?.finish_reason; }).catch(() => {}); }
  rec.status = res.status;
  return res;
};
const hydrate = require(path.resolve(process.env.HYDRATE_PATH || './hydrate.js')).hydrate;
http.createServer(async (req, res) => {
  const send = (c, b) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(b)); };
  if (req.url === '/healthz') return send(200, { ok: true });
  if (req.headers.authorization !== `Bearer ${process.env.EQ_TOKEN}` || !process.env.EQ_TOKEN) return send(401, { error: 'unauthorized' });
  if (req.method === 'POST' && req.url === '/start') {
    let raw = ''; for await (const c of req) raw += c;
    if (current) return send(409, { error: 'a run is in progress' });
    const id = crypto.randomUUID().slice(0, 8), job = { state: 'running', calls: [], t0: Date.now() };
    jobs.set(id, job); current = job;
    hydrate(JSON.parse(raw).input).then((r) => { job.result = r; job.state = 'done'; }).catch((e) => { job.error = e.message; job.state = 'failed'; }).finally(() => { job.ms = Date.now() - job.t0; current = null; });
    return send(200, { id });
  }
  const m = req.url.match(/^\/result\/(\w+)/);
  if (m && jobs.get(m[1])) { const j = jobs.get(m[1]); return send(200, j.state === 'running' ? { state: 'running', calls: j.calls.length } : j); }
  return send(404, { error: 'not found' });
}).listen(process.env.PORT || 8080);
