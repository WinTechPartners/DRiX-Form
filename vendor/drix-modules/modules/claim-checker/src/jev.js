// src/judge/jev.js: JEV (TypeSafe System One) for every DRiX product.
//
// JEV answers typed questions about a piece of state with a probability
// instead of prose, in 70 to 500 ms for a fraction of a cent. That makes it a
// FAST operation in the brain's sense (see server.js header): checks, gates and
// classifications belong here, writing does not.
//
// One key, held on the brain only. Products call /judge or /judge/supported
// and never see TYPESAFE_API_KEY.
//
// RULE: never a dependency. No key, a timeout or a bad reply returns null and
// the caller carries on exactly as it did before JEV existed.
//
// Primitives (https://docs.typesafe.ai/primitives.md):
//   noul   probability a condition holds           -> { type, noul: 0..1 }
//   choice one option from a list                  -> see docs
//   score  position on an ordered scale            -> see docs

const URL = process.env.TYPESAFE_URL || 'https://api.typesafe.ai/v1/systemone';
const MODEL = process.env.JEV_MODEL_ID || 'jev-latest';
const TIMEOUT_MS = parseInt(process.env.JEV_TIMEOUT_MS || '15000', 10);
const MAX_STATE_CHARS = parseInt(process.env.JEV_MAX_STATE_CHARS || '60000', 10);

function enabled() {
  return Boolean(process.env.TYPESAFE_API_KEY) && process.env.JEV_ENABLED !== '0';
}

// Generic call. `questions` is TypeSafe's own shape: { name: { type, instructions, ... } }.
// Returns { model, answers, usage } or null.
async function ask(state, questions) {
  if (!enabled()) return null;
  if (!questions || !Object.keys(questions).length) return null;
  try {
    const r = await fetch(URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + process.env.TYPESAFE_API_KEY
      },
      body: JSON.stringify({
        state: String(state || '').slice(0, MAX_STATE_CHARS),
        model: MODEL,
        questions
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    const txt = await r.text();
    if (!r.ok) {
      console.log(`[jev] returned ${r.status}: ${txt.slice(0, 160)}`);
      return null;
    }
    const data = JSON.parse(txt);
    return { model: data.model || MODEL, answers: data.answers || {}, usage: data.usage || null };
  } catch (e) {
    console.log(`[jev] unavailable: ${e.name === 'TimeoutError' ? 'timed out' : e.message}`);
    return null;
  }
}

const SUPPORTED_QUESTION =
  'Is every factual claim in this message supported by the source material? ' +
  'Ignore the {First Name} placeholder, the meeting ask and its length, and general ' +
  'statements about an industry. Answer yes only if nothing specific is invented.';

// Fact check drafted outreach against the material it was written from.
// messages: [{ step, body }]. Returns { model, supported: { [step]: 0..1 }, usage } or null.
async function checkSupported(messages, corpus) {
  const msgs = (messages || []).filter(m => m && m.body);
  if (!msgs.length) return null;

  const headroom = 4000 + msgs.reduce((n, m) => n + String(m.body).length + 40, 0);
  const material = String(corpus || '').slice(0, Math.max(0, MAX_STATE_CHARS - headroom));
  const state = ['SOURCE MATERIAL', material, '', 'MESSAGES']
    .concat(msgs.map(m => `--- MESSAGE ${m.step}\n${m.body}`))
    .join('\n');

  const questions = {};
  msgs.forEach(m => {
    questions['message_' + m.step] = { type: 'noul', instructions: `Message ${m.step}. ${SUPPORTED_QUESTION}` };
  });

  const out = await ask(state, questions);
  if (!out) return null;

  const supported = {};
  msgs.forEach(m => {
    const a = out.answers['message_' + m.step];
    if (a && typeof a.noul === 'number') supported[m.step] = a.noul;
  });
  return { model: out.model, supported, usage: out.usage };
}

module.exports = { enabled, ask, checkSupported };
