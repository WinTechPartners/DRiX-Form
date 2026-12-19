'use strict';
const contract = require('../contract.json');
// role-profile caches through Engage's own agent archive, as it does in Engage.
require('@drix/role-research/src/agent-cache').setStore(require('./agent-cache'));
const hydrate = require('./hydrate');
/** run({ input }) -> hydrate(input), exactly Engage's build. */
const run = async ({ input, ...rest }) => hydrate.hydrate(input || rest);
module.exports = { contract, run, ...hydrate };
