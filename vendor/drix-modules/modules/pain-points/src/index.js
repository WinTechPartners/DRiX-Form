'use strict';
const contract = require('../contract.json');
const glue = require('./glue');
const painIntel = require('./pain-intel');
/** run({ results: { identity, solution?, sources? }, input: { industry? } }) -> exactly what Engage's pain agent returns. */
const run = async ({ results, input }) => glue.run({ results: results || {}, input: input || {} });
module.exports = { contract, run, ...glue, painIntel };
