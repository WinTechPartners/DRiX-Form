'use strict';
const contract = require('../contract.json');
const c = require('./consequence');
const ACTIONS = {
  translate: (p) => c.translate(p.summarized, { title: p.title }),
  checkSpokenLines: (p) => c.checkSpokenLines(p.card, { title: p.title }),
  checkPresumptions: (p) => c.checkPresumptions(p.fields),
  checkConstructions: (p) => c.checkConstructions(p.fields),
};
const run = async ({ action, ...payload }) => {
  if (!ACTIONS[action]) throw new Error('action must be one of ' + Object.keys(ACTIONS).join(', '));
  return ACTIONS[action](payload);
};
module.exports = { contract, run, ...c };
