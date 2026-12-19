// strategy-core.js
//
// ONE account, ONE core, every channel written from it.
//
// Before this existed the email drip, the LinkedIn drip and the discovery
// questions were each handed the same raw context and each decided for itself
// what the account's story was. Three writers, three opinions, and the rep sent
// all three to the same person. The core removes the choice: the insight, the
// ranked value props, the per-role angle and the five facet arc are resolved
// ONCE, here, and every writer downstream receives them already decided.
//
// This file makes NO model call. Everything it needs was already resolved by
// the research pass: pains carry their tier, owner and urgency, strategies
// carry their anchored pain and opportunity score, signals carry their date and
// source. Selecting and ranking that material is arithmetic, not writing, and
// paying a model to do arithmetic is how a build gets slow and unrepeatable.
//
// Nothing here is specific to one kind of seller. The same core serves a
// salesperson working one account and a rep working two hundred: it describes
// the sales process, not a job title.

// ---- The locked arc ------------------------------------------------------
//
// Decided and not re-litigated: position 5 is the breakup closer and customer
// validation is position 4. Every account and every role gets this shape, so a
// rep who has worked one account can read any other.
//
// `requires` is what the position needs from FACTS before it can be written as
// intended, and `ladder` is what it falls back through when FACTS is thin. The
// ladder exists because the alternative, on a thin account, is a writer
// inventing a customer, and an invented customer is the one mistake that ends
// the conversation permanently.
const ARC = [
  {
    step: 1,
    send_day: 'Day 1',
    facet: 'account_hook',
    intent: 'The one thing happening at this account that makes the conversation worth having.',
    requires: 'company',
    ladder: ['company', 'subindustry', 'substitute'],
  },
  {
    step: 2,
    send_day: 'Day 4',
    facet: 'industry_angle',
    intent: 'The same case seen from what is moving across their segment.',
    requires: 'subindustry',
    ladder: ['subindustry', 'industry', 'substitute'],
  },
  {
    step: 3,
    send_day: 'Day 8',
    facet: 'research_proof',
    intent: 'Proof, at the most specific tier the research actually supports.',
    requires: 'proof',
    // Company proof first, then the segment, then the industry, and only then a
    // different real facet. A shared PROBLEM is sayable at segment and industry
    // tier. A shared RESULT is not, and that is enforced by the writers.
    ladder: ['company', 'subindustry', 'industry', 'substitute'],
  },
  {
    step: 4,
    send_day: 'Day 14',
    facet: 'customer_validation',
    intent: 'A named customer of the seller, as close to this prospect as the material allows.',
    requires: 'named_customer',
    // There has to be a customer. The seller's own named customers are already
    // citable atoms in FACTS, so this position asks the material before it gives
    // up. Asking instead of claiming is the LAST rung, not the first.
    ladder: ['customer_subindustry', 'customer_any', 'ask'],
  },
  {
    step: 5,
    send_day: 'Day 21',
    facet: 'breakup_closer',
    intent: 'A graceful way to say no, and the door left open. Never guilt, never a deadline.',
    requires: null,
    ladder: [],
  },
];

// ---- The LinkedIn track --------------------------------------------------
//
// Three touches, not four, and not a track of its own: each one is PAIRED to an
// email and carries that email's facet in fresh words. Email leads, LinkedIn
// echoes. Positions 2 and 4 have no LinkedIn touch on purpose, so the week the
// prospect hears twice is followed by a week they hear once.
//
// `after_days` is measured from the paired email's send day, never the same day:
// two contacts from one person on one day reads as automation, which is the
// impression that loses the account.
const LINKEDIN_TRACK = [
  {
    position: 1,
    pairs_with: 1,
    kind: 'connect',
    after_days: 1,
    send_day: 'Day 2',
    limit: 200,
    max_sentences: 3,
    // It may acknowledge the email, because a connection request landing the day
    // after a cold email is obviously from the same person and pretending
    // otherwise reads badly. It must still make sense to someone who never
    // opened the email.
    may_reference_email: true,
    asks_for_call: true,
  },
  {
    position: 2,
    pairs_with: 3,
    kind: 'pattern_dm',
    after_days: 2,
    send_day: 'Day 10',
    limit: 700,
    max_sentences: 3,
    may_reference_email: false,
    asks_for_call: true,
    // Email 3 carries proof. LinkedIn may not: no number, no named customer, no
    // claim about what anyone else achieved. The legal form of the same idea is
    // the sector PROBLEM, stated impersonally as a fact about the segment.
    proof_form: 'problem_pattern_only',
  },
  {
    position: 3,
    pairs_with: 5,
    kind: 'graceful_close',
    after_days: 2,
    send_day: 'Day 23',
    limit: 350,
    max_sentences: 2,
    may_reference_email: false,
    // The ONE touch that does not propose two named time windows. It is the echo
    // of the breakup email, so it offers an easy out and an easy yes and then
    // stops. Pressing here, after five emails and two messages, is how a rep
    // turns a quiet maybe into a permanent no.
    asks_for_call: false,
    offers_easy_out: true,
  },
];

const EMAIL_STEPS = ARC.length;
const LINKEDIN_POSITIONS = LINKEDIN_TRACK.map(t => t.pairs_with);

function clean(v, max = 600) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s) return null;
  return s.length > max ? s.slice(0, max) : s;
}

function list(v) {
  return Array.isArray(v) ? v.filter(Boolean) : [];
}

// A claim is either SOURCED or it is an inference, and the rep is told which.
// There is no third state and no silent middle: a claim shown without a source
// and without the label is a claim the rep will repeat on a call believing it
// was verified.
function sourced(claim, source) {
  const url = clean(source, 400);
  return { claim, source: url || null, label: url ? 'sourced' : 'inference' };
}

// Freshness ranks ahead of the date for the hook, because a dated thing that
// just happened is the reason to write this week. The date breaks the tie.
const FRESHNESS_RANK = { fresh: 3, recent: 2, stale: 1, unknown: 0 };
const TIER_RANK = { company: 3, subindustry: 2, industry: 1 };

function signalRank(s) {
  return (FRESHNESS_RANK[s && s.freshness] || 0) * 10 + (s && s.date ? 1 : 0);
}

// ---- account_insight -----------------------------------------------------
//
// The single most relevant verifiable reason this account would care. The
// trigger the research pass already framed wins, because it is the one thing
// with a consequence attached. A dated signal is next. A company tier pain is
// the last resort and is labeled an inference, which is what it is.
function pickInsight({ trigger, signals, pain, profile, account }) {
  if (trigger && trigger.consequence) {
    return {
      ...sourced(clean(trigger.consequence, 500), trigger.source || trigger.url),
      evidence: clean(trigger.evidence, 500),
      kind: 'trigger',
    };
  }
  const dated = list(signals).slice().sort((a, b) => signalRank(b) - signalRank(a))[0];
  if (dated && (dated.summary || dated.signal)) {
    return {
      ...sourced(clean(dated.summary || dated.signal, 500), dated.url || dated.source),
      evidence: clean(dated.date || dated.freshness, 120),
      kind: 'signal',
    };
  }
  const companyPain = list(pain).find(p => p.tier === 'company');
  if (companyPain && companyPain.title) {
    return {
      ...sourced(clean(companyPain.detail || companyPain.title, 500), companyPain.source),
      evidence: clean(companyPain.title, 200),
      kind: 'pain',
    };
  }
  // Nothing dated and nothing company specific. Say so rather than dress up the
  // profile as a reason to call.
  return {
    claim: null,
    source: null,
    label: 'inference',
    evidence: clean((profile && profile.description) || account.summary, 400),
    kind: 'none',
    thin: true,
  };
}

// ---- value_props ---------------------------------------------------------
//
// Ranked, and ranked on the score the research pass already computed rather
// than on a fresh opinion. The top one is shared by every channel and every
// role: that is what stops the email saying one thing and the LinkedIn message
// another. Lower ranked props are free to differ by role.
function rankValueProps(strategies) {
  return list(strategies)
    .map(st => ({
      title: clean(st.title, 200),
      why: clean(st.explanation || st.approach || st.rationale, 600),
      anchor_pain: clean(st.pain_anchor, 200),
      tier: st.pain_tier || null,
      score: typeof (st.opportunity && st.opportunity.score) === 'number' ? st.opportunity.score
        : (typeof st.opportunity === 'number' ? st.opportunity : null),
      first_step: clean(st.first_step, 300),
    }))
    .filter(v => v.title)
    .sort((a, b) => {
      const s = (a.score === null ? -1 : a.score);
      const t = (b.score === null ? -1 : b.score);
      if (t !== s) return t - s;
      return (TIER_RANK[b.tier] || 0) - (TIER_RANK[a.tier] || 0);
    })
    .slice(0, 4);
}

// ---- role_angles ---------------------------------------------------------
//
// One angle and one anticipated objection per title that was handed over, and
// the titles come from the handoff, not from a guess. A strategy's ways_in
// already resolved persona against pain, so the angle for a title is taken from
// the way in whose persona matches it, and only then from the top value prop.
//
// The point of this block is the thing the spec is strictest about: what the CEO
// receives must not resemble what the Director of Security receives. Two titles
// that resolve to the same angle are reported, not quietly merged.
function titleMatches(title, persona) {
  const t = String(title || '').toLowerCase().trim();
  const p = String(persona || '').toLowerCase().trim();
  if (!t || !p) return false;
  if (t === p) return true;
  const head = p.split('/')[0].trim();
  return Boolean(head) && (t.includes(head) || head.includes(t));
}

function angleForTitle(title, { strategies, valueProps, pain }) {
  for (const st of list(strategies)) {
    for (const way of list(st.ways_in)) {
      if (titleMatches(title, way.title || way.persona)) {
        return {
          title,
          angle: clean(way.why || way.rationale || st.explanation, 600),
          owns: clean(way.owns || st.pain_anchor, 300),
          in_their_words: clean(way.in_their_words || way.owner_says, 300),
          from: 'ways_in',
          value_prop: clean(st.title, 200),
        };
      }
    }
  }
  const owned = list(pain).find(p => titleMatches(title, p.owner));
  const top = valueProps[0] || null;
  return {
    title,
    angle: clean((owned && owned.detail) || (top && top.why), 600),
    owns: clean((owned && owned.title) || (top && top.anchor_pain), 300),
    in_their_words: clean(owned && owned.owner_says, 300),
    from: owned ? 'pain_owner' : 'top_value_prop',
    value_prop: clean(top && top.title, 200),
  };
}

// The objection a title is likely to hold. Taken from the strategy's own
// recorded pushback where the research produced one, and left null where it did
// not. A plausible sounding invented objection trains the rep for a
// conversation nobody is going to have.
function objectionForTitle(title, strategies) {
  for (const st of list(strategies)) {
    for (const way of list(st.ways_in)) {
      if (titleMatches(title, way.title || way.persona)) {
        const o = way.objection || way.pushback || st.objection || null;
        return clean(typeof o === 'string' ? o : (o && o.they_say), 400);
      }
    }
  }
  return null;
}

/**
 * Build the account strategy core.
 *
 * Takes the material the research pass already resolved and returns the one
 * object every channel is written from. Makes no model call and no network
 * call, so it is safe to call on the request path and cheap to call twice.
 *
 * `titles` is every title handed over for this account. One core, one arc per
 * title: the arc shape is shared, the angle inside it is not.
 */
function buildStrategyCore({
  account = {}, profile = null, solution = null,
  pain = [], strategies = [], chosenStrategy = null,
  trigger = null, signals = [], titles = [],
} = {}) {
  const valueProps = rankValueProps(strategies);
  const insight = pickInsight({ trigger, signals, pain, profile, account });

  // Titles arrive from the handoff in the order the title ladder ranked them, so
  // the order is kept: the first is the one a build generates in full, the rest
  // are generated on request.
  const seen = new Set();
  const cleanTitles = [];
  for (const t of list(titles)) {
    const name = clean(typeof t === 'string' ? t : (t.title || t.slot), 120);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleanTitles.push(name);
  }

  const roleAngles = {};
  for (const t of cleanTitles) {
    roleAngles[t] = {
      ...angleForTitle(t, { strategies, valueProps, pain }),
      objection: objectionForTitle(t, strategies),
    };
  }

  // Two titles that came out with the same angle are a research problem, not a
  // writing problem, and the rep is told rather than shipped two near identical
  // sequences.
  const collisions = [];
  const byAngle = new Map();
  for (const [t, a] of Object.entries(roleAngles)) {
    if (!a.angle) continue;
    const key = a.angle.slice(0, 120).toLowerCase();
    if (byAngle.has(key)) collisions.push([byAngle.get(key), t]);
    else byAngle.set(key, t);
  }

  const warnings = [];
  if (insight.thin) {
    warnings.push('No dated signal and no company specific pain, so the account hook rests on their published profile. Rebuild the lead for a sharper first touch.');
  }
  if (!valueProps.length) {
    warnings.push('No ranked strategies were supplied, so every channel falls back to the pain list and the sequence will read generic.');
  }
  if (!cleanTitles.length) {
    warnings.push('No titles were handed over, so the sequence is written to the account rather than to a role.');
  }
  for (const pair of collisions) {
    warnings.push(`"${pair[0]}" and "${pair[1]}" resolved to the same angle, so their sequences will read alike. Pick a different strategy for one of them.`);
  }

  return {
    account: {
      name: clean(account.company_name || account.domain, 200),
      domain: clean(account.domain, 200),
      industry: clean((profile && profile.industry) || account.industry, 200),
      subindustry: clean(profile && profile.subindustry, 200),
    },
    account_insight: insight,
    value_props: valueProps,
    role_angles: roleAngles,
    titles: cleanTitles,
    campaign_arc: ARC.map(a => ({
      ...a,
      linkedin: LINKEDIN_TRACK.find(t => t.pairs_with === a.step) || null,
    })),
    chosen_strategy: chosenStrategy && chosenStrategy.title ? clean(chosenStrategy.title, 200) : null,
    seller: clean((solution && (solution.name || solution.summary)) || null, 200),
    warnings,
  };
}

// The facet plan the email writer is given, for one title. The arc decides the
// shape; the core decides what each position is about for THIS role.
function arcForTitle(core, title) {
  const role = (core && core.role_angles && core.role_angles[title]) || null;
  const props = list(core && core.value_props);
  const span = Math.max(props.length, 1);
  return list(core && core.campaign_arc).map((a, i) => ({
    step: a.step,
    send_day: a.send_day,
    facet: a.facet,
    intent: a.intent,
    requires: a.requires,
    ladder: a.ladder,
    // Position 1 and the top value prop are shared across every role, which is
    // what keeps two sequences to one company from contradicting each other.
    // The rest rotate, which is what keeps them from reading alike.
    value_prop: a.step === 1
      ? ((props[0] && props[0].title) || null)
      : ((props[i % span] && props[i % span].title) || (props[0] && props[0].title) || null),
    role: role ? { title: role.title, angle: role.angle, owns: role.owns, objection: role.objection } : null,
    linkedin: a.linkedin,
  }));
}

// ---- the title ladder ----------------------------------------------------
//
// The handoff sends CONTACTS, plural, in the order the sending app's title
// ladder ranked them, and the build used to take one and drop the rest. The
// rest cost money to find. They are the second and third door into the same
// account, and the account strategy is the same for all of them: one insight,
// one set of value props, a different angle each.
//
// dripSlot, when the sender names one, only decides which title goes FIRST.
// It no longer decides which titles exist.
function titleLadder(contacts = [], dripSlot = null) {
  const all = Array.isArray(contacts) ? contacts.filter(Boolean) : [];
  const slot = dripSlot ? String(dripSlot).toLowerCase() : null;
  const named = slot ? all.find(c => String(c.slot || '').toLowerCase() === slot) : null;
  const ordered = named ? [named, ...all.filter(c => c !== named)] : all;
  const seen = new Set();
  const out = [];
  for (const c of ordered) {
    // The title only. slot is an IDENTIFIER in this payload, the thing
    // drip_slot matches on, so falling back to it turns "c1" into a job title
    // and writes an email to it.
    const title = clean(c.title, 120);
    if (!title) continue;
    const key = title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ title, name: clean(c.name, 200) || null, email: clean(c.email, 200) || null });
  }
  return out;
}

// ─── ONE COMPANY, ONE STORY ──────────────────────────────────────────────────
//
// Every role at an account is worked off the same play. What the CEO is told
// has to be reinforced by what the CTO is told, so when they compare notes they
// find one argument seen from two seats, not two salespeople. The writer for
// each role is shown what the others are hearing and this rule.

const ONE_STORY_RULE = `OTHER PEOPLE AT THIS COMPANY. colleagues_already_hearing lists what the same salesperson is already sending to other people at this company. Make the same case they are hearing, about the same company situation and with the same facts, from the seat of the person you are writing to: what it means for what THEY own. Agree with it and build on it so that when they compare notes the messages reinforce each other. Never contradict it, never copy its subject lines or sentences, and never mention the other people or that you are writing to them.`;

const short = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);

/**
 * What every role on an account other than `forRole` is being told, small
 * enough to hand a writer: the subjects, the planned points and the openings.
 * Returns null when there is nobody else, so payloads for single-role
 * accounts are unchanged.
 *
 * @param stored   the account's stored cadence (primary copy at the top level,
 *                 other roles under tracks, LinkedIn-only under linkedin_solo_roles)
 */
function otherRolesFrom(stored = {}, forRole = '') {
  const s = stored || {};
  const same = (a, b) => short(a, 200).toLowerCase() === short(b, 200).toLowerCase();
  const digest = (role, c = {}, solo = null) => {
    const li = c.linkedin_drip?.messages || solo?.messages || [];
    const out = {
      role,
      email_subjects: (c.drip || []).map(e => short(e.subject, 140)).filter(Boolean).slice(0, 5),
      points_made: (c.facet_map || []).flatMap(f => f.key_points || []).map(p => short(p, 200)).filter(Boolean).slice(0, 8),
      linkedin_openings: li.map(m => short(m.body || m.text || m.message, 160)).filter(Boolean).slice(0, 4),
    };
    return out.email_subjects.length || out.points_made.length || out.linkedin_openings.length ? out : null;
  };
  const primary = s.recipient?.title || Object.keys(s.role_arcs || {})[0] || null;
  const list = [];
  if (primary && !same(primary, forRole)) list.push(digest(primary, s, s.linkedin_solo));
  for (const [role, t] of Object.entries(s.tracks || {})) {
    if (same(role, forRole) || (primary && same(role, primary))) continue;
    list.push(digest(role, t, (s.linkedin_solo_roles || {})[role]));
  }
  for (const [role, solo] of Object.entries(s.linkedin_solo_roles || {})) {
    if (same(role, forRole) || (primary && same(role, primary)) || (s.tracks || {})[role]) continue;
    list.push(digest(role, {}, solo));
  }
  const found = list.filter(Boolean);
  return found.length ? found : null;
}

module.exports = {
  buildStrategyCore, arcForTitle, titleLadder, rankValueProps, pickInsight, titleMatches,
  ARC, LINKEDIN_TRACK, EMAIL_STEPS, LINKEDIN_POSITIONS,
  ONE_STORY_RULE, otherRolesFrom,
};
