// src/agents/weights.js — strategy weighting across research layers.
//
// Steve's spec: strategies weight company 50 / role 35 / sub-industry 10 /
// industry 5. When a layer's research is thin, its weight moves DOWN to the
// next layer that has data rather than forcing the thin layer to carry it.
// "Down" follows the order below (company -> role -> sub-industry -> industry).
// If nothing below has data, the weight moves up to the nearest layer that does.

'use strict';

const LAYER_ORDER = ['company', 'role', 'subindustry', 'industry'];
const BASE_WEIGHTS = { company: 0.5, role: 0.35, subindustry: 0.1, industry: 0.05 };

/**
 * @param {Object<string, boolean>} usable  layer -> has enough data
 * @returns {Object<string, number>} weights summing to 1 (all zero if no layer is usable)
 */
// OPEN CHOICE (Steve, 2026-12-13): which way a thin layer's weight moves.
//   'down' (default, being tried): company -> role -> sub-industry -> industry
//   'up'   : industry -> sub-industry -> role -> company
// Either way, if nothing in that direction has data it goes the other way.
// Flip with DRIX_WEIGHT_DIRECTION=up or the `direction` argument.
const DEFAULT_DIRECTION = process.env.DRIX_WEIGHT_DIRECTION === 'up' ? 'up' : 'down';

function effectiveWeights(usable, base = BASE_WEIGHTS, direction = DEFAULT_DIRECTION) {
  const out = Object.fromEntries(LAYER_ORDER.map((l) => [l, 0]));
  const live = LAYER_ORDER.filter((l) => usable[l]);
  if (!live.length) return out;
  LAYER_ORDER.forEach((layer, i) => {
    const w = base[layer] || 0;
    if (usable[layer]) { out[layer] += w; return; }
    const after = LAYER_ORDER.slice(i + 1), before = [...LAYER_ORDER.slice(0, i)].reverse();
    const [first, second] = direction === 'up' ? [before, after] : [after, before];
    const target = first.find((l) => usable[l]) || second.find((l) => usable[l]);
    out[target] += w;
  });
  for (const k of Object.keys(out)) out[k] = Math.round(out[k] * 1e6) / 1e6;
  return out;
}

/** Turn weights into whole counts for N strategies (largest remainder). */
function allocate(n, weights) {
  const entries = Object.entries(weights).filter(([, w]) => w > 0);
  const floors = entries.map(([k, w]) => ({ k, base: Math.floor(w * n), rem: w * n - Math.floor(w * n) }));
  let left = n - floors.reduce((s, f) => s + f.base, 0);
  floors.sort((a, b) => b.rem - a.rem);
  for (const f of floors) { if (left-- > 0) f.base += 1; }
  return Object.fromEntries(floors.map((f) => [f.k, f.base]));
}

module.exports = { DEFAULT_DIRECTION, LAYER_ORDER, BASE_WEIGHTS, effectiveWeights, allocate };
