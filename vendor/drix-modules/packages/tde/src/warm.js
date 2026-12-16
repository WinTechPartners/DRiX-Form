// src/agents/segment-warm.js — builds the standing TDE collection for an
// industry or sub-industry, so segment research stops being per-account.
//
// Finding (2026-12-13): no code in any DRiX repo creates segment collections.
// The only industry content is Engage's per-account POST /direction industry
// tier, which is uncited prose. So the first run for a segment finds nothing;
// this warms it. Zero-touch: the retriever calls warm() itself on a miss, the
// card is "thin" meanwhile, and the next run (or the 60 day refresh) hits.
//
// Sources come from web search (Brave) and are ingested by URL, so TDE's atoms
// carry the real source and every downstream claim stays attributed.

'use strict';

const BLOCKED = /(^|\.)(facebook|instagram|twitter|x|linkedin|pinterest|quora|reddit|youtube|tiktok|wikipedia|medium)\.com$|(^|\.)t\.co$/i;
const warmTried = new Map();
const DEBOUNCE_MS = 6 * 3600 * 1000;

const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
const segmentCollectionId = (kind, name) => `segment_${kind}_${slug(name)}`;

function queriesFor(kind, name, year = new Date().getFullYear() + 1) {
  if (kind === 'role') {
    // entity is "title|industry|size"; searches describe the job, not a person.
    const [title, industry] = String(name).split('|').map((x) => x.trim());
    const at = industry ? `${title} ${industry}` : title;
    return [`${at} responsibilities priorities`, `${at} challenges survey`, `${at} reporting structure budget authority`, `what keeps ${at} up at night ${year}`];
  }
  const scope = kind === 'industry' ? `${name} industry` : `${name}`;
  return [
    `${scope} regulation compliance deadlines ${year}`,
    `${scope} technology and cybersecurity challenges`,
    `${scope} industry report trends staffing costs`,
    `${scope} buyer priorities IT spending survey`,
  ];
}

function pickUrls(results, max) {
  const seen = new Set(), out = [];
  for (const r of results) {
    let u; try { u = new URL(r.url); } catch { continue; }
    if (!/^https?:$/.test(u.protocol) || BLOCKED.test(u.hostname)) continue;
    const key = u.hostname + u.pathname;
    if (seen.has(key)) continue;
    seen.add(key); out.push(r.url);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * @param deps.search   async (query, count) => [{url,title,text}]
 * @param deps.tde      async (method, path, body) => json   (same wire as tde-client)
 */
async function warmSegment({ kind, name, deps, maxUrls = 12, now = Date.now }) {
  if (!['industry', 'subindustry', 'role'].includes(kind) || !name) throw new Error('kind (industry|subindustry|role) and name required');
  const id = segmentCollectionId(kind, name);
  const last = warmTried.get(id);
  if (last && now() - last < DEBOUNCE_MS) return { id, skipped: 'recently tried' };
  warmTried.set(id, now());
  const { search, tde } = deps;
  const hits = (await Promise.all(queriesFor(kind, name).map((q) => search(q, 6).catch(() => [])))).flat();
  const urls = pickUrls(hits, maxUrls);
  if (!urls.length) { warmTried.delete(id); return { id, ingested: 0, note: 'search returned nothing (is BRAVE_API_KEY set?)' }; }
  await tde('POST', '/collections', { id, name: `${kind}: ${name}`, templateId: 'business' }).catch(() => {});
  let ingested = 0;
  for (const url of urls) {
    try { await tde('POST', '/ingest', { collectionId: id, type: 'web', input: url }); ingested++; } catch { /* next */ }
  }
  return { id, ingested, urls };
}

function braveSearch(key = undefined, fetchImpl = fetch) {
  return async (q, count = 5) => {
    const ep = require('@drix/keys').endpoint('brave', '/res/v1/web/search', { override: key });
    if (!ep.configured) return [];
    const res = await fetchImpl(`${ep.url}?${new URLSearchParams({ q, count: String(count) })}`,
      { headers: { Accept: 'application/json', ...ep.headers }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) return [];
    const body = await res.json();
    return (body?.web?.results || []).map((r) => ({ url: r.url, title: r.title || '', text: String(r.description || '').replace(/<[^>]+>/g, '') })).filter((r) => r.url);
  };
}

function _resetForTests() { warmTried.clear(); }

module.exports = { warmSegment, segmentCollectionId, queriesFor, pickUrls, braveSearch, _resetForTests };
