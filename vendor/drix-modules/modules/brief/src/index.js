'use strict';
// Pure function, no deps. Direction of the thin-layer rule is an open choice:
// 'down' (default, being tried) or 'up'. See weights.js.
const { effectiveWeights, allocate, LAYER_ORDER, BASE_WEIGHTS, DEFAULT_DIRECTION } = require('./weights');
const contract = require('../contract.json');

function assemble({ cards = {}, strategyCount = 5, direction } = {}) {
  const usable = Object.fromEntries(LAYER_ORDER.map((l) => [l, cards[l]?.status === 'ok']));
  const weights = effectiveWeights(usable, BASE_WEIGHTS, direction || DEFAULT_DIRECTION);
  return { usable, weights, strategy_mix: allocate(strategyCount, weights), thin: Object.keys(cards).filter((l) => cards[l]?.status !== 'ok'), missing: LAYER_ORDER.filter((l) => !cards[l]) };
}
const run = async (input) => assemble(input);
module.exports = { contract, run, assemble, effectiveWeights, allocate };
