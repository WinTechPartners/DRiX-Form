'use strict';
// Prompts and briefs shared by the text bot and the voice bot, so the two never
// drift: same character, different medium. Ported verbatim from DRiX-Engage agents.js.
const { pointsToText } = require('@drix/objections');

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
        `- "${o.objection}" → ${pointsToText(o.counter_points || o.counter)}${o.grounded_in ? ` [grounded in: ${o.grounded_in}]` : ''}`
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

const clip = (s, n) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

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


module.exports = { SMA_SYSTEM_PROMPT, STRATEGY_PARTNER_PROMPT, STANCES, isStance, buildAgentContext, strategyBrief, subjectBrief, partnerSystem, leadBrief };
