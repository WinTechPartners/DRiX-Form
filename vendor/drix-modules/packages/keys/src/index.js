'use strict';
// One place that decides where a provider call goes and what credential it carries.
//
// With KEYPROXY_URL and KEYPROXY_TOKEN set, calls go through the KeyProxy service, which holds the
// real provider keys, logs per app and enforces caps. Without them the call goes direct with the
// provider key from the environment, exactly as before. So a module never reads a provider key
// itself and never builds a provider URL itself.
//
// KeyProxy serves all of these routes (openrouter, elevenlabs, brave, tavily, gemini, jev, treg,
// seamless). Set KEYPROXY_VIA to a comma list to send only some of them through it, for example
// while a deployed proxy predates a route.
//   KEYPROXY_VIA=openrouter,elevenlabs

const PROVIDERS = {
  openrouter: { upstream: 'https://openrouter.ai/api', prefix: '/openrouter', key: 'OPENROUTER_API_KEY', direct: (k) => ({ Authorization: `Bearer ${k}` }), proxied: (t) => ({ Authorization: `Bearer ${t}` }) },
  elevenlabs: { upstream: 'https://api.elevenlabs.io', prefix: '/elevenlabs', key: 'ELEVENLABS_API_KEY', direct: (k) => ({ 'xi-api-key': k }), proxied: (t) => ({ 'xi-api-key': t }) },
  brave: { upstream: 'https://api.search.brave.com', prefix: '/brave', key: 'BRAVE_API_KEY', direct: (k) => ({ 'X-Subscription-Token': k }), proxied: (t) => ({ Authorization: `Bearer ${t}` }) },
  tavily: { upstream: 'https://api.tavily.com', prefix: '/tavily', key: 'TAVILY_API_KEY', direct: (k) => ({ Authorization: `Bearer ${k}` }), proxied: (t) => ({ Authorization: `Bearer ${t}` }) },
  gemini: { upstream: 'https://generativelanguage.googleapis.com', prefix: '/gemini', key: 'GEMINI_API_KEY', direct: (k) => ({ 'x-goog-api-key': k }), proxied: (t) => ({ Authorization: `Bearer ${t}` }) },
  jev: { upstream: 'https://api.typesafe.ai', prefix: '/jev', key: 'TYPESAFE_API_KEY', direct: (k) => ({ Authorization: `Bearer ${k}` }), proxied: (t) => ({ Authorization: `Bearer ${t}` }) },
  treg: { upstream: 'https://treg.to', prefix: '/treg', key: 'TREG_TOKEN', alt: 'TREG_API_KEY', direct: (k) => ({ 'X-Treg-Token': k }), proxied: (t) => ({ 'X-Proxy-Token': t }) },
  seamless: { upstream: 'https://api.seamless.ai', prefix: '/seamless', key: 'SEAMLESS_API_KEY', direct: (k) => ({ Token: k }), proxied: (t) => ({ Token: t }) },
};
const DEFAULT_VIA = Object.keys(PROVIDERS);

function proxy(env = process.env) {
  const url = String(env.KEYPROXY_URL || '').trim().replace(/\/+$/, '');
  const token = String(env.KEYPROXY_TOKEN || '').trim();
  if (!url || !token) return null;
  const via = env.KEYPROXY_VIA ? String(env.KEYPROXY_VIA).split(',').map((s) => s.trim()).filter(Boolean) : DEFAULT_VIA;
  return { url, token, via };
}

/**
 * endpoint('openrouter', '/v1/chat/completions') -> { url, headers, proxied, configured }
 * `configured` is whether a call can be made at all (a proxy token, or the direct key).
 * `override` is a key a caller was handed explicitly (some functions take one as an argument).
 */
function endpoint(name, path = '', { env = process.env, override = null } = {}) {
  const p = PROVIDERS[name];
  if (!p) throw new Error(`@drix/keys: unknown provider ${name}`);
  const px = proxy(env);
  if (px && px.via.includes(name)) {
    return { url: `${px.url}${p.prefix}${path}`, headers: p.proxied(px.token), proxied: true, configured: true };
  }
  const key = override || env[p.key] || (p.alt ? env[p.alt] : '') || '';
  return { url: `${p.upstream}${path}`, headers: key ? p.direct(key) : {}, proxied: false, configured: Boolean(key) };
}

const configured = (name, opts) => endpoint(name, '', opts).configured;

module.exports = { endpoint, configured, proxy, PROVIDERS, DEFAULT_VIA };
