'use strict';
const contract = require('../contract.json');
const practice = require('./practice');
const agents = require('./agents');
/**
 * Engage's practice buyer, grader, account chat and strategy partner, byte-identical.
 *  buyer:   { drill, subject, buyer, history }                      -> { say }   (needs deps.callLLM)
 *  grade:   { drill, buyerSaid, answer, proofPoints, title }        -> grade
 *  chat:    { context, message, history, voice }                    -> agents.chat result
 *  discuss: { context, brief, stance, message, history, voice }     -> agents.discussStrategy result
 *  context: { account, signals, card, solution }                    -> agents.buildAgentContext result
 */
const run = async ({ action, ...p }, deps = {}) => {
  switch (action) {
    case 'buyer': return { say: await practice.buyerTurn(p, deps.callLLM) };
    case 'grade': return practice.gradeAnswer(p, deps.callLLM);
    case 'chat': return agents.chat(p);
    case 'discuss': return agents.discussStrategy(p);
    case 'context': return agents.buildAgentContext(p);
    default: throw new Error('action must be buyer, grade, chat, discuss or context');
  }
};
module.exports = { contract, run, practice, agents };
