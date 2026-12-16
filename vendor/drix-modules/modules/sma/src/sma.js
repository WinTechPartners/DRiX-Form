// src/agents/sma.js — Subject Matter Agent, v1.
//
// Scope (Steve, 2026-12-13): vendor / solution / industry questions only. It
// answers ONLY from TDE atoms, every answer carries its sources, and with no
// supporting atoms it says so instead of improvising. Individual and company
// questions are out of scope for v1 and are refused up front.
//
// Pure function over injected deps (retrieve, callLLM) so it serves the live
// phone-in agent, a chat bot, or the rep-practice bots from one place.

'use strict';

const { atomIndex, sourcesFor } = require('@drix/contract');

const SCOPES = ['vendor', 'solution', 'industry'];

const PROMPT = `You are a subject matter expert on a call. Answer the question in at most three plain sentences a rep could say aloud, using ONLY ATOMS. Cite the atom ids you used. If ATOMS do not answer the question, return {"answer": null, "atoms": []}; never fill gaps from general knowledge. No em dashes.
Return { "answer": "<text or null>", "atoms": ["<atom id>"] }`;

/**
 * @param {Object} q  { question, scope: 'vendor'|'solution'|'industry', entity }  entity = vendor/solution URL or industry name
 * @param {Object} deps { retrieve({entity, level, query}), callLLM }
 * @returns {{ answered: boolean, answer?: string, sources: Array, reason?: string }}
 */
async function ask({ question, scope, entity }, { retrieve, callLLM }) {
  if (!SCOPES.includes(scope)) return { answered: false, sources: [], reason: `out of scope: v1 answers ${SCOPES.join(', ')} questions only` };
  if (!question || !entity) return { answered: false, sources: [], reason: 'question and entity required' };
  const idx = atomIndex(await retrieve({ entity, level: scope === 'industry' ? 'industry' : scope, query: question, maxAtoms: 20 }));
  if (!idx.size) return { answered: false, sources: [], reason: 'nothing in the knowledge base on this yet' };
  const out = await callLLM(PROMPT, JSON.stringify({ question, ATOMS: [...idx.values()].map((a) => ({ id: String(a.id), text: a.text })) }), { maxTokens: 600 });
  const sources = sourcesFor(out?.atoms, idx);
  if (!out?.answer || !sources.length) return { answered: false, sources: [], reason: 'the cited material does not answer that' };
  return { answered: true, answer: String(out.answer).trim(), sources };
}

module.exports = { ask, SCOPES };
