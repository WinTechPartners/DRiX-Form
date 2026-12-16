// Optional HTTP wrapper so any module can deploy alone: POST /run with the
// module's input JSON, GET /healthz, GET /contract. Auth: bearer MODULE_API_KEY
// when set. No framework.
'use strict';
const http = require('http');

function serve(mod, { port = process.env.PORT || 8080, deps = () => ({}) } = {}) {
  const key = process.env.MODULE_API_KEY || '';
  return http.createServer(async (req, res) => {
    const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.url === '/healthz') return send(200, { ok: true, module: mod.contract.name, version: mod.contract.version });
    if (key && req.headers.authorization !== `Bearer ${key}`) return send(401, { error: 'unauthorized' });
    if (req.url === '/contract' && req.method === 'GET') return send(200, mod.contract);
    if (req.url === '/run' && req.method === 'POST') {
      let raw = ''; for await (const c of req) { raw += c; if (raw.length > 2e6) return send(413, { error: 'too large' }); }
      try { return send(200, await mod.run(JSON.parse(raw || '{}'), deps())); }
      catch (e) { return send(400, { error: e.message }); }
    }
    return send(404, { error: 'not found' });
  }).listen(port);
}
module.exports = { serve };
