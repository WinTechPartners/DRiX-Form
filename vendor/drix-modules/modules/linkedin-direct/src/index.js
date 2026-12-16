'use strict';
// Four standalone LinkedIn DMs. Not part of any drip: each stands alone.
const { groundedAgent, sourcesFor } = require('@drix/contract');
const contract = require('../contract.json');
const P = require('./playbook');

const DASH = /[–—]/;
const agent = groundedAgent({
  id: contract.name, level: 'individual', ttlDays: contract.ttl_days, minFindings: P.limits.standalone,
  prompt: `Write ${P.limits.standalone} standalone LinkedIn DMs, each a different angle from context.strategy and usable on its own, max ${P.limits.dmMaxChars} chars, one easy question each. Every statement about the prospect, its segment or its industry cites atom ids from ATOMS. No invented facts or stats. No dashes. No links. Sound like one person writing to one person.
Return { "items": [ { "step": 1-4, "kind": "dm", "text": "", "atoms": [ids] } ] }`,
  query: 'linkedin',
  toFinding: (it, idx) => {
    const text = String(it.text || '').trim(); const sources = sourcesFor(it.atoms, idx);
    if (!text || !sources.length || text.length > P.limits.dmMaxChars || DASH.test(text) || /https?:\/\//i.test(text)) return null;
    return { claim: text, sources, data: { step: it.step, kind: 'dm', chars: text.length } };
  },
});
const run = async (input, deps) => ({ ...(await agent.execute({ ...input, ...deps })), reseller_note: P.resellerNote, playbook_rules: P.rules.map(({ id, kind, source }) => ({ id, kind, source })) });
module.exports = { contract, run, agent, playbook: P };
