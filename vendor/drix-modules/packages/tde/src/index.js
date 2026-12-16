// @drix/tde: retrieve atoms from a TDE collection; warm a segment collection
// (industry, sub-industry, role) by search + ingest. No prompts.
'use strict';
module.exports = { ...require('./retrieve'), ...require('./warm'), ...require('./results') };
