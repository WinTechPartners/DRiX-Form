'use strict';
// The one TDE step that is not a module: building the company's own atoms and reading TDE's company
// profile (industry, sub-industry, size, leaders). Same calls DRiX Engage makes (tde-client.js
// getCompanyProfile + warmAndWait). The modules then read the atoms this builds.

const MIN_ATOMS = Number(process.env.TDE_MIN_ATOMS || 12);

const collectionId = (host) => String(host).replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[^a-zA-Z0-9.-]/g, '_').replace(/_{2,}/g, '_').replace(/_$/, '').substring(0, 60);

function makeTde({ env = process.env, fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const base = String(env.TDE_BASE_URL || 'https://targeteddecomposition-production.up.railway.app').replace(/\/+$/, '');
  const key = env.TDE_API_KEY || '';
  const req = async (method, path, body, timeoutMs) => {
    const res = await fetchImpl(`${base}${path}`, {
      method, headers: { 'Content-Type': 'application/json', 'X-API-KEY': key },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs || (method === 'GET' ? 15000 : 90000)),
    });
    if (!res.ok) throw new Error(`TDE ${method} ${path} ${res.status}: ${(await res.text().catch(() => '')).slice(0, 160)}`);
    return res.json();
  };

  /** Build the company's atoms and wait (bounded) until the count stops growing. */
  async function warmAndWait(host, name, maxWaitMs) {
    const id = collectionId(host);
    const existing = await req('GET', `/collections/${id}`).catch(() => null);
    if ((existing?.stats?.atomCount || 0) >= MIN_ATOMS) return { built: false, atoms: existing.stats.atomCount };
    await req('POST', '/collections', { id, name: name || id, templateId: 'business' }).catch(() => {});
    await req('POST', '/ingest', { collectionId: id, type: 'web', input: `https://${host}`, opts: name ? { title: name } : undefined }, 90000);
    let last = -1, steady = 0; const t0 = Date.now();
    while (Date.now() - t0 < maxWaitMs) {
      const col = await req('GET', `/collections/${id}`).catch(() => null);
      const n = col?.stats?.atomCount || 0;
      steady = n === last ? steady + 1 : 0; last = n;
      if (n > 0 && steady >= 4) break;
      await sleep(10000);
    }
    return { built: true, atoms: Math.max(last, 0) };
  }

  /** -> { profile, atoms, warm } . Throws when TDE has no profile at all. */
  async function companyProfile(host, name, { maxWaitMs = 180000 } = {}) {
    if (!key) throw new Error('TDE_API_KEY is not set');
    const ask = () => req('POST', '/intel/research/company', { url: `https://${host}`, role: 'customer', ...(name ? { name } : {}) }, 180000);
    let out = await ask();
    let warm = null;
    if ((Array.isArray(out.atoms) ? out.atoms.length : 0) < MIN_ATOMS) {
      warm = await warmAndWait(host, name, maxWaitMs).catch((e) => ({ error: e.message }));
      if (warm && !warm.error) out = await ask();
    }
    return { profile: out.profile || {}, atoms: Array.isArray(out.atoms) ? out.atoms : [], warm, source: out.source || 'tde' };
  }
  /** What TDE holds for one site: the collection's stats and what /reconstruct answers for a question. For diagnosis. */
  async function inspect(host, question) {
    const id = collectionId(host);
    const col = await req('GET', `/collections/${id}`).then((c) => ({ ok: true, stats: c.stats, name: c.name })).catch((e) => ({ ok: false, error: e.message }));
    const rec = await req('POST', `/reconstruct/${id}`, { intent: 'enrichment', query: question || `What matters about ${host}.`, format: 'text', max_atoms: 20, max_words: 800 })
      .then((o) => ({ ok: true, keys: Object.keys(o), atoms_used: Array.isArray(o.atoms_used) ? o.atoms_used.length : null, sample: (o.atoms_used || []).slice(0, Number(process.env.DIAG_SAMPLE || 3)).map((a) => ({ id: a.atomId || a.atom_id || a.id, text: String(a.text || '').slice(0, 160), src: a.sourceUrl })) }))
      .catch((e) => ({ ok: false, error: e.message }));
    return { id, collection: col, reconstruct: rec };
  }
  /** Add specific pages to a site's collection (a vendor's compliance and fraud pages, say). */
  async function ingestUrls(host, urls) {
    const id = collectionId(host); const out = [];
    for (const u of urls) {
      try { await req('POST', '/ingest', { collectionId: id, type: 'web', input: u }, 90000); out.push({ url: u, ok: true }); }
      catch (e) { out.push({ url: u, ok: false, error: e.message }); }
    }
    const col = await req('GET', `/collections/${id}`).catch(() => null);
    return { id, results: out, stats: col?.stats };
  }
  return { companyProfile, warmAndWait, inspect, ingestUrls };
}

module.exports = { makeTde, collectionId };
