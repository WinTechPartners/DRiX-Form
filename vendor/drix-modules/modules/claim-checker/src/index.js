'use strict';
const contract = require('../contract.json');
const { checkCard, corpusFrom } = require('./check');
/** run({ card, brief, min? }, { judge? }) -> card + check. judge defaults to JEV; unavailable means checked:false. */
const run = ({ card, brief, min }, deps = {}) => checkCard(card, brief, { min, ...(deps.judge ? { judge: deps.judge } : {}) });
module.exports = { contract, run, checkCard, corpusFrom };
