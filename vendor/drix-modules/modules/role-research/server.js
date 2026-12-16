// Deploy this module alone: node server.js. Deps (LLM, TDE retrieval, store) are
// wired here and nowhere else; the module itself imports none of them.
'use strict';
const { serve } = require('@drix/contract');
const mod = require('./src');
const { callLLM } = require('@drix/llm');
const { tdeRetriever } = require('@drix/tde');
serve(mod, { deps: () => ({ callLLM, retrieve: tdeRetriever() }) });
