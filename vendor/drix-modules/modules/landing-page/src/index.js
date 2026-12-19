'use strict';
const contract = require('../contract.json');
const landing = require('./landing');
const render = require('./landing-render');
const tracker = require('./landing-tracker');
const run = async ({ context }, deps) => {
  const callLLM = deps && deps.callLLM;
  if (typeof callLLM !== 'function') throw new Error('callLLM must be injected');
  return landing.buildLanding(context, callLLM);
};
module.exports = { contract, run, landing, render, tracker };
