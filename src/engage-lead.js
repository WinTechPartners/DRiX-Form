'use strict';
// engage-lead.js: the lead record Engage's share page reads, built from one `pipeline` module result
// instead of from Engage's database. The field mapping is Engage's own buildLeadPayload (server.js), kept in
// the same order with the same names; only the reads from the database are replaced by the run's results.
// The helper functions below it (painHeadline, whyFromPain, reasonsFromPain) are copied from Engage unchanged.
const V = '../vendor/drix-modules/modules';
const plays = require(`${V}/call-card/src/plays`);
const consequence = require(`${V}/consequence/src/consequence`);
const cadenceLib = require(`${V}/cadence/src/cadence`);
const roleProfile = require(`${V}/role-research/src/role-profile`);
const { normalizeProfile } = require(`${V}/company-research/src/company-profile`);
const { scoreIcpFit, packForSeller } = require(`../vendor/drix-modules/packages/support/src/packs`);

// hydrate.js signalsFromPulse
function signalsFromPulse(pulseSignals = {}) {
  const map = {};
  for (const [key, sig] of Object.entries(pulseSignals || {})) map[key] = { label: sig.label, payload: { label: sig.label, ...sig.payload }, changed_at: new Date() };
  return map;
}

function painHeadline(pain) {
  const p = (pain || [])[0];
  if (!p) return null;
  const who = p.owner ? ` (${p.owner} owns it)` : '';
  return `${p.title}${who}`;
}

function whyFromPain(pain, contactTitle) {
  const list = pain || [];
  if (!list.length) return {};
  const title = String(contactTitle || '').toLowerCase();
  // Their own pain first, then whatever this contact personally owns.
  const best = list.find(p => p.tier === 'company')
    || (title ? list.find(p => p.owner && title.includes(String(p.owner).split('/')[0].toLowerCase())) : null)
    || list[0];
  const TIER_WORD = {
    company: 'specific to this company',
    subindustry: 'typical of their segment',
    industry: 'a broad force in their industry',
  };
  return {
    basis: best.tier ? `${best.tier}_pain` : 'pain',
    trigger: best.title,
    consequence: best.detail || '',
    owner: best.owner || null,
    owner_says: best.owner_says || null,
    is_pattern: true,
    how_to_frame: `This is ${TIER_WORD[best.tier] || 'a pattern'}, not something you detected about them. `
      + 'Say "most companies in your position" and ask whether it is true for them. Never say "I noticed".',
    cost_questions: [],
    // Reasons, with their explanations, grouped by how specific they are.
    // Three from the company, two from the segment, one from the industry: a
    // rep needs to know WHY each is a reason, and a bare title is not a reason,
    // it is a label. Each carries the description, the evidence and the owner's
    // own words, which is what makes it usable out loud.
    //
    // The counts are deliberate. Company pain is the only tier specific enough
    // to open on, so it gets the most room; industry pain is corroboration and
    // one is enough to make the point.
    // 6 / 4 / 2, matching what the generator is now asked to produce.
    //
    // This was 3 / 2 / 1, which quietly threw away half of what had already
    // been generated and paid for. Company pain is the only tier specific
    // enough to open on, so it gets the most room; industry pain is
    // corroboration once someone is engaged, and two makes the point.
    //
    // A rep works one account across email, LinkedIn and the phone over weeks.
    // Every touch needs a different angle, and consolidating six specific pains
    // into three general ones leaves them repeating themselves by touch four.
    reasons: reasonsFromPain(list),
  };
}

function reasonsFromPain(pain) {
  const list = pain || [];
  return {
    company: list.filter(p => p.tier === 'company').slice(0, 6),
    subindustry: list.filter(p => p.tier === 'subindustry').slice(0, 4),
    industry: list.filter(p => p.tier === 'industry').slice(0, 2),
  };
}


/** @param out the pipeline module's result ({results,...}); @param ctx { input, vendor, forms } */
function buildLead(out, ctx) {
  const r = out.results || {};
  const input = ctx.input || {};
  const domain = r.signals?.domain || String(input.url || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const card = r.card || {};
  const rawSignals = signalsFromPulse(r.signals?.signals);
  const signals = plays.summarizeSignals(rawSignals);
  const framed = consequence.translate(signals, { title: card.contact?.title });

  // What the build stores on the account's cadence (hydrateAndStore), assembled in memory.
  const company = r.identity?.profile ? normalizeProfile(r.identity.profile) : null;
  const cad = {
    ...(r.cadence || {}),
    ...(company ? { profile: company } : {}),
    ...(r.direction ? { direction: r.direction } : {}),
    brand: r.brand || null,
    person: r.person?.found ? r.person : null,
    solution_name: String(r.solution?.name || '').trim() || null,
    role_profiles: Object.fromEntries((Array.isArray(r.role) ? r.role : []).map((x) => [roleProfile.roleKey(x.title), x])),
  };
  const profile = cad.profile || null;
  const chosenPlay = (cad.strategies || []).find((st) => st.id === cad.chosen_strategy_id) || null;
  const opener = framed.openers.find((f) => consequence.fitsStrategy(f, chosenPlay)) || null;
  const openRoles = rawSignals.open_roles?.payload?.detail || rawSignals.open_roles?.payload?.roles || [];
  const fit = scoreIcpFit({
    employeeCount: input.employee_count ?? profile?.employee_estimate ?? null,
    employeeRange: profile?.employee_range || null,
    openRoles: Array.isArray(openRoles) ? openRoles : [],
    profile,
    signalPack: packForSeller(input.solution_url, input.signal_pack),
  });

  const objectionPanel = (card.objections || []).map((o, i) => ({
    id: `obj_${i}`, canonical: o.objection, variants: [], triggers: [],
    counter_points: [].concat(o.counter_points || o.counter || []),
    really_means: o.really_means || '', then_ask: o.then_ask || '', if_they_hold: o.if_they_hold || '',
    prior: 0.3, counter_stats: { trials: 0, trusted: false }, unproven: true,
  }));

  const opportunity = cadenceLib.bestOpportunity(cad.strategies || []);
  const fitScore = typeof fit?.score === 'number' ? fit.score : null;
  const divergence = cadenceLib.fitDivergence(fitScore, opportunity.score);
  const solutionName = cad.solution_name || ctx.vendor?.name || null;

  return {
    demo: false,
    // An inbound form, shown as Engage Lite: the inquiry, and "Also worth raising".
    forms: ctx.forms || null,
    account_id: ctx.accountId || null,
    territory_id: null,
    account: {
      company_name: cad.profile?.company_name || r.identity?.name || input.company_name || domain,
      domain,
      employee_count: cad.profile?.employee_estimate || input.employee_count || null,
    },
    opportunity, divergence,
    profile: profile || {},
    contact: card.contact || null,
    role_profile: roleProfile.pick(cad.role_profiles, roleProfile.targetTitle({
      contact: card.contact, roleArcs: cad.role_arcs,
      strategy: chosenPlay,
    })),
    role_profiles: cad.role_profiles || {},
    brand: cad.brand || null,
    solution: { name: solutionName, url: input.solution_url || null },
    fit,
    brief: {
      headline: card.why_now || painHeadline(cad.pain) || 'No dated event. Call on the pattern for their segment.',
      background: cad.profile?.description || cad.profile?.summary || card.background || '',
      whats_going_on: signals.filter((s) => ['news', 'breach_history', 'open_roles'].includes(s.signal)).map((s) => ({ when: '', what: s.summary })),
      why_they_care: opener?.consequence || '',
    },
    why_now: opener ? {
      basis: 'event', trigger: opener.evidence, consequence: opener.consequence, read: opener.read || '', next: opener.next || '',
      confidence: opportunity.band || null, confidence_why: opportunity.why || [],
      cost_questions: opener.cost_questions, proof_if_asked: opener.proof_if_asked,
      supporting: framed.support.map((f) => ({ signal: f.signal, consequence: f.consequence })),
      reasons: reasonsFromPain(cad.pain),
    } : whyFromPain(cad.pain, card.contact?.title),
    pain: cad.pain || [],
    tracks: cad.tracks || {},
    direction: cad.direction || { found: false, company: { statements: [], sources: [], searched: false }, industry: [] },
    questions: cad.questions || [],
    strategies: (cad.strategies || []).map((st) => ({ ...st, built: (cad.built_strategy_ids || [cad.chosen_strategy_id]).includes(st.id) })),
    chosen_strategy_id: cad.chosen_strategy_id || null,
    call: {
      beats: cad.calls?.[0]?.beats || [], must_land: cad.calls?.[0]?.must_land || [], avoid: cad.calls?.[0]?.avoid || [],
      opener: cad.calls?.[0]?.opener || card.opener, tone: cad.calls?.[0]?.tone || card.tone,
      voicemail: cad.calls?.[0]?.voicemail || card.voicemail, if_gatekeeper: cad.calls?.[0]?.if_gatekeeper || '',
      attempt_two: null,
    },
    timeline: cad.timeline || [],
    objections: objectionPanel,
    opportunities: [], relationships: [], relationship_plan: null,
    drills: [], difficulties: [], stances: [], strength_options: [], outcome_vocab: [], stages: [],
    drip: cad.drip || [], drip_source: cad.drip_source || 'none', drip_confidence_note: null, drip_complete: cad.drip_complete !== false, drip_warnings: [],
    linkedin: cad.linkedin || [], linkedin_drip: cad.linkedin_drip || null, linkedin_solo: cad.linkedin_solo || null, linkedin_solo_roles: {},
    role_arcs: cad.role_arcs || null,
    strategy_core: cad.strategy_core || null,
    landing: cad.landing || null,
    cadence_built_at: cad.generated_at || null,
    requested: cad.requested || null,
    research_base: cad.research_base || null,
    cadence_degraded: Boolean(cad.degraded),
    degraded: [],
    qc_pass: null,
    angle: 'customer',
    meeting: null,
    shared: true,
  };
}

// What a shared page may carry: the kit, never the rep's private work. Copied from Engage's share.js (sharedLead).
const sanitize = require(`../vendor/drix-modules/packages/support/src/sanitize`);
function sharedLead(l) {
  const out = { ...l, shared: true, account_id: null, territory_id: null, degraded: [] };
  out.contact = l.contact?.title ? { title: l.contact.title, titles: l.contact.titles } : null;
  for (const k of ['opportunities', 'relationships', 'relationship_plan', 'meeting']) delete out[k];
  if (l.forms) {
    const f = l.forms.fields || {};
    out.forms = { ...l.forms, fields: { title: f.title || null, company: f.company || null, message: f.message || null } };
  }
  return sanitize.scrub(out);
}

module.exports = { buildLead, sharedLead };
