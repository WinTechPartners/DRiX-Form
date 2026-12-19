'use strict';
const contract = require('../contract.json');
const agents = require('@drix/chat-bot/src/agents');
/**
 * Engage's ElevenLabs agents, byte-identical (the code lives in chat-bot's agents.js, because Engage keeps text and voice in one file).
 *  sma | partner | buyer -> agents.provisionSma | provisionStrategyPartner | provisionBuyer
 *  account { agentId?, name, prompt } -> agents.upsertAccountAgent
 *  prompt { context } -> agents.accountVoicePrompt     lead { cad } -> agents.leadBrief
 */
const run = async ({ action, ...p }) => {
  switch (action) {
    case 'sma': return agents.provisionSma(p);
    case 'partner': return agents.provisionStrategyPartner(p);
    case 'buyer': return agents.provisionBuyer(p);
    case 'account': return agents.upsertAccountAgent(p);
    case 'prompt': return agents.accountVoicePrompt(p.context);
    case 'lead': return agents.leadBrief(p.cad, p.opts);
    default: throw new Error('action must be sma, partner, buyer, account, prompt or lead');
  }
};
module.exports = { contract, run, agents };
