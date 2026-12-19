'use strict';
const contract = require('../contract.json');
const glue = require('./glue');
const strategyIntel = require('./strategy-intel');
/** run({ results: { identity, pain, solution? }, input: { brief?, sdr? } }) -> { chosen, all, uncacheable } | null, as Engage's strategy agent returns it. */
const run = async ({ results, input }) => glue.run({ results: results || {}, input: input || {} });
module.exports = { contract, run, strategyIntel };
