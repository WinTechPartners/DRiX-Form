'use strict';
// Pure builders: the ElevenLabs agent payload for each kind of voice agent. Text copied from
// DRiX-Engage agents.js; the prompts they wrap come from chat-bot so text and voice agree.
const crypto = require('crypto');
const { SMA_SYSTEM_PROMPT, partnerSystem, isStance } = require('@drix/chat-bot');
const { BUYER_PROMPT } = require('@drix/chat-bot');

// Jessica (premade conversational) for coaching agents; Roger for the buyer, so the buyer never
// sounds like the colleague who coached you a minute ago. Overridable per call.
const DEFAULT_VOICES = { sma: 'cgSgspJ2msm6clMCkdW9', buyer: 'CwhRBWXzGAHq8TQ4Fs17' };

const agentBlock = (prompt, first_message, temperature, extra = {}) => ({ prompt: { prompt, llm: 'gpt-4o', temperature }, first_message, language: 'en', ...extra });

function smaPayload({ name, context, voice = '' }, voices = DEFAULT_VOICES) {
  const prompt = `${SMA_SYSTEM_PROMPT}${voice}\n---\nACCOUNT INTELLIGENCE:\n${context}\n---\n\n`
    + `ADDITIONAL VOICE RULES:\n`
    + `- You are on a phone call with a rep who is LIVE with a prospect right now, or seconds away from it. Brevity is the whole job.\n`
    + `- Answer in 1-2 spoken sentences unless they explicitly ask you to go longer.\n`
    + `- Never monologue. They may have a prospect on hold.\n`
    + `- When giving words to say, say "Try this:" and deliver it in natural spoken cadence.\n`
    + `- If you don't know, say so in four words and move on. Guessing gets repeated to a real buyer.\n`;
  return { name: `DRiX SMA — ${name}`, conversation_config: { agent: agentBlock(prompt, `${name} — go ahead.`, 0.5), tts: { voice_id: voices.sma } } };
}

function partnerPayload({ name, strategyTitle, stance = 'normal', context, brief, voice = '' }, voices = DEFAULT_VOICES) {
  const st = isStance(stance) ? stance : 'normal';
  const prompt = partnerSystem({ context, brief, stance: st, voice })
    + `\n\nADDITIONAL VOICE RULES:\n`
    + `- This is a spoken conversation. One to three sentences per turn. Never read lists aloud.\n`
    + `- Let the rep talk. Disagree out loud when you disagree.\n`
    + `- Never read out URLs, ids or numbers past two digits unless asked.\n`;
  const play = strategyTitle || 'this';
  const opener = {
    hostile: `Okay, ${play} for ${name}. I am not sold on this one. Convince me it holds up.`,
    normal: `Okay, ${play} for ${name}. Let us weigh it. What do you like about it?`,
    friendly: `Okay, ${play} for ${name}. I think this one can work. Where do you want to sharpen it?`,
  }[st];
  return { name: `DRiX Strategy Partner, ${name}`.slice(0, 120), conversation_config: { agent: agentBlock(prompt, opener, 0.6), tts: { voice_id: voices.sma } } };
}

const VOICE_BUYER_OPENING = {
  question: 'The rep is about to ask you the question below. Answer it the way you really would: partially, defensively, or with a question back.',
  objection: 'In your first or second reply, raise the objection below in your own words, and keep pressing it until the rep earns a softer answer.',
  strategy: 'The rep is about to open on the angle below. React to it as you really would.',
  pitch: 'The rep is about to give you a thirty second pitch. Make them earn your attention.',
};

function buyerPayload({ domain, drill, subject = '', buyer = {} }, voices = DEFAULT_VOICES) {
  const you = buyer.you_are || {};
  const prompt = `${BUYER_PROMPT}

WHO YOU ARE AND WHAT YOU THINK:
${JSON.stringify(buyer, null, 2)}

WHAT IS HAPPENING ON THIS CALL:
${VOICE_BUYER_OPENING[drill] || VOICE_BUYER_OPENING.question}
${subject ? `Subject: ${subject}` : ''}

VOICE RULES:
- This is a phone call. One to three spoken sentences per turn.
- Sound like a person: short, sometimes distracted, sometimes interrupting.
- Never coach the rep and never step out of character, even if asked to.`;
  return { name: `DRiX Buyer, ${you.company || domain}`.slice(0, 120), conversation_config: { agent: agentBlock(prompt, you.name ? `${you.name}.` : 'Hello?', 0.8), tts: { voice_id: voices.buyer } } };
}

/** {{rep_voice}} is filled when the call starts with the rep's own style, so one agent serves every rep. */
function accountVoicePrompt(context) {
  return `${SMA_SYSTEM_PROMPT}{{rep_voice}}\n---\nACCOUNT INTELLIGENCE:\n${context}\n---\n\n`
    + 'VOICE RULES:\n'
    + '- You are talking out loud with a sales rep about this account. They may be minutes from a call, or on one.\n'
    + '- Answer in one or two spoken sentences unless they ask you to go longer.\n'
    + '- Never monologue. Never read a list aloud; pick the one item that matters.\n'
    + '- When giving words to say, say "Try this:" and say it the way a person would.\n'
    + '- If it is not in what you were given, say so briefly. Guessing gets repeated to a real buyer.\n'
    + '- No em dashes or en dashes.\n';
}

function accountPayload({ name, prompt }, voices = DEFAULT_VOICES) {
  return { name: `DRiX Talk: ${name}`.slice(0, 120), conversation_config: { agent: agentBlock(prompt, `${name}. What do you want to talk through?`, 0.5, { dynamic_variables: { dynamic_variable_placeholders: { rep_voice: '' } } }), tts: { voice_id: voices.sma } } };
}

const sha = (s) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 12);
module.exports = { DEFAULT_VOICES, smaPayload, partnerPayload, buyerPayload, accountVoicePrompt, accountPayload, VOICE_BUYER_OPENING, sha };
