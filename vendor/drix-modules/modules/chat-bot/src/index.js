'use strict';
const contract = require('../contract.json');
const practice = require('./practice');
const chatLib = require('./chat');
const prompts = require('./prompts');
const store = require('./store');

/**
 * run({ action, ... }, deps)
 *  deps: { callLLM (JSON, for buyer and grading), complete (text, for chat/discuss), practiceStore }
 *  buyer:   { drill, subject, buyer, history }       -> { say }
 *  grade:   { drill, buyerSaid, answer, proofPoints, title, record? } -> grade (also stored when practiceStore + record given)
 *  chat:    { context, message, history, voice }      -> { text }
 *  discuss: { context, brief, stance, message, history, voice } -> { text }
 *  weak:    { rep_email, limit }                      -> rows
 */
const run = async ({ action, ...p }, deps = {}) => {
  switch (action) {
    case 'buyer': return { say: await practice.buyerTurn(p, deps.callLLM) };
    case 'grade': {
      const g = await practice.gradeAnswer(p, deps.callLLM);
      if (deps.practiceStore && p.record) await deps.practiceStore.record({ ...p.record, drill: p.drill, buyer_said: p.buyerSaid, rep_said: p.answer, passed: g.passed, out_of: g.of, criteria: g.criteria, graded_by: g.graded_by });
      return g;
    }
    case 'chat': return { text: await chatLib.chat(p, deps) };
    case 'discuss': return { text: await chatLib.discussStrategy(p, deps) };
    case 'weak': return deps.practiceStore ? deps.practiceStore.weakSpots(p.rep_email, p.limit) : [];
    default: throw new Error('action must be buyer, grade, chat, discuss or weak');
  }
};
module.exports = { contract, run, ...practice, ...chatLib, ...prompts, ...store };
