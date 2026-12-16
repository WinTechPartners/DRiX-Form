// src/agents/tde-retrieve.js — retrieval adapter: TDE collection -> atoms.
//
// Same wire calls as the products' tde-client.js (POST /reconstruct/{id}, header
// X-API-KEY). A collection id is the URL-ish key; for non-URL entities
// (industry, sub-industry) the key is "<kind>:<slug>" sanitised the same way.
//
// Industry and sub-industry live in "segment_<kind>_<slug>" collections. None
// existed in any repo, so a miss triggers segment-warm.js (Brave search ->
// ingest by URL); the agent reports "thin" until the atoms land.

'use strict';

const toCollectionId = (s) => String(s || '').replace(/^https?:\/\//, '').replace(/^www\./, '')
  .replace(/[^a-zA-Z0-9.-]/g, '_').replace(/_{2,}/g, '_').replace(/_$/, '').substring(0, 60);

const { warmSegment, segmentCollectionId, braveSearch } = require('./warm');

function tdeRetriever({ baseUrl = process.env.TDE_BASE_URL || 'https://targeteddecomposition-production.up.railway.app',
  apiKey = process.env.TDE_API_KEY, fetchImpl = fetch, collectionId = toCollectionId, warm = braveSearch() } = {}) {
  const base = baseUrl.replace(/\/+$/, '');
  const tde = async (method, path, body) => {
    const r = await fetchImpl(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-API-KEY': apiKey },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(90000) });
    if (!r.ok) throw new Error(`TDE ${path} ${r.status}`);
    return r.json();
  };
  return async function retrieve({ entity, level, query, maxAtoms = 30 }) {
    if (!apiKey) return [];
    const segment = level === 'industry' || level === 'subindustry' || level === 'role';
    const id = segment ? segmentCollectionId(level, entity) : collectionId(entity);
    try {
      const res = await fetchImpl(`${base}/reconstruct/${id}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-KEY': apiKey },
        body: JSON.stringify({ intent: 'enrichment', query: query || `What matters about ${entity}.`, format: 'text', max_atoms: maxAtoms, max_words: 1500 }),
        signal: AbortSignal.timeout(90000),
      });
      if (!res.ok) {
        // A segment nobody has researched yet: build it now, answer thin, hit next time.
        if (segment && warm) warmSegment({ kind: level, name: entity, deps: { search: warm, tde } }).catch(() => {});
        return [];
      }
      const out = await res.json();
      return (Array.isArray(out.atoms_used) ? out.atoms_used : [])
        .filter((a) => a && typeof a === 'object' && a.text && (a.atomId || a.atom_id || a.id))
        .map((a) => ({ id: a.atomId || a.atom_id || a.id, text: String(a.text), source: a.sourceUrl || null }));
    } catch { return []; }
  };
}

module.exports = { tdeRetriever, toCollectionId };
