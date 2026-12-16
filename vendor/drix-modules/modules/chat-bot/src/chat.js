'use strict';
// The text bot: same knowledge as the voice agent, typed question, fast answer.
// The model call is an injected adapter: complete(messages, {maxTokens, temperature}) -> string.
// Default is @drix/llm callLLMText (OpenRouter). Ported from Engage agents.js chat() and discussStrategy().
const { scrubString } = require('@drix/sanitize');
const { SMA_SYSTEM_PROMPT, partnerSystem } = require('./prompts');

const defaultComplete = (...a) => require('@drix/llm').callLLMText(...a);
const lastTurns = (history) => {
  const out = [];
  for (const h of (Array.isArray(history) ? history : []).slice(-20)) {
    if (h && (h.role === 'user' || h.role === 'assistant') && h.content) out.push({ role: h.role, content: String(h.content) });
  }
  return out;
};

/** Answer a rep's question about the account. Plain text out. */
async function chat({ context, message, history = [], voice = '' }, { complete = defaultComplete } = {}) {
  const messages = [{ role: 'system', content: `${SMA_SYSTEM_PROMPT}${voice}\n---\nACCOUNT INTELLIGENCE:\n${context}\n---` }, ...lastTurns(history), { role: 'user', content: message }];
  return (await complete(messages, { maxTokens: 1200, temperature: 0.5 })) || '';
}

/** Strategy partner. An empty message asks for the partner's opening read. Dashes scrubbed per paragraph. */
async function discussStrategy({ context, brief, stance = 'normal', message = '', history = [], voice = '' }, { complete = defaultComplete } = {}) {
  const messages = [
    { role: 'system', content: partnerSystem({ context, brief, stance, voice }) },
    ...lastTurns(history),
    { role: 'user', content: String(message || '').trim() || 'Give me your honest first read on this. Does it hold up? Keep it to a few sentences and end with the question you most want answered.' },
  ];
  const text = await complete(messages, { maxTokens: 700, temperature: 0.6 });
  return String(text || '').split(/\n{2,}/).map(scrubString).filter(Boolean).join('\n\n');
}

module.exports = { chat, discussStrategy };
