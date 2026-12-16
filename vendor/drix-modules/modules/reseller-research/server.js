'use strict';
const { serve } = require('@drix/contract');
const mod = require('./src');
const { callLLM } = require('@drix/llm');
const { tdeRetriever } = require('@drix/tde');
const { fetchAndStrip } = require('@drix/fetch');
serve(mod, { deps: () => ({ callLLM, retrieve: tdeRetriever(), fetchAndStrip }) });
