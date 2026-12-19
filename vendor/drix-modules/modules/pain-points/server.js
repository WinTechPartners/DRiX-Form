'use strict';
const { serve } = require('@drix/contract');
// No injected LLM: the lifted Engage code calls the Brain client itself, exactly as Engage does.
serve(require('./src'));
