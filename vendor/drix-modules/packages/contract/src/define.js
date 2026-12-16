// src/agents/define.js — the research-agent contract.
//
// A research agent turns (entity + inputs) into a CARD of cited findings.
// Rules enforced here so no individual agent can break them:
//   1. Every finding carries at least one source with a url. A finding with no
//      source is dropped, never passed on. (Steve: all information comes with
//      attribution, and the SMA answers only from cited cards.)
//   2. A card with fewer than `minFindings` survivors is marked status "thin"
//      so the brief can move its weight to another layer instead of forcing it.
//   3. Cards are cached by agent + entity + hash of the inputs it was given, so
//      changed inputs regenerate automatically and unchanged ones are free.
//   4. A failing agent returns status "failed" and never throws into the call.
//
// An agent is a plain function in this package, not a service.

'use strict';

const { canonicalJson, sha256 } = require('./hash');

const LEVELS = ['reseller', 'vendor', 'solution', 'industry', 'subindustry', 'company', 'role', 'individual'];

function cleanFinding(f) {
  if (!f || typeof f.claim !== 'string' || !f.claim.trim()) return null;
  const sources = (Array.isArray(f.sources) ? f.sources : [])
    .filter((s) => s && typeof s.url === 'string' && /^https?:\/\//i.test(s.url))
    .map((s) => ({ url: s.url, quote: typeof s.quote === 'string' ? s.quote.slice(0, 400) : undefined, retrieved_at: s.retrieved_at, ...(s.atom_id != null ? { atom_id: String(s.atom_id) } : {}) }));
  if (!sources.length) return null;
  return { claim: f.claim.trim(), sources, ...(f.tags ? { tags: f.tags } : {}), ...(f.data !== undefined ? { data: f.data } : {}) };
}

function defineAgent(spec) {
  const { id, level, ttlDays = 30, minFindings = 3, version = 1, inputs = (ctx) => ctx.inputs || {}, run } = spec;
  if (!id || typeof run !== 'function') throw new Error('defineAgent needs id and run');
  if (!LEVELS.includes(level)) throw new Error(`defineAgent ${id}: unknown level "${level}"`);

  async function execute(ctx) {
    const { entity, store, force = false } = ctx;
    if (!entity) throw new Error(`${id}: entity is required`);
    const inp = inputs(ctx);
    const key = `${id}:v${version}:${sha256(String(entity).toLowerCase())}:${sha256(canonicalJson(inp)).slice(0, 16)}`;
    if (store && !force) {
      const hit = await store.get(key);
      if (hit) return { ...hit.card, cached: true };
    }
    let findings = [], error;
    try {
      const raw = await run({ ...ctx, inputs: inp });
      findings = (raw?.findings || []).map(cleanFinding).filter(Boolean);
    } catch (e) { error = e.message; }
    const card = {
      agent: id, level, version, entity,
      status: error ? 'failed' : findings.length >= minFindings ? 'ok' : 'thin',
      findings, ...(error ? { error } : {}),
      generated_at: new Date().toISOString(),
    };
    // Failed cards are never cached: a transient error must not stick for 30 days.
    if (store && card.status !== 'failed') await store.put(key, card, ttlDays);
    return { ...card, cached: false };
  }

  return { id, level, ttlDays, execute };
}

module.exports = { defineAgent, LEVELS, cleanFinding };
