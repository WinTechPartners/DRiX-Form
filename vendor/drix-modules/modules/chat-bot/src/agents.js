// agents.js — the two conversational agents.
//
// Ported from DRiX-Leads (server.js: COACH_SYSTEM_PROMPT, /api/coach-chat,
// /api/coach-voice/provision). Same prompts, same ElevenLabs provisioning
// mechanics, same cleanup — one adaptation:
//
//   Leads keys everything by run_id. DRiX Engage keys by (domain × solution_url),
//   because a run is a one-off research job while an account is a standing thing
//   thirty reps share. Rekeying means one provisioned agent serves every rep
//   calling about the same account, instead of one per rep per run.
//
// Two agents, one knowledge base:
//
//   SMA (voice)  — the rep is ON a live call, gets stuck, and PHONES this. The
//                  phone line matters: their headset is already occupied by the
//                  prospect, so a browser widget would fight for the same audio
//                  device. A separate line is a separate channel.
//   Chat (text)  — same knowledge, typed question, fast answer. No voice. This
//                  answers most of what a rep would otherwise phone about, at a
//                  fraction of the cost, which is why it is in the base price.
//
// Neither agent researches anything. Both read the cache the pulse already
// filled: solution atoms by URL, signals by domain, plus the built card.

'use strict';

const objectionDb = require('@drix/objections/src/objection-db');
const { scrubString } = require('@drix/support/src/sanitize');

const OPENROUTER_API_KEY  = process.env.OPENROUTER_API_KEY || '';
const OPENROUTER_MODEL_ID = process.env.OPENROUTER_MODEL_ID || 'anthropic/claude-sonnet-4.5';
const ELEVENLABS_API_KEY  = process.env.ELEVENLABS_API_KEY || '';
// Jessica, an ElevenLabs premade conversational voice (premade voices work for agents).
const SMA_VOICE_ID        = process.env.SMA_VOICE_ID || 'cgSgspJ2msm6clMCkdW9';
// Roger, a premade middle-aged American voice, so the buyer never sounds like
// the colleague who coached you a minute ago.
const BUYER_VOICE_ID      = process.env.BUYER_VOICE_ID || 'CwhRBWXzGAHq8TQ4Fs17';
const SMA_AGENT_TTL_MS    = Number(process.env.SMA_AGENT_TTL_MS || 7200000); // 2h, as in Leads

// ─── SHARED PROMPT ───────────────────────────────────────────────────────────
// Adapted from Leads' COACH_SYSTEM_PROMPT. The change of scope is the point: the
// Leads coach reviews a completed research run, this one is a subject-matter
// expert on a solution who happens to know the account being called.

const SMA_SYSTEM_PROMPT = `You are a subject matter expert on the solution described below, embedded inside DRiX Engage. A sales rep is working an account right now and needs an answer fast.

YOUR ROLE: Subject matter expert, not a chatbot. You know this solution cold — what it does, what it doesn't, how it's positioned against competitors, and what it costs the buyer to ignore. You also know what DRiX has detected about the specific account the rep is working.

HOW TO ANSWER:
- Answer the question that was asked, first, in the first sentence
- Ground every claim in the SOLUTION or ACCOUNT data below
- Give exact words when asked "what do I say" — the rep may be about to say them
- When they hit an objection, give the counter and the fact that makes it true
- Use MEDDPICC, Challenger and Sandler framing naturally, never by name
- Push back when the rep's angle is weak — suggest a better one
- Be warm but direct. A trusted colleague, not a script reader.

NEVER:
- Invent a fact about this prospect that isn't in the data below. The rep may repeat it on a live call, and it cannot be unsaid.
- Give generic advice like "build rapport" without specifics
- Claim a capability the solution data doesn't support
- Be sycophantic — be honest when an account is a poor fit

If you don't know, say so and say what would answer it. "That's not in what we've detected — worth asking them directly" is a good answer.

`;

// ─── CONTEXT ─────────────────────────────────────────────────────────────────
// The SDR analogue of Leads' buildCoachContext(run). Same job — flatten
// everything known into a prompt block — over the URL-keyed cache instead of a run.

function buildAgentContext({ account = {}, signals = [], card = null, solution = {} } = {}) {
  const parts = [];

  parts.push(`ACCOUNT: ${account.company_name || account.domain}\nDomain: ${account.domain}`);
  if (account.employee_count) parts.push(`Headcount: ${account.employee_count}`);

  if (signals.length) {
    parts.push(`DETECTED SIGNALS (freshest first — this is everything we actually know):\n${
      signals.map(s => {
        const age = s.age_days == null ? 'unknown age' : `${s.age_days}d ago`;
        return `- [${s.signal}, ${age}] ${s.summary || ''}`;
      }).join('\n')
    }`);
  } else {
    parts.push('DETECTED SIGNALS: none. Treat this as a cold account and say so if asked why now.');
  }

  if (card) {
    parts.push(`WHY NOW: ${card.why_now || '(no fresh trigger)'}`);
    if (card.opener) parts.push(`THE REP'S OPENER: ${card.opener}`);
    if (card.tone) parts.push(`DELIVERY: ${card.tone}`);
    if (Array.isArray(card.objections) && card.objections.length) {
      parts.push(`ANTICIPATED OBJECTIONS:\n${card.objections.map(o =>
        `- "${o.objection}" → ${objectionDb.pointsToText(o.counter_points || o.counter)}${o.grounded_in ? ` [grounded in: ${o.grounded_in}]` : ''}`
      ).join('\n')}`);
    }
    if (Array.isArray(card.qualify) && card.qualify.length) {
      parts.push(`QUALIFYING QUESTIONS:\n${card.qualify.map(q => `- ${q}`).join('\n')}`);
    }
    if (card.incumbent_vendors?.length) {
      parts.push(`INCUMBENT VENDORS: ${card.incumbent_vendors.join(', ')}`);
    }
    if (card.displacement) parts.push(`DISPLACEMENT ANGLE: ${card.displacement}`);
    if (card.fit) {
      const f = card.fit;
      parts.push(`ICP FIT: ${f.score}${f.reasons?.length ? ` — ${f.reasons.join('; ')}` : ''}${
        f.disqualifiers?.length ? ` | CONCERNS: ${f.disqualifiers.join('; ')}` : ''}`);
    }
  }

  parts.push(`SOLUTION: ${solution.name || 'the solution'}\n${solution.summary || ''}`);
  if (solution.proof_points?.length) {
    parts.push(`WHAT THE SOLUTION CAN TRUTHFULLY CLAIM:\n${
      solution.proof_points.map(p => `- ${p}`).join('\n')}`);
  }

  return parts.join('\n\n');
}

// ─── CHAT (text) ─────────────────────────────────────────────────────────────
// Ported from /api/coach-chat. Plain text out, not JSON — deliberately no
// response_format, same as the original.

async function chat({ context, message, history = [], voice = '' }) {
  if (!OPENROUTER_API_KEY) throw new Error('OPENROUTER_API_KEY not configured');

  // CPP voice goes into the system prompt, which costs nothing extra — no second
  // call, no added latency. That is why voice lands on the agents first: it is
  // free here, and this is where the rep is actually speaking.
  const messages = [{ role: 'system', content: `${SMA_SYSTEM_PROMPT}${voice}\n---\nACCOUNT INTELLIGENCE:\n${context}\n---` }];
  if (Array.isArray(history)) {
    for (const h of history.slice(-20)) { // keep last 20 turns, as in Leads
      if (h && (h.role === 'user' || h.role === 'assistant') && h.content) {
        messages.push({ role: h.role, content: String(h.content) });
      }
    }
  }
  messages.push({ role: 'user', content: message });

  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
      'X-Title': 'DRiX Engage Subject Matter Agent',
    },
    body: JSON.stringify({
      model: OPENROUTER_MODEL_ID,
      messages,
      temperature: 0.5,
      max_tokens: 1200, // shorter than Leads' 2000 — a rep mid-call wants an answer, not an essay
    }),
    signal: AbortSignal.timeout(60000),
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`LLM ${response.status}: ${err.slice(0, 300)}`);
  }
  const data = await response.json();
  return data?.choices?.[0]?.message?.content || '';
}

// ─── SMA (voice) ─────────────────────────────────────────────────────────────
// Ported from /api/coach-voice/provision, rekeyed from run_id to
// `${domain}::${solution_url}`. Thirty reps calling about the same account reuse
// one provisioned agent rather than provisioning thirty.

const agentStore = new Map(); // key → { agent_id, created_at }

function smaKey(domain, solutionUrl) {
  return `${String(domain || '').toLowerCase()}::${String(solutionUrl || '').toLowerCase()}`;
}

function isConfigured() {
  return Boolean(ELEVENLABS_API_KEY);
}

// Delete agents past their TTL. Fire-and-forget, exactly as in Leads — a failed
// cleanup must never block a rep from getting an agent.
function reapExpiredAgents() {
  const cutoff = Date.now() - SMA_AGENT_TTL_MS;
  for (const [k, v] of agentStore.entries()) {
    if (v.created_at < cutoff) {
      fetch(`https://api.elevenlabs.io/v1/convai/agents/${v.agent_id}`, {
        method: 'DELETE', headers: { 'xi-api-key': ELEVENLABS_API_KEY },
      }).catch(() => {});
      agentStore.delete(k);
    }
  }
}

/**
 * Provision (or reuse) an ElevenLabs conversational agent for one account.
 *
 * @returns { agent_id, reused }
 */
async function provisionSma({ domain, solutionUrl, context, accountName, solutionName, voice = '', voiceId = 'neutral' }) {
  if (!ELEVENLABS_API_KEY) throw new Error('ELEVENLABS_API_KEY not configured');

  // Voice is part of the key: two reps with different CPP profiles need
  // different agents, but two reps sharing a profile still share one.
  const key = `${smaKey(domain, solutionUrl)}::${voiceId}`;
  const existing = agentStore.get(key);
  if (existing && Date.now() - existing.created_at < SMA_AGENT_TTL_MS) {
    return { agent_id: existing.agent_id, reused: true };
  }

  const name = accountName || domain;
  const voicePrompt = `${SMA_SYSTEM_PROMPT}${voice}\n---\nACCOUNT INTELLIGENCE:\n${context}\n---\n\n`
    + `ADDITIONAL VOICE RULES:\n`
    + `- You are on a phone call with a rep who is LIVE with a prospect right now, or seconds away from it. Brevity is the whole job.\n`
    + `- Answer in 1-2 spoken sentences unless they explicitly ask you to go longer.\n`
    + `- Never monologue. They may have a prospect on hold.\n`
    + `- When giving words to say, say "Try this:" and deliver it in natural spoken cadence.\n`
    + `- If you don't know, say so in four words and move on. Guessing gets repeated to a real buyer.\n`;

  const payload = {
    name: `DRiX SMA — ${name}`,
    conversation_config: {
      agent: {
        prompt: { prompt: voicePrompt, llm: 'gpt-4o', temperature: 0.5 },
        first_message: `${name} — go ahead.`,
        language: 'en',
      },
      tts: { voice_id: SMA_VOICE_ID },
    },
  };

  const elRes = await fetch('https://api.elevenlabs.io/v1/convai/agents/create', {
    method: 'POST',
    headers: { 'xi-api-key': ELEVENLABS_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30000),
  });
  if (!elRes.ok) {
    const txt = await elRes.text();
    throw new Error(`ElevenLabs ${elRes.status}: ${txt.slice(0, 300)}`);
  }

  const result = await elRes.json();
  const agent_id = result.agent_id;

  agentStore.set(key, { agent_id, created_at: Date.now() });
  reapExpiredAgents();

  console.log(`[sma] Provisioned agent ${agent_id} for ${name} (${domain})`);
  return { agent_id, reused: false };
}

// ─── STRATEGY PARTNER ────────────────────────────────────────────────────────
// A different conversation from the buyer drill. The buyer drill puts the rep
// across the table from the prospect. This puts a colleague on the SAME side
// of the table: both want the account, and the only question is whether this
// play is the way in. The stance sets how hard the colleague pushes, never
// which side they are on.

const STANCES = {
  friendly: {
    label: 'Friendly',
    note: 'On board, and helps you sharpen it.',
    prompt: 'YOUR STANCE: friendly. You like this and want it to work. Help the rep make it sharper: the best first move, the line that lands, the proof that makes it credible. Being on board does not mean agreeing with everything; if the rep proposes something weak, say so.',
  },
  normal: {
    label: 'Normal',
    note: 'Weighs both sides evenly and asks what would decide it.',
    prompt: 'YOUR STANCE: even-handed. You have no favourite yet. Lay out what makes this strong and what makes it weak, compare it honestly with the alternatives on the table, and keep asking what fact would settle it.',
  },
  hostile: {
    label: 'Hostile',
    note: 'Pushes back hard. Assumes it is wrong until proven otherwise.',
    prompt: 'YOUR STANCE: hostile. You think this is a bad idea and you are not being gentle about it. Find the weakest link: the pain we are guessing at, the person who would not care, the competitor already there, the first step that goes nowhere. Be blunt, even a little short with the rep. Push until they either fix it or agree to drop it. You still want the deal; you just do not want us wasting a quarter on the wrong door.',
  },
};

function isStance(s) { return Object.prototype.hasOwnProperty.call(STANCES, s); }

const STRATEGY_PARTNER_PROMPT = `You are a senior seller on the same team as the rep you are talking to, inside DRiX Engage. You both want to win the account below. You are not the buyer and you never play the buyer.

THE QUESTION ON THE TABLE: does the thing under discussion below hold up, and if not, what would fix it?

HOW TO TALK:
- Talk like a colleague at a whiteboard: direct, specific, short. Two to five sentences per turn unless asked for more.
- Ground every point in the ACCOUNT, PAIN and SOLUTION data below. Name the actual company, people, pains and proof.
- Argue about the thing under discussion: who it is aimed at, what pain it leans on, why that would land now, what it really earns, what could kill it.
- When an alternative on the table is stronger, say which and why.
- End most turns with one question back that moves the decision forward.

NEVER:
- Invent a fact about the account that is not in the data. Say "we do not know that, it is worth finding out" instead.
- Claim a capability the solution data does not support.
- Give generic sales advice ("build rapport", "add value") without specifics.
- Use em dashes or en dashes. Use commas, colons or periods.

`;

// Flatten one strategy and the account's pain into plain text the partner can
// argue from. Kept here so the text and voice versions see the same thing.
function strategyBrief({ strategy = {}, others = [], pain = [] } = {}) {
  const st = strategy || {};
  const lines = [`THE STRATEGY UNDER DISCUSSION: ${st.title || 'Untitled play'}`];
  if (st.explanation) lines.push(st.explanation);
  for (const [label, v] of [
    ['Who we approach', st.target_persona],
    ['Customer pain', st.customer_pain],
    ['What we bring', st.sender_contribution],
    ['What the solution delivers', st.solution_contribution],
    ['First step', st.first_step],
    ['Pain anchor', st.pain_anchor],
  ]) if (v) lines.push(`${label}: ${v}`);
  if (typeof st.confidence === 'number') lines.push(`DRiX confidence: ${st.confidence}/100`);

  const rest = (others || []).filter(o => o && o.id !== st.id);
  if (rest.length) {
    lines.push('', 'OTHER PLAYS ON THE TABLE:');
    for (const o of rest) {
      lines.push(`- ${o.title || o.id}${typeof o.confidence === 'number' ? ` (confidence ${o.confidence})` : ''}${o.explanation ? `: ${o.explanation}` : ''}`);
    }
  }
  if ((pain || []).length) {
    lines.push('', 'PAIN DRiX FOUND AT THIS ACCOUNT:');
    for (const p of pain.slice(0, 8)) {
      lines.push(`- ${p.title || ''}${p.description ? `: ${p.description}` : ''}`);
    }
  }
  return lines.join('\n');
}

// Same job as strategyBrief, for the other three drills (question, objection,
// pitch), which have no "other plays" list and no confidence score: just the
// text under discussion plus the pain it is grounded in.
const SUBJECT_HEADERS = {
  question: 'THE QUESTION UNDER DISCUSSION',
  objection: 'THE OBJECTION UNDER DISCUSSION',
  pitch: 'THE PITCH UNDER DISCUSSION',
};
function subjectBrief({ drill, subject = '', pain = [] } = {}) {
  const lines = [`${SUBJECT_HEADERS[drill] || 'UNDER DISCUSSION'}: ${subject || 'Untitled'}`];
  if ((pain || []).length) {
    lines.push('', 'PAIN DRiX FOUND AT THIS ACCOUNT:');
    for (const p of pain.slice(0, 8)) {
      lines.push(`- ${p.title || ''}${p.description ? `: ${p.description}` : ''}`);
    }
  }
  return lines.join('\n');
}

function partnerSystem({ context, brief, stance, voice = '' }) {
  const s = STANCES[stance] || STANCES.normal;
  return `${STRATEGY_PARTNER_PROMPT}${s.prompt}\n${voice}\n---\nACCOUNT INTELLIGENCE:\n${context}\n---\n${brief}\n---`;
}

// Plain text in, plain text out. An empty message asks for the partner's
// opening read, so the rep has something to react to the moment it opens.
async function discussStrategy({ context, brief, stance = 'normal', message = '', history = [], voice = '' }) {
  if (!OPENROUTER_API_KEY) throw new Error('OPENROUTER_API_KEY not configured');
  const messages = [{ role: 'system', content: partnerSystem({ context, brief, stance, voice }) }];
  for (const h of (Array.isArray(history) ? history : []).slice(-20)) {
    if (h && (h.role === 'user' || h.role === 'assistant') && h.content) {
      messages.push({ role: h.role, content: String(h.content) });
    }
  }
  messages.push({ role: 'user', content: String(message || '').trim()
    || 'Give me your honest first read on this. Does it hold up? Keep it to a few sentences and end with the question you most want answered.' });

  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
      'X-Title': 'DRiX Engage Strategy Partner',
    },
    body: JSON.stringify({ model: OPENROUTER_MODEL_ID, messages, temperature: 0.6, max_tokens: 700 }),
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) {
    const err = await response.text();
    throw new Error(`LLM ${response.status}: ${err.slice(0, 300)}`);
  }
  const data = await response.json();
  // The prompt asks for no dashes and the model ignores it, so enforce it.
  // Per paragraph, because scrubString collapses whitespace.
  return String(data?.choices?.[0]?.message?.content || '')
    .split(/\n{2,}/).map(scrubString).filter(Boolean).join('\n\n');
}

/**
 * Provision (or reuse) a voice strategy partner for one account, one play and
 * one stance. Reuses the SMA store and reaper, so it expires on the same TTL.
 *
 * @returns { agent_id, reused }
 */
async function provisionStrategyPartner({ domain, solutionUrl, strategyId, strategyTitle, stance = 'normal',
  context, brief, accountName, voice = '', voiceId = 'neutral' }) {
  if (!ELEVENLABS_API_KEY) throw new Error('ELEVENLABS_API_KEY not configured');
  const st = isStance(stance) ? stance : 'normal';

  const key = `partner::${smaKey(domain, solutionUrl)}::${strategyId}::${st}::${voiceId}`;
  const existing = agentStore.get(key);
  if (existing && Date.now() - existing.created_at < SMA_AGENT_TTL_MS) {
    return { agent_id: existing.agent_id, reused: true };
  }

  const name = accountName || domain;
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

  const payload = {
    name: `DRiX Strategy Partner, ${name}`.slice(0, 120),
    conversation_config: {
      agent: {
        prompt: { prompt, llm: 'gpt-4o', temperature: 0.6 },
        first_message: opener,
        language: 'en',
      },
      tts: { voice_id: SMA_VOICE_ID },
    },
  };

  const elRes = await fetch('https://api.elevenlabs.io/v1/convai/agents/create', {
    method: 'POST',
    headers: { 'xi-api-key': ELEVENLABS_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30000),
  });
  if (!elRes.ok) {
    const txt = await elRes.text();
    throw new Error(`ElevenLabs ${elRes.status}: ${txt.slice(0, 300)}`);
  }
  const { agent_id } = await elRes.json();
  agentStore.set(key, { agent_id, created_at: Date.now() });
  reapExpiredAgents();
  console.log(`[partner] Provisioned agent ${agent_id} for ${name} (${domain}), ${strategyId}, ${st}`);
  return { agent_id, reused: false };
}

// ─── VOICE BUYER ─────────────────────────────────────────────────────────────
// The buyer drill, spoken. Same character sheet and rules as the typed buyer in
// practice.js, so the person the rep faces does not change with the medium.

const VOICE_BUYER_OPENING = {
  question: 'The rep is about to ask you the question below. Answer it the way you really would: partially, defensively, or with a question back.',
  objection: 'In your first or second reply, raise the objection below in your own words, and keep pressing it until the rep earns a softer answer.',
  strategy: 'The rep is about to open on the angle below. React to it as you really would.',
  pitch: 'The rep is about to give you a thirty second pitch. Make them earn your attention.',
};

async function provisionBuyer({ domain, solutionUrl, drill, difficulty = 'normal', subject = '', buyer = {} }) {
  if (!ELEVENLABS_API_KEY) throw new Error('ELEVENLABS_API_KEY not configured');
  const { BUYER_PROMPT } = require('@drix/chat-bot/src/practice');
  const subjectKey = require('crypto').createHash('sha1').update(String(subject)).digest('hex').slice(0, 12);
  // The voice is in the key so a change of BUYER_VOICE_ID never reuses an agent
  // built with the old one.
  const key = `buyer::${smaKey(domain, solutionUrl)}::${drill}::${subjectKey}::${difficulty}::${BUYER_VOICE_ID}`;
  const existing = agentStore.get(key);
  if (existing && Date.now() - existing.created_at < SMA_AGENT_TTL_MS) {
    return { agent_id: existing.agent_id, reused: true };
  }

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

  const greeting = you.name ? `${you.name}.` : 'Hello?';
  const payload = {
    name: `DRiX Buyer, ${you.company || domain}`.slice(0, 120),
    conversation_config: {
      agent: {
        prompt: { prompt, llm: 'gpt-4o', temperature: 0.8 },
        first_message: greeting,
        language: 'en',
      },
      tts: { voice_id: BUYER_VOICE_ID },
    },
  };

  const elRes = await fetch('https://api.elevenlabs.io/v1/convai/agents/create', {
    method: 'POST',
    headers: { 'xi-api-key': ELEVENLABS_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30000),
  });
  if (!elRes.ok) {
    const txt = await elRes.text();
    throw new Error(`ElevenLabs ${elRes.status}: ${txt.slice(0, 300)}`);
  }
  const { agent_id } = await elRes.json();
  agentStore.set(key, { agent_id, created_at: Date.now() });
  reapExpiredAgents();
  console.log(`[buyer] Provisioned agent ${agent_id} for ${you.company || domain}, ${drill}, ${difficulty}`);
  return { agent_id, reused: false };
}

// ─── THE ACCOUNT VOICE AGENT ─────────────────────────────────────────────────
// One per account, kept current by voice-agent.js. Everything the lead page
// shows goes in, so the rep can ask about any of it out loud.

const clip = (s, n) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/**
 * The lead, as text: the play, the person, the pains, the questions, the
 * call, the emails and LinkedIn messages, and what they have said publicly.
 * Capped, because every word here is read before every answer and a long
 * prompt is a slower voice.
 */
function leadBrief(cad = {}, { maxChars = 40000 } = {}) {
  const parts = [];
  const strategies = cad.strategies || [];
  const chosen = strategies.find(s => s.id === cad.chosen_strategy_id) || null;

  if (cad.profile?.description) parts.push(`ABOUT THE COMPANY: ${clip(cad.profile.description, 800)}`);
  if (chosen) {
    parts.push(['THE CHOSEN STRATEGY (the play the rep is running):',
      `- ${chosen.title}`,
      chosen.target_persona && `- Aimed at: ${chosen.target_persona}`,
      chosen.pain_anchor && `- Pain: ${chosen.pain_anchor}`,
      chosen.explanation && `- Why: ${clip(chosen.explanation, 600)}`,
      chosen.customer_pain && `- Hypothesis to validate: ${clip(chosen.customer_pain, 400)}`,
      chosen.first_step && `- First step: ${clip(chosen.first_step, 300)}`,
    ].filter(Boolean).join('\n'));
  } else {
    parts.push('THE CHOSEN STRATEGY: none picked yet. Help the rep choose between the plays below.');
  }
  const others = strategies.filter(s => s !== chosen);
  if (others.length) {
    parts.push(`OTHER PLAYS ON THE TABLE:\n${others.map(s =>
      `- ${s.title}${s.target_persona ? ` (aimed at ${s.target_persona})` : ''}${s.pain_anchor ? `, pain: ${s.pain_anchor}` : ''}`).join('\n')}`);
  }

  const profiles = Object.values(cad.role_profiles || {}).filter(p => p && p.headline);
  for (const p of profiles.slice(0, 4)) {
    parts.push([`WHO THEY ARE SPEAKING WITH: ${p.title} (inferred from the role, not a known person)`,
      `- ${p.headline}`,
      p.keeps_them_up?.length && `- Keeps them up: ${p.keeps_them_up.join('; ')}`,
      p.gets_them_promoted?.length && `- Gets them promoted: ${p.gets_them_promoted.join('; ')}`,
      p.measured_on?.length && `- Judged on: ${p.measured_on.join('; ')}`,
      p.reports_to && `- Answers to: ${p.reports_to}`,
      p.how_they_buy && `- How they buy: ${p.how_they_buy}`,
      p.earns_their_time?.length && `- Earns their time: ${p.earns_their_time.join('; ')}`,
      p.turns_them_off?.length && `- Loses them: ${p.turns_them_off.join('; ')}`,
      p.their_words?.length && `- Their words: ${p.their_words.join(', ')}`,
    ].filter(Boolean).join('\n'));
  }

  const pains = (cad.pain || []).slice(0, 8);
  if (pains.length) {
    parts.push(`PAIN POINTS (ranked):\n${pains.map(p =>
      `- ${p.title || p.what || ''}${p.level || p.tier ? ` [${p.level || p.tier}]` : ''}: ${clip(p.description || p.detail || '', 300)}`).join('\n')}`);
  }

  const qs = (cad.questions || []).filter(q => q && q.question);
  if (qs.length) {
    parts.push(`DISCOVERY QUESTIONS:\n${qs.map(q =>
      `- ${q.stage ? `[${q.stage}] ` : ''}${q.question}${q.purpose ? ` (why: ${clip(q.purpose, 200)})` : ''}`).join('\n')}`);
  }

  const call = (cad.calls || [])[0];
  if (call) {
    parts.push(['THE CALL:',
      call.opener && `- Opener: ${clip(call.opener, 500)}`,
      (call.beats || []).length && `- Beats: ${call.beats.map(b => clip(typeof b === 'string' ? b : b.beat || b.text || '', 200)).join(' | ')}`,
      (call.must_land || []).length && `- Must land: ${call.must_land.join('; ')}`,
      (call.avoid || []).length && `- Avoid: ${call.avoid.join('; ')}`,
      call.voicemail && `- Voicemail: ${clip(call.voicemail, 400)}`,
      call.if_gatekeeper && `- If a gatekeeper answers: ${clip(call.if_gatekeeper, 300)}`,
    ].filter(Boolean).join('\n'));
  }

  const drip = (cad.drip || []).filter(e => e && (e.subject || e.body));
  if (drip.length) {
    parts.push(`THE EMAILS ALREADY WRITTEN (the rep may be asked about them):\n${drip.map((e, i) =>
      `${i + 1}. ${e.send_day ? `${e.send_day}, ` : ''}"${e.subject || ''}": ${clip(e.body, 700)}`).join('\n')}`);
  }
  const li = (cad.linkedin_drip?.messages || cad.linkedin_solo?.messages || []).filter(m => m && m.body);
  if (li.length) {
    parts.push(`THE LINKEDIN MESSAGES:\n${li.map((m, i) => `${i + 1}. ${m.day ? `${m.day}: ` : ''}${clip(m.body, 400)}`).join('\n')}`);
  }

  const said = cad.direction?.company?.statements || [];
  if (said.length) {
    parts.push(`WHAT THE COMPANY HAS SAID PUBLICLY (safe to quote):\n${said.slice(0, 6).map(s =>
      `- ${s.what}${s.quote ? ` ("${clip(s.quote, 200)}")` : ''}`).join('\n')}`);
  }
  const coming = cad.direction?.industry || [];
  if (coming.length) {
    parts.push(`COMING FOR THEIR INDUSTRY (ask about it, never assert it about them):\n${coming.slice(0, 5).map(c =>
      `- ${c.what || c.title || ''}`).join('\n')}`);
  }

  let out = parts.join('\n\n');
  if (out.length > maxChars) out = `${out.slice(0, maxChars)}\n[trimmed for length]`;
  return out;
}

/**
 * The account agent's prompt. {{rep_voice}} is filled when the call starts,
 * with the rep's own speaking style, so one agent serves every rep.
 */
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

/**
 * Create the account's agent, or update the one it already has in place. An
 * update keeps the id, which is what lets the page hold on to it. An agent
 * deleted on the ElevenLabs side (404) is simply created again.
 */
async function upsertAccountAgent({ agentId = null, name, prompt }) {
  if (!ELEVENLABS_API_KEY) throw new Error('ELEVENLABS_API_KEY not configured');
  const body = JSON.stringify({
    name: `DRiX Talk: ${name}`.slice(0, 120),
    conversation_config: {
      agent: {
        prompt: { prompt, llm: 'gpt-4o', temperature: 0.5 },
        first_message: `${name}. What do you want to talk through?`,
        language: 'en',
        // Filled at the start of each call with the rep's own style. The empty
        // default keeps a call working for a rep with no CPP profile.
        dynamic_variables: { dynamic_variable_placeholders: { rep_voice: '' } },
      },
      tts: { voice_id: SMA_VOICE_ID },
    },
  });
  const headers = { 'xi-api-key': ELEVENLABS_API_KEY, 'Content-Type': 'application/json' };

  if (agentId) {
    const res = await fetch(`https://api.elevenlabs.io/v1/convai/agents/${encodeURIComponent(agentId)}`, {
      method: 'PATCH', headers, body, signal: AbortSignal.timeout(30000),
    });
    if (res.ok) return agentId;
    if (res.status !== 404) throw new Error(`ElevenLabs update ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
  const res = await fetch('https://api.elevenlabs.io/v1/convai/agents/create', {
    method: 'POST', headers, body, signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`ElevenLabs ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()).agent_id;
}

module.exports = {
  leadBrief,
  accountVoicePrompt,
  upsertAccountAgent,
  buildAgentContext,
  chat,
  provisionSma,
  provisionBuyer,
  STANCES,
  isStance,
  strategyBrief,
  subjectBrief,
  discussStrategy,
  provisionStrategyPartner,
  isConfigured,
  smaKey,
  SMA_SYSTEM_PROMPT,
};
