// llm.js — OpenRouter client returning parsed JSON.
//
// @drix/llm: the one OpenRouter client. Modules never import it; they are handed
// callLLM, so tests and other providers swap in freely. Mirrors the behaviour of DRiX-Leads' callLLM (server.js): JSON
// response format, retries, fence stripping, and salvage of truncated JSON.
//
// Every prompt in this repo pins its own JSON shape, because nothing here
// enforces a schema — same convention as the QC agents in Leads.

'use strict';


// Read at call time, not frozen at module load. A key or a model swapped in the
// environment takes effect on the next call instead of the next restart, which
// is also what makes the budget behaviour testable without a live account.
const keys = require('@drix/keys');
const chatEndpoint = () => keys.endpoint('openrouter', '/v1/chat/completions');
const apiKey = () => (chatEndpoint().configured ? 'configured' : '');
const modelId = () => process.env.OPENROUTER_MODEL_ID || 'anthropic/claude-sonnet-4.5';

// Close unbalanced braces/brackets on a truncated response so a long card is
// recoverable instead of being thrown away.
function salvageJSON(text) {
  let depth = 0, inStr = false, esc = false;
  const stack = [];
  for (const ch of text) {
    if (esc) { esc = false; continue; }
    if (ch === '\\') { esc = true; continue; }
    if (ch === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (ch === '{' || ch === '[') { stack.push(ch); depth++; }
    else if (ch === '}' || ch === ']') { stack.pop(); depth--; }
  }
  if (depth <= 0) return null;
  let repaired = text.replace(/,\s*$/, '');
  if (inStr) repaired += '"';
  while (stack.length) repaired += stack.pop() === '{' ? '}' : ']';
  try { return JSON.parse(repaired); } catch { return null; }
}

/**
 * @param systemPrompt the pinned-shape prompt
 * @param userContent  JSON payload as a string
 * @returns parsed JSON object
 */
async function callLLM(systemPrompt, userContent, { maxTokens = 4000, temperature = 0.3, retries = 1, modelOverride = null, transformPrompt = null } = {}) {
  // A product may adapt the system prompt (Channel faces the partner, not the
  // buyer); the library itself knows nothing about products.
  if (transformPrompt) systemPrompt = transformPrompt(systemPrompt);
  // Reassigned by the empty-response path below, which is why it is not a const.
  let retriedForRoom = false;
  if (!apiKey()) throw new Error('OPENROUTER_API_KEY not configured (or set KEYPROXY_URL and KEYPROXY_TOKEN)');
  const model = modelOverride || modelId();

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch(chatEndpoint().url, {
        method: 'POST',
        // A HANG HERE HANGS THE WHOLE BUILD.
        //
        // Node's fetch has NO default timeout. This call had no signal, so a
        // stalled request never settled: the agent never returned, the wave
        // scheduler never advanced, and the job sat "running" with nothing to
        // show and no error to report. That is not a slow build, it is a build
        // that never ends, and it is why a sequence could be waited on for as
        // long as anyone was willing to wait.
        //
        // The ceiling is generous because these are real generations, some of
        // them 9k tokens, and cutting a working call off would be worse than
        // the wait. It is a backstop against a dead socket, not a latency
        // budget. A timeout throws AbortError, which the retry below treats
        // like any other failure, so one stalled attempt costs a retry rather
        // than the build.
        signal: AbortSignal.timeout(Number(process.env.LLM_TIMEOUT_MS || 180000)),
        headers: {
          ...chatEndpoint().headers,
          'Content-Type': 'application/json',
          'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
          'X-Title': 'DRiX',
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userContent },
          ],
          response_format: { type: 'json_object' },
          temperature,
          // A reasoning model spends tokens thinking before it writes anything,
          // and that thinking is billed against the SAME max_tokens budget as
          // the answer. The card had a 3000 cap, glm-5.2 used all of it on
          // reasoning, and the response came back finish_reason "length" with
          // an EMPTY content field. Every layer then did the right thing with
          // nothing: no content, no salvage, no card.
          //
          // So the budget is split explicitly. Reasoning gets a bounded share
          // and the answer is guaranteed the rest, rather than the two
          // competing for one pool that thinking always wins.
          reasoning: { max_tokens: Math.min(2000, Math.floor(maxTokens * 0.3)) },
          max_tokens: maxTokens,
        }),
      });

      if (!response.ok) {
        const err = await response.text();
        console.error(`[llm] HTTP ${response.status} (attempt ${attempt + 1}/${retries + 1}): ${err.slice(0, 300)}`);
        if (attempt < retries) { await new Promise(r => setTimeout(r, 2000)); continue; }
        throw new Error(`LLM ${response.status}: ${err.slice(0, 300)}`);
      }

      const data = await response.json();
      const content = data?.choices?.[0]?.message?.content;
      const finishReason = data?.choices?.[0]?.finish_reason;

      if (!content) {
        // Empty WITH finish_reason "length" is not the same failure as empty
        // for any other reason. It means the budget ran out before the answer
        // started, so retrying at the same size just buys the same silence.
        // Retry once with real room instead, and say what happened: this cost
        // a Bank OZK call card and reported itself as "returned nothing usable".
        if (finishReason === 'length' && !retriedForRoom) {
          retriedForRoom = true;
          maxTokens = Math.min(Math.max(maxTokens * 3, 8000), 32000);
          console.warn(`[llm] Budget was spent before any answer was written (reasoning model). `
            + `Retrying with max_tokens=${maxTokens}.`);
          // Not a failed attempt, a wrong budget. Do not spend the caller's
          // retries correcting our own arithmetic.
          attempt -= 1;
          continue;
        }
        if (attempt < retries) { await new Promise(r => setTimeout(r, 1500)); continue; }
        throw new Error(`Empty LLM response (finish_reason: ${finishReason || 'unknown'})`);
      }
      if (finishReason === 'length') {
        console.warn(`[llm] Response truncated (content_len=${content.length}) — will attempt salvage if parse fails`);
      }

      const cleaned = content.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
      try {
        return JSON.parse(cleaned);
      } catch (parseErr) {
        const salvaged = salvageJSON(cleaned);
        if (salvaged) {
          console.log('[llm] Salvaged truncated JSON');
          return salvaged;
        }
        console.error(`[llm] JSON parse failed: ${parseErr.message} — raw: ${cleaned.slice(0, 300)}`);
        if (attempt < retries) { await new Promise(r => setTimeout(r, 1500)); continue; }
        throw new Error(`Invalid JSON from LLM: ${parseErr.message}`);
      }
    } catch (err) {
      if (attempt < retries && !/Invalid JSON|Empty LLM|LLM \d/.test(err.message)) {
        console.warn(`[llm] Attempt ${attempt + 1} failed: ${err.message} — retrying…`);
        await new Promise(r => setTimeout(r, 2000));
        continue;
      }
      throw err;
    }
  }
  throw new Error('LLM call exhausted retries');
}

function isConfigured() {
  return Boolean(apiKey());
}

// Plain-text variant for conversational features: takes a messages array, returns the raw string.
async function callLLMText(messages, { maxTokens = 2000, temperature = 0.5, retries = 1, modelOverride = null } = {}) {
  if (!apiKey()) throw new Error('OPENROUTER_API_KEY not configured (or set KEYPROXY_URL and KEYPROXY_TOKEN)');
  const model = modelOverride || (process.env.OPENROUTER_MODEL_ID || 'anthropic/claude-sonnet-4.5');
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch(chatEndpoint().url, {
        method: 'POST',
        headers: {
          ...chatEndpoint().headers,
          'Content-Type': 'application/json',
          'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
          'X-Title': 'DRiX'
        },
        body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens })
      });
      if (!response.ok) {
        const err = await response.text();
        console.error(`[callLLMText] HTTP ${response.status} (attempt ${attempt + 1}/${retries + 1}, model=${model}): ${err.slice(0, 300)}`);
        if (attempt < retries) { await new Promise(r => setTimeout(r, 2000)); continue; }
        throw new Error(`LLM ${response.status}: ${err.slice(0, 300)}`);
      }
      const data = await response.json();
      const content = data?.choices?.[0]?.message?.content;
      const finishReason = data?.choices?.[0]?.finish_reason;
      if (!content) {
        if (attempt < retries) { await new Promise(r => setTimeout(r, 1500)); continue; }
        throw new Error(`Empty LLM response (finish_reason: ${finishReason || 'unknown'})`);
      }
      return content;
    } catch (err) {
      if (attempt < retries && !err.message.includes('LLM ')) {
        console.warn(`[callLLMText] Attempt ${attempt + 1} failed: ${err.message} — retrying…`);
        await new Promise(r => setTimeout(r, 2000));
        continue;
      }
      throw err;
    }
  }
}

module.exports = { callLLM, callLLMText, salvageJSON, isConfigured };
