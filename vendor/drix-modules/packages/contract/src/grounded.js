// src/agents/grounded.js — the factory for agents that may only speak from
// retrieved, cited atoms.
//
// The model never writes a URL. It is shown atoms as {id, text} and must return
// the ids it relied on; this code maps ids back to each atom's own source. A
// claim citing an id that was not supplied is dropped, so attribution is
// structural, not a request in a prompt.
//
// `retrieve` and `callLLM` are injected, so the same agent runs against TDE in
// production and against fixtures in tests.

'use strict';

const { defineAgent } = require('./define');

const OUTPUT_RULES = `Every item cites atom ids from ATOMS only. No atom, no claim. Never invent a fact, figure or URL. No em dashes. Return JSON only.`;

function atomIndex(atoms) {
  const m = new Map();
  (atoms || []).forEach((a) => { if (a && a.id != null && a.text) m.set(String(a.id), a); });
  return m;
}

function sourcesFor(ids, idx) {
  const out = [];
  for (const id of Array.isArray(ids) ? ids : []) {
    const a = idx.get(String(id));
    if (a && a.source) out.push({ url: a.source, quote: String(a.text).slice(0, 300), atom_id: String(a.id) });
  }
  return out;
}

/**
 * @param spec.prompt   system prompt; must ask for { "items": [ { "claim"|fields..., "atoms": [ids] } ] }
 * @param spec.toFinding (item, idx) => finding | null   default: claim text + atom ids
 */
function groundedAgent(spec) {
  const { id, level, prompt, retrieve, query, maxAtoms = 30, toFinding, ...rest } = spec;
  return defineAgent({
    id, level, ...rest,
    run: async (ctx) => {
      const atoms = await (ctx.retrieve || retrieve)({ ...ctx, query: typeof query === 'function' ? query(ctx) : query, maxAtoms });
      const idx = atomIndex(atoms);
      if (!idx.size) return { findings: [] };
      const user = JSON.stringify({ entity: ctx.entity, context: ctx.context || null,
        ATOMS: [...idx.values()].map((a) => ({ id: String(a.id), text: a.text })) });
      const out = await ctx.callLLM(`${prompt}\n\n${OUTPUT_RULES}`, user, { maxTokens: 4000 });
      const items = Array.isArray(out?.items) ? out.items : [];
      const build = toFinding || ((it, ix) => ({ claim: it.claim, sources: sourcesFor(it.atoms, ix) }));
      return { findings: items.map((it) => build(it, idx)).filter(Boolean) };
    },
  });
}

module.exports = { groundedAgent, atomIndex, sourcesFor, OUTPUT_RULES };
