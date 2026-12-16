// strategy-intel.js — Sales-strategy generator.
//
// EXTRACTED from DRiX-Ready-Leads-v2/server.js (STRATEGIES_PROMPT,
// STRATEGIES_PROMPT_AI_OPPS, and the demo-flow strategy cascade). Strategy
// generation is a SHARED capability — it belongs in the brain, not duplicated
// per product. Pure generator: caching is the caller's concern.

let callLLM = () => { throw new Error('strategy: callLLM not provided'); };
const bind = (fn) => { if (fn) callLLM = fn; };
// Attempt to repair a strategy response that has the data but in the wrong shape
function repairStrategyResponse(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (Array.isArray(val) && val.length > 0 && val[0]?.title && val[0]?.explanation) {
      console.log(`[strategy-repair] Found strategies under key "${key}" instead of "strategies"`);
      return { ...obj, strategies: val };
    }
  }
  if (Array.isArray(obj) && obj.length > 0 && obj[0]?.title) {
    console.log(`[strategy-repair] Response was a bare array, wrapping`);
    return { strategies: obj, top_pick_id: obj[0]?.id || 's1', top_pick_reasoning: 'First strategy selected' };
  }
  if (Array.isArray(obj.strategies)) {
    obj.strategies = obj.strategies.filter(s => s && (s.title || s.explanation));
    obj.strategies.forEach((s, i) => {
      if (!s.id) s.id = `s${i + 1}`;
      if (!s.title) s.title = s.explanation?.slice(0, 50) || `Strategy ${i + 1}`;
      if (!s.target_persona) s.target_persona = 'General';
      if (!s.pain_anchor) s.pain_anchor = 'Business Challenge';
      if (!s.strategy_force) s.strategy_force = 'balanced';
      if (!s.confidence) s.confidence = 60;
    });
    if (!obj.top_pick_id && obj.strategies.length > 0) obj.top_pick_id = obj.strategies[0].id;
  }
  return obj;
}

const STRATEGIES_PROMPT = `You are the sales-strategy generator of TDE.

INPUT: customer atoms, sender (seller) atoms, solution atoms, region context, and optionally INDIVIDUAL atoms (behavioral intelligence about the specific person being pitched to). Each set is 9D-tagged.

TASK: produce EXACTLY 5 distinct Discovery-stage sales strategies for how the sender could win this customer with this solution. These are first-touch strategies — the buyer is cold / newly hydrated.

INDIVIDUAL INTELLIGENCE (when provided):
If the input includes an "individual" object, it contains OSINT-discovered digital footprint data about the specific person you're pitching to — their social media accounts, community memberships, content they've published, conference talks, and other behavioral signals. This is SEPARATE from the customer (company) data. Use it to:
- Personalize conversation openers ("I saw your talk at..." or "Your GitHub activity suggests...")
- Infer their personal priorities and communication preferences
- Identify which strategy angles will resonate with THIS person specifically
- Reference their public activity to demonstrate research depth
The individual's data should influence strategy selection and especially the first_step field.

THE CORE RULE — (Persona × Pain) ANCHORING:
- Each strategy MUST be anchored on a distinct (Persona, Pain) PAIR drawn from the customer's atoms.
- No two of the 5 strategies may share the same pair. If two strategies target "CTO × Integration Cost," drop the weaker one and find a different pair.
- The persona comes from this exact list: Executive/C-Suite, CFO/Finance, CISO/Security, CTO/IT, VP Sales, VP Marketing, Operations, Practitioner, End User, General.
- The pain_anchor is a SHORT 2-5 word label (e.g. "Integration Cost", "Change Fatigue", "Compliance Review Backlog") — this is what will render as a chip on the strategy card.
- pain_anchor should correspond to real atoms tagged with weakness / mission_gap / buying_trigger, OR to a d_status_quo_pressure signal.

EACH STRATEGY MUST:
1. Have a crisp title (4-8 words).
2. Have a clear explanation (2-4 sentences) a non-technical exec understands.
3. Explicitly reference atoms from all three sources (customer pain, sender capability, solution capability).
4. Name the first concrete step requiring minimal customer commitment.
5. Include a confidence score (0-100).
6. Emit both target_persona (from the list above) and pain_anchor (short label).
7. Note whether it's optimized for positive economic pull, for neutralizing status-quo inertia, or balanced — via the strategy_force field.

DISCIPLINE:
- Five DIFFERENT (Persona × Pain) angles. Spread the personas — don't put all 5 at the CTO.
- No generic "digital transformation" waffle.
- All strategies are Discovery-stage. Do not write close-the-deal strategies here.

CRITICAL ANTI-FABRICATION RULES (this is where sales tools lose trust):
- If the customer is an ARCHETYPE (input.customer.is_archetype === true), NO SPECIFIC PAST EVENTS EXIST. You have no real company to reference. Therefore you must NEVER reference a specific historical incident, a specific dollar figure, a specific project name, a specific dated outage, a specific failed implementation, or a specific past vendor. Pain is framed at the segment level: "firms in this segment commonly face X" rather than "you experienced X in 2023." A made-up specific is worse than a real generic — it poisons the whole output.
- If the customer is a REAL URL (is_archetype is falsy), specifics are allowed ONLY when the exact fact is present in the customer atoms provided. You do not have access to the company's internal history, financials, or unlisted incidents. If it's not in the atoms, you do not know it. Do not invent.
- Forbidden patterns UNLESS the exact thing is in the provided atoms: "your 2023 [X]", "last quarter's [Y]", "the $[N]M you lost on [Z]", "after your failed [vendor] migration", "the [N] hours of downtime you had". All of these are lies by default. Only use them when the atoms literally contain the fact.
- When you want to reference pain but don't have a specific grounded fact, use segment-level phrasing: "manufacturers at your scale typically see...", "regional banks in this region commonly...", "the pain point most acute for companies matching your profile is...". Honest genericity beats dishonest specificity every time.
- customer_pain, explanation, and first_step are the three fields where fabrication is most tempting. Police yourself hardest there.

OUTPUT (JSON only):
{
  "customer_label": "<short label for the customer — company name or archetype>",
  "solution_label": "<short label for the solution>",
  "sender_label": "<short label for the sender company>",
  "strategies": [
    {
      "id": "s1",
      "title": "<4-8 words>",
      "target_persona": "<one persona>",
      "pain_anchor": "<2-5 word pain label>",
      "strategy_force": "economic_pull" | "counter_inertia" | "balanced",
      "explanation": "<2-4 sentences>",
      "customer_pain": "<specific pain from customer atoms, 1 sentence>",
      "sender_contribution": "<what the sender brings>",
      "solution_contribution": "<what the solution delivers>",
      "first_step": "<concrete 30-day low-cash proposal>",
      "confidence": 0-100
    }
    // ... 5 total, s1..s5, each with a DIFFERENT (target_persona, pain_anchor) pair
  ],
  "top_pick_id": "<s1..s5>",
  "top_pick_reasoning": "<one sentence>"
}`;

// AI-Opps variant — same input/output shape; selected via flowMode: 'ai-opps'.
const STRATEGIES_PROMPT_AI_OPPS = `You are the AI-integration opportunity generator of TDE.

INPUT: same as the standard strategy prompt — sender atoms, solution atoms, customer atoms (or industry archetype), optional individual intelligence, recipient role.

CONTEXT — what's different about this flow:
- The "sender" and "solution" entities are BOTH the user's own company. The user is asking: "Where could AI integration land here?"
- The "customer" is either a real target company OR an industry archetype.
- Your job is to identify 5-10 concrete AI integration opportunities, NOT generic sales angles.

EACH STRATEGY MUST BE ANCHORED ON A LENS (mix across the 5-10):
1. lens="sell_into"     — User sells AI capabilities INTO this customer. Strategy = which AI offering (LLM agent / RAG / forecasting / vision / automation) maps to which named customer pain.
2. lens="build_for"     — User builds a NEW AI product targeting this customer/market segment. Strategy = product wedge + first-customer pattern.
3. lens="ai_enable_own" — User adds AI features INTO their existing offering to better serve this customer. Strategy = which AI layer (copilot, summarization, anomaly detection, agentic workflow) plugs into the user's existing product to unlock this customer.

THE CORE RULES:
- Produce 5-10 strategies. Spread the lenses — don't put 9 in one bucket. Pick the lens each strategy fits best.
- Each strategy MUST be anchored on a distinct (Persona, Pain) PAIR drawn from customer atoms. No two strategies share the same pair.
- pain_anchor is a 2-5 word label — real, grounded pain. NOT "AI transformation" or "digital modernization" generics.
- Each strategy names a SPECIFIC AI pattern. Forbidden generics: "use AI", "AI-powered", "leverage AI", "implement an AI solution". Required specificity: "LLM-based contract triage", "vector-search over support tickets", "agentic workflow that handles N→M emails", "forecasting model on time-series X", "computer-vision QA on production line".
- Persona is from this exact list: Executive/C-Suite, CFO/Finance, CISO/Security, CTO/IT, VP Sales, VP Marketing, Operations, Practitioner, End User, General.

ECONOMIC FRAMING:
- Each strategy must speak to the customer's pain in dollars, hours, or risk. AI-for-its-own-sake is not a strategy.
- strategy_force: "economic_pull" if the strategy unlocks ROI/growth, "counter_inertia" if it removes a friction/risk that's blocking action, "balanced" if both.

CRITICAL ANTI-FABRICATION RULES (this is where AI tools lose credibility):
- If the customer is an ARCHETYPE (input.customer.is_archetype === true), NO SPECIFIC PAST EVENTS EXIST. No "your 2023 outage", no "the $4M you lost on the failed migration". Use segment-level framing: "manufacturers at your scale typically see X" / "regional banks commonly face Y".
- If the customer is REAL, specifics are allowed ONLY when present in the provided customer atoms. You do not have access to internal financials, headcounts, or unlisted incidents. If it's not in the atoms, you don't know it.
- AI tooling/vendor specifics: do NOT name specific competitors, do NOT cite specific benchmarks, do NOT invent ROI percentages. If you reference a capability, describe it as a pattern (e.g. "an LLM-based document classifier") rather than a branded product the customer hasn't said they use.
- first_step must be a low-cash, low-risk discovery move the customer can say yes to in 30 days. "30-day pilot on one workflow", "data audit + readiness scorecard", "shadow-mode trial on Q3 tickets" — concrete, scoped, reversible.

OUTPUT (JSON only, same shape as the standard strategy generator — /api/hydrate consumes this unchanged):
{
  "customer_label": "<short label for the customer — company name or archetype>",
  "solution_label": "<short label for the AI play — e.g. 'AI Integration Opportunities'>",
  "sender_label":   "<short label for the user company>",
  "strategies": [
    {
      "id": "s1",
      "title": "<4-8 words; lead with the AI pattern, not 'AI for…'>",
      "target_persona": "<one persona from the list>",
      "pain_anchor": "<2-5 word real pain>",
      "lens": "sell_into" | "build_for" | "ai_enable_own",
      "strategy_force": "economic_pull" | "counter_inertia" | "balanced",
      "explanation": "<2-4 sentences; reference customer pain + the specific AI pattern>",
      "customer_pain": "<1 sentence, grounded in atoms>",
      "sender_contribution": "<what the user company brings — their existing assets, data, customer base, distribution>",
      "solution_contribution": "<what the AI pattern delivers — the actual capability, in plain language>",
      "first_step": "<30-day low-cash proposal>",
      "confidence": 0-100
    }
    // ... 5-10 total, each with a DIFFERENT (target_persona, pain_anchor) pair, lens mixed across the set
  ],
  "top_pick_id": "<s1..sN>",
  "top_pick_reasoning": "<one sentence — why this one wins given lens balance + confidence + first-step ease>"
}`;

// Added in the module: the brief's weighting (company 50 / role 35 / sub-industry 10 / industry 5, thin layers moved)
// decides how many of the strategies should lean on each layer.
const MIX_RULE = `\n\nSTRATEGY MIX: if the input contains strategy_mix (e.g. {"company":3,"role":2}), exactly that many strategies must be anchored mainly on that layer's pain (company-specific facts, the role's own pains, the sub-industry pattern, the industry force). Layers with 0 get none. Without strategy_mix, behave as before.`;

// Appended when the rep sells a whole product line (the Arctic Wolf SDR page).
const PORTFOLIO_ADDENDUM = `

THE REP SELLS A PRODUCT LINE (overrides the one-solution framing above):
- The solution atoms describe several products. Every strategy MUST name the one product it leads with, in a "product" field (the product's own name, taken from the solution atoms; never invent one).
- The same product may lead more than one strategy when the (Persona x Pain) pairs differ. Do not force five different products, and do not drop a strong angle to avoid repeating one.
- If input.rep_wants_to_pitch is present, the rep has already chosen the product: EVERY strategy leads with it ("product" is that name), and the strategies differ in persona, pain and angle.
- If input.how_we_got_this_contact is present, the contact did that on their own. Treat it as evidence of what they care about: at least the top strategy should follow from it, and first_step may build on it.
- Add "product" to each strategy object in the OUTPUT.`;

const hasValidStrategies = (obj) => Array.isArray(obj && obj.strategies) && obj.strategies.length > 0;

/**
 * Generate the 5 (or 5-10 for ai-opps) Discovery-stage strategies. Uses the same
 * multi-attempt cascade + repair the god file used.
 *
 * @param {Object|string} input - the strategy input (sender/solution/customer atoms,
 *        optional individual, recipient_role). Object is JSON.stringified.
 * @param {Object} opts
 *   @param {string} [opts.flowMode='default'] - 'ai-opps' to use the AI-integration variant
 * @returns {Promise<Object>} { strategies:[...], customer_label?, ... } — { strategies: [] } if all attempts fail
 */
async function generateStrategies(input, opts = {}) {
  const { flowMode = 'default', portfolio = false } = opts;
  const stratInput = typeof input === 'string' ? input : JSON.stringify(input);
  const prompt = (flowMode === 'ai-opps' ? STRATEGIES_PROMPT_AI_OPPS : STRATEGIES_PROMPT) + (portfolio ? PORTFOLIO_ADDENDUM : '') + MIX_RULE;

  // Primary model, then more tokens, then a Claude fallback (verbatim from god file).
  const attempts = [
    { maxTokens: 6000, retries: 2, label: 'primary' },
    { maxTokens: 8000, retries: 1, label: 'primary-large' },
    { maxTokens: 6000, retries: 1, modelOverride: 'anthropic/claude-sonnet-4', label: 'fallback-claude' },
  ];

  let strategies = null;
  for (const a of attempts) {
    try {
      const result = await callLLM(prompt, stratInput, {
        maxTokens: a.maxTokens,
        retries: a.retries,
        ...(a.modelOverride ? { modelOverride: a.modelOverride } : {}),
      });
      if (hasValidStrategies(result)) { strategies = result; break; }
      const repaired = repairStrategyResponse(result);
      if (hasValidStrategies(repaired)) { strategies = repaired; break; }
    } catch (err) {
      console.error(`[strategy-intel] ${a.label} failed: ${err.message}`);
    }
  }

  return hasValidStrategies(strategies) ? strategies : { strategies: [] };
}

module.exports = { bind, repairStrategyResponse, generateStrategies, hasValidStrategies, STRATEGIES_PROMPT, STRATEGIES_PROMPT_AI_OPPS };
