'use strict';

/**
 * The Arctic Wolf product line, researched ahead of time.
 *
 * The SDR page lets a rep pitch one product or ask what fits. Either way the
 * strategies and emails must quote facts read from that product's own page, so
 * each page is researched once (TDE reads it, the facts are structured) and kept.
 * A build then costs nothing extra for the solution.
 *
 * The names and addresses below are taken from arcticwolf.com, not written from
 * memory. They change: when Arctic Wolf renames or adds a product, edit this list
 * and run the preload again.
 */

const tde = require('@drix/company-research/src/tde-client');
const llm = require('./llm');
const agentCache = require('./agent-cache');

const COMPANY = { name: 'Arctic Wolf', url: 'https://arcticwolf.com' };

const PRODUCTS = [
  { name: 'Managed Detection and Response', url: 'https://arcticwolf.com/solutions/managed-detection-and-response/' },
  { name: 'Aurora Agentic SOC', url: 'https://arcticwolf.com/aurora-soc/' },
  { name: 'Endpoint Security', url: 'https://arcticwolf.com/solutions/endpoint-security/' },
  { name: 'Exposure Management', url: 'https://arcticwolf.com/solutions/managed-risk/' },
  { name: 'Cloud Detection and Response', url: 'https://arcticwolf.com/solutions/cloud-detection-and-response/' },
  { name: 'Cloud Security Posture Management', url: 'https://arcticwolf.com/solutions/cloud-security-posture-management/' },
  { name: 'Security Awareness and Training', url: 'https://arcticwolf.com/solutions/security-awareness-and-training/' },
  { name: 'Incident Response', url: 'https://arcticwolf.com/solutions/incident-response/' },
  { name: 'Incident360 Retainer', url: 'https://arcticwolf.com/solutions/incident-response-retainer/' },
  { name: 'Threat Intelligence Plus', url: 'https://arcticwolf.com/solutions/threat-intelligence/' },
  { name: 'Cyber JumpStart', url: 'https://arcticwolf.com/solutions/cyber-jumpstart/' },
  { name: 'AI Defense', url: 'https://arcticwolf.com/aidefense/' },
  { name: 'Compliance Solutions', url: 'https://arcticwolf.com/compliance/' },
];

const AGENT = 'product_solution';
const KEY = { rev: 2 };          // bump to make every product be read again (2: wait for the atoms to finish, not stop at 12)

const byName = (n) => PRODUCTS.find(p => p.name.toLowerCase() === String(n || '').trim().toLowerCase()) || null;

// In-memory progress of the running preload, per product name.
const progress = new Map();
let running = false;

const cached = async (p) => (await agentCache.get(AGENT, p.url, KEY))?.payload || null;

/** Read one product page into TDE, structure it, keep it. Throws if nothing usable came back. */
async function loadProduct(p) {
  const hit = await cached(p);
  if (hit) return hit;
  // Build the atoms first and wait for them: getSolution only warms and returns
  // nothing when the collection is not there yet.
  await tde.warmAndWait(p.url, `Arctic Wolf ${p.name}`);
  const sol = await tde.getSolution(p.url, llm.callLLM);
  if (!sol || !sol.summary) throw new Error('Nothing usable could be read from the product page yet.');
  const out = { ...sol, name: p.name, product_url: p.url, loaded_at: new Date().toISOString() };
  await agentCache.put(AGENT, p.url, KEY, out);
  return out;
}

/** Start reading every product that is not ready, two at a time, in the background. */
function preloadAll() {
  if (running) return status();
  running = true;
  progress.clear();
  (async () => {
    const queue = [...PRODUCTS];
    const worker = async () => {
      for (let p = queue.shift(); p; p = queue.shift()) {
        progress.set(p.name, { state: 'loading' });
        try {
          const sol = await loadProduct(p);
          progress.set(p.name, { state: 'ready', atoms: sol.atom_count || 0 });
        } catch (e) {
          console.warn(`[sdr-products] ${p.name} failed: ${e.message}`);
          progress.set(p.name, { state: 'failed', error: e.message });
        }
      }
    };
    await Promise.all([worker(), worker()]);
    running = false;
  })().catch((e) => { running = false; console.error('[sdr-products] preload:', e.message); });
  return status();
}

/** Which products are ready now (from the saved copy), and what the running preload is doing. */
async function status() {
  const products = [];
  for (const p of PRODUCTS) {
    const hit = await cached(p);
    const live = progress.get(p.name);
    products.push({
      name: p.name, url: p.url,
      state: hit ? 'ready' : (live?.state === 'loading' ? 'loading' : live?.state === 'failed' ? 'failed' : 'waiting'),
      ...(live?.state === 'failed' && !hit ? { error: live.error } : {}),
    });
  }
  return { total: PRODUCTS.length, ready: products.filter(p => p.state === 'ready').length, running, products };
}

/**
 * The whole line as one solution, for a rep who has not chosen a product. Every
 * fact keeps its product's name in front of it so the strategy writer can say
 * which product a fact belongs to. A product that is not ready yet is read now.
 */
async function portfolioSolution() {
  const loaded = (await Promise.all(PRODUCTS.map(async (p) => {
    try { return await loadProduct(p); } catch { return null; }
  }))).filter(Boolean);
  if (!loaded.length) return null;

  const tag = (s, name) => ({ ...s, text: `[${name}] ${s.text}` });
  return {
    name: COMPANY.name,
    company_name: COMPANY.name,
    summary: `Arctic Wolf sells a line of security products: ${loaded.map(s => `${s.name} (${String(s.summary || '').split(/(?<=[.!?])\s/)[0].slice(0, 110)})`).join('; ')}.`,
    proof_points: loaded.flatMap(s => (s.proof_points || []).slice(0, 6).map(pp => `[${s.name}] ${pp}`)),
    competitors: [...new Set(loaded.flatMap(s => s.competitors || []))],
    atoms: loaded.flatMap(s => s.atoms || []),
    fact_atoms: loaded.flatMap(s => (s.fact_atoms || []).map(a => tag(a, s.name))),
    products: loaded.map(s => ({ name: s.name, url: s.product_url, summary: s.summary })),
    atom_count: loaded.reduce((n, s) => n + (s.atom_count || 0), 0),
    source: 'tde',
  };
}

module.exports = { PRODUCTS, COMPANY, byName, loadProduct, preloadAll, status, portfolioSolution };
