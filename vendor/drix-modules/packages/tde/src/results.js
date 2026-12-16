// @drix/tde results: the TDE result cache (30-day, shared by every product) and the raw TDE call.
'use strict';

const TDE = () => String(process.env.TDE_BASE_URL || '').replace(/\/+$/, '');
const MIN_TEXT = 200; // thinner than this is not worth caching for 30 days
// Callers (DRiX-AI) reach the brain with Node fetch, which stops waiting for
// response headers at 300s. The whole TDE read has to land inside that, with
// room left for the rest of the answer; TDE keeps filling in the background.
const TDE_BUDGET_MS = 240000;

function tdeConfigured() { return Boolean(TDE()); }

async function tde(path, { method = 'GET', body = null, timeoutMs = 30000 } = {}) {
  const res = await fetch(TDE() + path, {
    method,
    headers: Object.assign(
      process.env.TDE_API_KEY ? { 'x-api-key': process.env.TDE_API_KEY } : {},
      body ? { 'Content-Type': 'application/json' } : {}
    ),
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const raw = await res.text();
  let data;
  try { data = JSON.parse(raw); }
  catch { throw new Error(`TDE returned non-JSON (${res.status}): ${raw.slice(0, 120)}`); }
  if (!res.ok) throw new Error(`TDE ${res.status}: ${data.error || raw.slice(0, 120)}`);
  return data;
}


async function cacheGet(namespace, key) {
  if (!tdeConfigured()) return null;
  try {
    const r = await tde('/cache/lookup', { method: 'POST', timeoutMs: 15000, body: { namespace, key } });
    return r && r.found ? r.payload : null;
  } catch (e) {
    console.warn(`[fit-research] cache lookup failed (${namespace}): ${e.message}`);
    return null;
  }
}

async function cachePut(namespace, key, payload) {
  if (!tdeConfigured()) throw new Error('TDE_BASE_URL is not set');
  await tde('/cache/store', { method: 'POST', timeoutMs: 15000, body: { namespace, key, payload, ttl_days: 30 } });
}

// ─── COMPANY ────────────────────────────────────────────────────────────────

const COMPANY_QUERY =
  'customer intelligence profile: what this company does and for whom, how big it is (people, locations, footprint), ' +
  'the systems and tools it runs, its operational pain points and bottlenecks, growth or change signals, ' +
  'and anything that shapes how much AI-driven work it could absorb';

// One in-flight run per subject: a product that warms the cache and then asks
// again (or two users on the same account) share a run instead of paying twice.

// is the product's to design; the namespace keeps products apart.

const resultRole = (ns) => 'result:' + String(ns || 'default').slice(0, 40);

async function lookupResult(namespace, key) {
  return cacheGet(resultRole(namespace), String(key));
}

async function storeResult(namespace, key, result) {
  await cachePut(resultRole(namespace), String(key), result);
}

// Drops one cached result, or every result in a namespace whose key starts
// with the prefix. This is how a product retires a set it does not want served.
async function clearResult(namespace, keyPrefix) {
  if (!tdeConfigured()) throw new Error('TDE_BASE_URL is not set');
  const r = await tde('/cache/clear', { method: 'POST', timeoutMs: 15000, body: { namespace: resultRole(namespace), prefix: String(keyPrefix || '') } });
  return r.removed || 0;
}

module.exports = { TDE, tde, tdeConfigured, cacheGet, cachePut, lookupResult, storeResult, clearResult };
