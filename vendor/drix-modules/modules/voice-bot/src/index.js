'use strict';
const contract = require('../contract.json');
const prov = require('./provision');
const payloads = require('./payloads');
const { httpElevenLabs } = require('./elevenlabs');
const { memoryAgentStore } = require('./store');

/**
 * run({ action, ... }, { elevenlabs, agentStore, build?, voices?, ttlMs? })
 *  sma | partner | buyer -> { agent_id, reused }       account (upsert) -> { agent_id }       sync { accountId } -> { agent_id }
 */
const run = async ({ action, ...p }, deps = {}) => {
  const d = { elevenlabs: deps.elevenlabs || httpElevenLabs(), agentStore: deps.agentStore || memoryAgentStore(), ...deps };
  switch (action) {
    case 'sma': return prov.provisionSma(p, d);
    case 'partner': return prov.provisionStrategyPartner(p, d);
    case 'buyer': return prov.provisionBuyer(p, d);
    case 'account': return { agent_id: await prov.upsertAccountAgent(p, d) };
    case 'sync': return { agent_id: await prov.syncAccountAgent(p.accountId, d) };
    default: throw new Error('action must be sma, partner, buyer, account or sync');
  }
};
module.exports = { contract, run, ...prov, ...payloads, httpElevenLabs, memoryAgentStore };
