'use strict';
const { serve } = require('@drix/contract');
const mod = require('./src');
const { callLLM, callLLMText } = require('@drix/llm');
// Storage: Postgres when DATABASE_URL is set (Engage's sdr_practice table), otherwise in memory.
let practiceStore = mod.memoryPracticeStore();
if (process.env.DATABASE_URL) { try { const { Pool } = require('pg'); practiceStore = mod.pgPracticeStore(new Pool({ connectionString: process.env.DATABASE_URL })); } catch (e) { console.warn('[chat-bot] pg unavailable, using memory store'); } }
serve(mod, { deps: () => ({ callLLM, complete: callLLMText, practiceStore }) });
