'use strict';
// Stands in for require('drix-brain') in hydrate.js, which reads brain.painIntel and brain.strategyIntel.
module.exports = {
  painIntel: require('@drix/pain-points/src/pain-intel'),
  strategyIntel: require('@drix/strategy/src/strategy-intel'),
  discoveryIntel: require('@drix/question-blocks/src/discovery-intel'),
};
