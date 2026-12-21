'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { validate } = require('./validate');
const { companyDomain } = require('./util');
const { formPage } = require('./page');
const pathMod = require('path');
const leadPage = require('../engage-ui/lead-page');
const ASSETS = pathMod.join(__dirname, '..', 'engage-ui', 'public');
const TYPES = { '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8' };

const MAX_BODY = 20 * 1024;

function loadForms(env, file = path.join(__dirname, '..', 'forms.json')) {
  const forms = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const [k, cfg] of Object.entries(forms)) {
    const override = env[`FORM_NOTIFY_${k.toUpperCase()}`];
    if (override) cfg.notify = override.split(',').map((s) => s.trim()).filter(Boolean);
    for (const x of cfg.products || []) x.url = x.url || `https://${x.domain}`;
  }
  return forms;
}

// FORM_ALLOWED_ORIGINS entries: a full origin (https://www.acme.com), a bare host (acme.com),
// or a wildcard (*.acme.com), which allows acme.com itself and every subdomain over https.
function parseEntry(e) {
  const m = String(e).trim().toLowerCase().match(/^(?:(https?):\/\/)?(\*\.)?([a-z0-9.-]+?)(?::(\d+))?\/?$/);
  return m ? { scheme: m[1] || 'https', wild: !!m[2], host: m[3], port: m[4] || '' } : null;
}

function originMatcher(entries) {
  const rules = entries.map(parseEntry).filter(Boolean);
  return (origin) => {
    let u; try { u = new URL(origin); } catch { return false; }
    const scheme = u.protocol.replace(':', ''); const host = u.hostname.toLowerCase();
    return rules.some((r) => r.scheme === scheme && r.port === u.port &&
      (r.wild ? host === r.host || host.endsWith('.' + r.host) : host === r.host));
  };
}

function frameAncestors(entries) {
  return entries.map(parseEntry).filter(Boolean).flatMap((r) => {
    const base = `${r.scheme}://${r.host}${r.port ? ':' + r.port : ''}`;
    return r.wild ? [base, `${r.scheme}://*.${r.host}${r.port ? ':' + r.port : ''}`] : [base];
  }).join(' ');
}

function makeApp({ forms, store, pipeline, tde = null, env = process.env, log = console.log }) {
  const origins = String(env.FORM_ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const allowed = originMatcher(origins);
  const ancestors = frameAncestors(origins);
  const hits = new Map(); // ip -> [timestamps]
  const overLimit = (ip) => {
    const now = Date.now(); const a = (hits.get(ip) || []).filter((t) => now - t < 3600e3);
    a.push(now); hits.set(ip, a);
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < 3600e3)) hits.delete(k);
    return a.length > Number(env.FORM_IP_PER_HOUR || 10);
  };
  const defaultKey = Object.keys(forms)[0];
  const inFlight = new Set();

  async function readBody(req) {
    let raw = '';
    for await (const c of req) { raw += c; if (raw.length > MAX_BODY) throw Object.assign(new Error('too large'), { code: 413 }); }
    if ((req.headers['content-type'] || '').includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(raw));
    return raw ? JSON.parse(raw) : {};
  }

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const send = (code, body, type = 'application/json') => {
      const h = { 'X-Robots-Tag': 'noindex', 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
      if (origin && allowed(origin)) { h['Access-Control-Allow-Origin'] = origin; h.Vary = 'Origin'; }
      if (type.startsWith('text/html')) h['Content-Security-Policy'] = `default-src 'none'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com data:; img-src 'self' data: https:; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self' ${ancestors}`;
      res.writeHead(code, h); res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };
    const url = new URL(req.url, 'http://x');
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { 'Access-Control-Allow-Origin': origin && allowed(origin) ? origin : '', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin' });
        return res.end();
      }
      if (url.pathname === '/healthz') return send(200, { ok: true });
      let m;
      // Diagnosis only: what TDE holds for a site. Needs the module bearer key.
      if (req.method === 'POST' && tde && env.MODULE_API_KEY && (m = url.pathname.match(/^\/api\/admin\/tde-ingest\/([a-z0-9.-]+)$/))) {
        if (req.headers.authorization !== `Bearer ${env.MODULE_API_KEY}`) return send(401, { error: 'unauthorized' });
        const b = await readBody(req);
        const urls = (Array.isArray(b.urls) ? b.urls : []).filter((u) => /^https:\/\//.test(u) && new URL(u).hostname.replace(/^www\./, '').endsWith(m[1])).slice(0, 20);
        return send(200, await tde.ingestUrls(m[1], urls));
      }
      if (req.method === 'GET' && tde && env.MODULE_API_KEY && (m = url.pathname.match(/^\/api\/diag\/tde\/([a-z0-9.-]+)$/))) {
        if (req.headers.authorization !== `Bearer ${env.MODULE_API_KEY}`) return send(401, { error: 'unauthorized' });
        return send(200, await tde.inspect(m[1], url.searchParams.get('q') || ''));
      }
      if (req.method === 'GET' && (m = url.pathname.match(/^\/(?:f\/([a-z0-9_-]+))?$/))) {
        const key = m[1] || defaultKey;
        return forms[key] ? send(200, formPage(key, forms[key]), 'text/html; charset=utf-8') : send(404, { error: 'no such form' });
      }
      if (req.method === 'POST' && (m = url.pathname.match(/^\/api\/submit\/([a-z0-9_-]+)$/))) {
        const key = m[1];
        if (!forms[key]) return send(404, { error: 'no such form' });
        const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
        if (overLimit(ip)) return send(429, { error: 'Too many requests. Please try again later.' });
        const v = validate(await readBody(req), forms[key].products || [], forms[key].fields, { workEmail: !!forms[key].work_email });
        // A bot gets the same friendly answer as a person, and nothing happens.
        if (v.spam) return send(202, { id: 'ok', message: forms[key].thanks });
        if (!v.ok) return send(400, { errors: v.errors });
        // One inbox cannot be used to make us send mail to a stranger over and over.
        if (store.countByEmail(v.value.email, 24 * 3600e3) >= Number(env.FORM_EMAIL_PER_DAY || 2)) {
          return send(202, { id: 'ok', message: forms[key].thanks });
        }
        const rec = store.save({ id: pipeline.newId(), form_key: key, state: 'received', created_at: new Date().toISOString(), form: v.value, partner_domain: companyDomain(v.value.email), domain: (v.value.end_customer_name || v.value.end_customer_domain) ? (v.value.end_customer_domain || null) : companyDomain(v.value.email), chat: null });
        const job = pipeline.run(rec.id).catch((e) => { log(`[form ${rec.id}] failed: ${e.stack || e.message}`); const r = store.get(rec.id); r.state = 'failed'; r.error = e.message; store.save(r); }).finally(() => inFlight.delete(job));
        inFlight.add(job);
        return send(202, { id: rec.id, message: forms[key].thanks });
      }
      // The full brief for one lead: the link in the team email. The id is unguessable and the page is not indexed.
      if (req.method === 'GET' && (m = url.pathname.match(/^\/r\/(frm_[a-f0-9]+)$/))) {
        const r = store.get(m[1]);
        if (!r || !r.research) return send(404, { error: 'not found' });
        // Engage's own lead page, unchanged, filled from the lead record the build produced. ?p= picks the product.
        const leads = (r.research.byProduct || []).filter((b) => b.lead);
        const lead = leads[Math.min(Number(url.searchParams.get('p')) || 0, leads.length - 1)]?.lead;
        if (!lead) return send(404, { error: 'The research for this request did not finish.' });
        return send(200, leadPage.renderHtml(lead), 'text/html; charset=utf-8');
      }
      // Engage's page scripts and styles, served as they are.
      if (req.method === 'GET' && (m = url.pathname.match(/^\/assets\/([a-z0-9.-]+\.(?:css|js))$/))) {
        const file = pathMod.join(ASSETS, m[1]);
        return fs.existsSync(file) ? send(200, fs.readFileSync(file), TYPES[pathMod.extname(file)]) : send(404, { error: 'not found' });
      }
      if (req.method === 'GET' && (m = url.pathname.match(/^\/r\/(frm_[a-f0-9]+)\/email$/))) {
        const r = store.get(m[1]);
        return r?.brief_html ? send(200, r.brief_html, 'text/html; charset=utf-8') : send(404, { error: 'not found' });
      }
      if (req.method === 'GET' && (m = url.pathname.match(/^\/api\/submissions\/(frm_[a-f0-9]+)\/status$/))) {
        const r = store.get(m[1]);
        return r ? send(200, { state: r.state }) : send(404, { error: 'not found' });
      }
      // v2: the text SMA chat bot, prepared with the product/solution KB and partner KB. Reserved.
      if (url.pathname.startsWith('/api/chat/')) return send(501, { error: 'The chat bot is planned for v2.' });
      return send(404, { error: 'not found' });
    } catch (e) {
      if (e.code === 413) return send(413, { error: 'too large' });
      if (e instanceof SyntaxError) return send(400, { error: 'invalid JSON' });
      log(`[form] ${e.stack || e.message}`);
      return send(500, { error: 'Something went wrong.' });
    }
  });
  server.drain = () => Promise.allSettled([...inFlight]);
  return server;
}

module.exports = { makeApp, loadForms, originMatcher, frameAncestors };
