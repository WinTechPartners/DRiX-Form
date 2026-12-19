'use strict';
const { serve } = require('@drix/contract');
const { callLLM } = require('@drix/llm');
serve(require('./src'), { deps: () => ({ callLLM }) });
