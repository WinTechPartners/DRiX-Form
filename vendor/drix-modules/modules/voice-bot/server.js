'use strict';
const { serve } = require('@drix/contract');
const mod = require('./src');
// One store for the life of the process; swap for a table-backed store with the same four calls to persist across deploys.
const agentStore = mod.memoryAgentStore();
serve(mod, { deps: () => ({ elevenlabs: mod.httpElevenLabs(), agentStore }) });
