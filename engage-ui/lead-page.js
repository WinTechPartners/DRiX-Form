// lead-page.js — one page per lead. The whole product, in one URL.
//
// This replaces the queue. A queue is list management, and their CRM already
// does that better; DRiX does not need to own a list to be useful. The rep
// clicks through from wherever they already work and lands here, on everything
// known about one account.
//
// ─── THE RULE THAT SHAPES EVERYTHING ─────────────────────────────────────────
//
// EVERY PANEL IS ALREADY ON THE PAGE AT LOAD. No panel fetches anything.
//
// The rep is mid-call. A spinner at the moment the prospect says "we already use
// CrowdStrike" is the entire product failing at the only moment it mattered. So
// the server embeds the complete lead payload as JSON in the document, and the
// nav is pure client-side switching — instant, offline-tolerant, and impossible
// to make slow later by accident.
//
// It costs perhaps 40KB. That is a rounding error against being wrong once.
//
// ─── AND THE ONE THAT KEEPS US OUT OF TROUBLE ────────────────────────────────
//
// This is NOT the prospect-facing page. DRiX-Leads serves those at /p/<slug> —
// buyer-facing, linked inside the drip emails, no auth. This page carries
// objection handling, battlecards and call scripts. A prospect who lands on the
// counter to the thing they were about to say is a lost deal and an embarrassing
// screenshot, so the two share a briefing section and nothing else, and this one
// sits behind a session.

'use strict';

const brand = require('./brand');

function esc(v) {
  if (v === null || v === undefined) return '';
  return String(v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Embedded as a JSON island rather than interpolated into JS source: card copy
// comes from a language model and company names from a pasted spreadsheet, so
// both are untrusted. `</script` is the only sequence that can break out.
// Where they are and what they do, under the name. Every part is optional:
// extraction returns null for anything the digest did not actually state, and a
// subheading that invents a city is worse than one that omits it, because a rep
// will read it aloud.
function subheads(lead) {
  const p = lead.profile || {};
  const place = [p.city, p.state, p.country].filter(Boolean).join(', ');
  const trade = [p.industry, p.subindustry].filter(Boolean).join(' · ');
  const size = p.employee_estimate ? `${p.employee_estimate.toLocaleString()} employees` : p.employee_range ? `${p.employee_range} employees` : '';
  const parts = [place, trade, size].filter(Boolean);
  if (!parts.length) return '';
  return `<p class="subhead">${parts.map(x => `<span>${esc(x)}</span>`).join('')}</p>`;
}

// Is this the kind of company this vendor normally sells to? One number, on the
// company, never mixed into a play's score.
function fitBadge(fit) {
  if (!fit || typeof fit.score !== 'number') {
    return `<span class="dx-score dx-score--unknown">
      <span class="dx-score-value">--</span><span class="dx-score-label">Fit unknown</span></span>`;
  }
  const pct = Math.round(fit.score * 100);
  const cls = pct >= 70 ? 'now' : pct >= 40 ? 'mid' : 'low';
  const why = [fit.why, ...(fit.reasons || []), ...(fit.disqualifiers || [])].filter(Boolean).join('\n');
  return `<span class="dx-score dx-score--${cls}" title="${esc(why)}">
    <span class="dx-score-value">${pct}</span><span class="dx-score-label">Company fit</span></span>`;
}

// Said out loud when fit and opportunity disagree. A strong play at a company
// the ICP dislikes is the anomaly worth surfacing, not an error to correct, and
// it is often the best lead in a territory precisely because every competitor
// is working the obvious segment and nobody is looking there.
function divergenceNote(d) {
  if (!d) return '';
  return `<div class="divergence divergence--${esc(d.kind)}">
    <div class="divergence-inner">${esc(d.note)}</div></div>`;
}

// The hero number: the strongest PLAY on this account, not a property of the
// account. Fit is a fact about the company and lives on the company card. The tooltip carries the
// arithmetic, because a rep who cannot see why will not trust it twice.
function opportunityBadge(op) {
  if (!op || typeof op.score !== 'number') return '';
  const band = op.band || '';
  const cls = band === 'call today' ? 'now' : band === 'worth a call' ? 'mid'
    : band === 'not yet assessed' ? 'unknown' : 'low';
  const shown = band === 'not yet assessed' ? '--' : op.score;
  return `<div class="opp ${cls}" title="${esc((op.why || []).join('\n'))}">
    <span class="opp-score">${shown}</span>
    <span class="opp-band">${esc(band)}</span>
  </div>`;
}

function jsonIsland(id, data) {
  const safe = JSON.stringify(data).replace(/</g, '\\u003c');
  return `<script type="application/json" id="${id}">${safe}</script>`;
}

// The nav, in the order a call actually goes. `key` doubles as the keyboard
// shortcut — a rep mid-call should not have to aim a mouse.
// ─── THE RAIL, GROUPED ───────────────────────────────────────────────────────
//
// Twelve equal boxes in one undifferentiated grid asked a rep to hold the whole
// map in their head. They do not: they think in stages. Who is this, what do we
// sell them on, how do we reach them, what happens when they answer, who do we
// already know, and then the catch-all.
//
// So the rail is grouped by the question being asked, and each group carries a
// colour. The colour is not decoration. Mid-call a rep is looking for a region
// of the page, not reading labels, and a hue is found faster than a word.
//
// The keyboard keys deliberately do NOT change. The digits map to the order a
// call actually goes and a rep learns them with their fingers, so regrouping the
// boxes must not renumber them. Grouping is visual; the keys are muscle memory.
const GROUPS = [
  {
    id: 'account',
    label: 'The account',
    hint: 'Who they are and why this is the moment',
    tone: 'cyan',
  },
  {
    id: 'case',
    label: 'The case',
    hint: 'What hurts, and the angle you are taking',
    tone: 'orange',
  },
  {
    id: 'reach',
    label: 'Reaching them',
    hint: 'Every channel, arguing the same thing',
    tone: 'purple',
  },
  {
    id: 'live',
    label: 'When they answer',
    hint: 'Discovery, pushback, and what to say back',
    tone: 'green',
  },
  {
    id: 'relationship',
    label: 'The relationship',
    hint: 'Who you already know, and what is open',
    tone: 'yellow',
  },
  {
    // They answered. Everything from here is about the one angle that landed,
    // for the rep running the meeting and for the vendor people joining it.
    id: 'meeting',
    label: 'The meeting',
    hint: 'They responded. Prep for the call',
    tone: 'pink',
  },
  {
    id: 'anything',
    label: 'Anything else',
    hint: null,
    tone: 'accent',
  },
];

const PANELS = [
  { id: 'brief',     key: '1', group: 'account', label: 'Overview',    hint: 'Who they are, what changed' },
  { id: 'why',       key: '2', group: 'account', label: 'Why now',     hint: 'The trigger, and what it costs them' },
  // DRiX Forms only: what the prospect wrote on the form.
  { id: 'inquiry',   key: 'i', group: 'account', label: 'Their inquiry', hint: 'What they wrote on the form' },

  { id: 'pain',      key: '3', group: 'case', label: 'Pain points', hint: 'What hurts, ranked' },
  // Backward and forward looking sit together, because together they ARE the
  // case: what hurts now, and where they have said they are going. A letter
  // rather than a digit so the call-order keys stay where a rep's fingers
  // expect them.
  { id: 'direction', key: 'd', group: 'case', label: 'Direction',   hint: 'What they said they will do next' },
  // Letters, not digits. The digits map to the order a call actually goes and a
  // rep learns them with their fingers; inserting a strategy panel at 4 would
  // renumber everything after it and break that muscle memory mid-call.
  { id: 'strategies',key: 's', group: 'case', label: 'Strategies',  hint: 'Account strategy and outreach angle' },
  // DRiX Forms only: other products from the vendor's catalog this company may need.
  { id: 'also',      key: 'a', group: 'case', label: 'Also worth raising', hint: 'Other products this company may need' },

  // One group, because they are one argument delivered three ways. A rep who
  // sends the drip and then calls with a different angle has wasted both.
  { id: 'drip',      key: '7', group: 'reach', label: 'Email drip',  hint: 'The five emails' },
  { id: 'linkedin',  key: '8', group: 'reach', label: 'LinkedIn',    hint: 'Three DMs that support the email drip' },
  { id: 'call',      key: '5', group: 'reach', label: 'Call sprint', hint: 'What to get across, voicemail, attempt two' },
  // The rep's own one-off email: who it is to, where the deal is, what they want
  // to say. Talking points first, each tied to a fact, then the email on request.
  // It lives here, with the other ways of reaching them, and as a button in the
  // page header. A letter, so the call-order digits stay put.
  // The four direct messages, for a rep who does LinkedIn INSTEAD of the email
  // campaign. (The one-off "Write an email" is a floating button on the page.)
  { id: 'linkedin_solo', key: 'l', group: 'reach', label: 'LinkedIn only', hint: 'Four direct messages, no email campaign' },
  // The email, LinkedIn and call touches above, on one canvas in send order.
  { id: 'flow',      key: 'f', group: 'reach', label: 'Sequence map', hint: 'Every touch, in order, on one canvas' },

  // Everything used while someone is actually talking. Push Back is pinned
  // inside this group rather than floating below the rail, because the moment
  // it is needed is the moment there is no time to go looking for it.
  { id: 'questions', key: '4', group: 'live', label: 'Questions',   hint: 'Discovery blocks, with branches' },
  { id: 'objections',key: '6', group: 'live', label: 'Objections',  hint: 'What they say, what you say back' },

  { id: 'people',    key: 'w', group: 'relationship', label: 'Who you know', hint: 'Relationships here, and who to go after' },
  { id: 'deals',     key: 'o', group: 'relationship', label: 'Opportunities', hint: 'Open a play, record how it ended' },

  { id: 'prep',      key: 'm', group: 'meeting', label: 'Rep prep',     hint: 'What they bit on, and how to go deep on it' },
  { id: 'vendor',    key: 'v', group: 'meeting', label: 'Vendor brief', hint: 'For the vendor sales and technical people' },

  { id: 'ask',       key: '9', group: 'anything', label: 'Ask DRiX',    hint: 'Anything not covered' },
];

/**
 * A realistic lead, so the page can be opened and judged before any key is
 * configured. Shipping a demo is not decoration: nobody signs off on a UI they
 * have to imagine, and this one has to survive being shown to Arctic Wolf.
 */
function demoLead() {
  const lead = {
    demo: true,
    // A real extracted brand, so the point of the page is visible rather than
    // described. Industrial manufacturer: their site's own steel blue.
    brand: {
      ok: true,
      accent: '#1f5c8b',
      accent_text: '#1a4e77',
      accent_ink: '#ffffff',
      accent_wash: '#eef4f8',
      accent_edge: '#b9cfdf',
      source: 'theme-color',
      logo: null,
    },
    account: {
      company_name: 'Ridgeline Manufacturing',
      domain: 'ridgeline-mfg.com',
      employee_count: 840,
      industry: 'Industrial manufacturing',
      hq: 'Columbus, OH',
    },
    contact: { name: 'Dana Whitfield', title: 'Chief Financial Officer', role: 'finance' },
    role_profile: {
      title: 'Chief Financial Officer',
      headline: 'The CFO of a mid-sized, privately held manufacturer, usually the second most senior person in the building and the one who signs every check.',
      background: 'Typically came up through public accounting or plant controllership, often a CPA. In manufacturing they know the cost of a line stopping by the hour.',
      reports_to: 'The CEO or owner family, and the lender who holds the credit line and its covenants.',
      responsible_for: ['Cash, the credit line and covenant compliance', 'Month end close and the annual audit', 'Insurance renewals, including cyber cover', 'Usually IT, because nobody else owns it'],
      measured_on: ['Margin and cash conversion', 'A clean audit with no surprises', 'No unbudgeted spend'],
      keeps_them_up: ['Wiring money to a fake supplier', 'A ransomware outage stopping the plants', 'The cyber insurer raising the premium or declining the renewal', 'Owning security without a security person'],
      gets_them_promoted: ['Protecting margin through a bad quarter', 'Passing audit and renewal without findings', 'Turning a risk into a fixed, predictable cost'],
      career_next: 'A CFO seat at a larger or PE-backed manufacturer, or a board seat.',
      how_they_buy: 'Controls the budget outright up to a threshold, then needs the CEO. Wants a fixed monthly price and a reference from a similar plant.',
      earns_their_time: ['A specific dollar risk in their own terms', 'Something that helps the insurance renewal', 'A peer manufacturer who did it'],
      turns_them_off: ['Security jargon', 'Fear without a number', 'Anything that sounds like another headcount'],
      their_words: ['covenants', 'cash conversion', 'downtime cost', 'the renewal', 'controls'],
      context: { industry: 'Industrial manufacturing', subindustry: null, size: '250 to 1,000 employees', country: 'United States' },
    },
    solution: { name: 'Arctic Wolf', url: 'https://arcticwolf.com' },
    fit: { score: 0.88, why: '840 employees, no in-house SOC, security team of four' },

    brief: {
      headline: 'They are hiring their first security analyst, four months after a supplier invoice fraud.',
      background: 'Ridgeline runs six plants across the Midwest and did roughly $310M last year. '
        + 'IT is nine people; four of them touch security as part of a wider remit. There is no '
        + 'security operations centre and no after-hours coverage, a plant that runs three shifts '
        + 'is monitored by people who work one.',
      whats_going_on: [
        { when: '11 days ago', what: 'Posted for a Security Analyst, first such role in the company\'s history.' },
        { when: '4 months ago', what: 'Disclosed a business email compromise: a supplier\'s bank details were changed by email and two payments went out.' },
        { when: '7 weeks ago', what: 'Announced acquisition of a 90-person fabricator in Indiana.' },
      ],
      why_they_care: 'Dana signed off on the payments that went to the wrong account. She now owns '
        + 'a security budget she did not ask for, and an acquisition that doubles the number of '
        + 'systems nobody is watching overnight.',
    },

    why_now: {
      trigger: 'Security Analyst req opened 11 days ago',
      consequence: 'They have already decided this is a real problem and already agreed to spend on it. '
        + 'What they may not have priced is that one hire does not cover nights, weekends or the '
        + 'plant that runs at 3am.',
      cost_questions: [
        'How long has that role been open?',
        'Once you fill it, who covers the hours that one person is not working?',
        'What is that role costing you fully loaded, before you get any coverage at all?',
      ],
      proof_if_asked: 'The posting itself, on their careers page, dated the 3rd.',
      // The demo has to show the read, because the read is the part of Why now
      // a rep actually uses. A panel that states a consequence and stops leaves
      // them holding a fact with no move.
      read: 'A req open this long is not a hiring problem, it is a coverage problem that '
        + 'already has an owner. Somebody at Ridgeline is absorbing those nights on top of '
        + 'their own job, and has been since the req opened.',
      next: 'Find out who is carrying it. That person is your champion, because they are '
        + 'the one paying for the gap in evenings.',
      confidence: 'call today',
      confidence_why: ['dated event, 11 days old', 'owned by the person we are calling', 'corroborated by a second signal'],
      strength: 'opener',
      supporting: [
        { signal: 'breach_history', consequence: 'They were already hit once, and Dana approved the payments.' },
        { signal: 'email_security', consequence: 'A supplier can still change bank details by email and nobody would catch it.' },
      ],
    },

    pain: [
      { rank: 1, title: 'Nobody is watching overnight', detail: 'Three shifts run; one shift is monitored. The gap is not a policy problem, it is a headcount problem.', tier: 'company',
        opportunity_rating: 88, corroborated: true, urgency: 'high', pull: 'Risk-Reduction', inertia: 'Procedural Gravity', owner: 'IT Director',
        rating_why: ['urgency high (+40)', 'company level (+25)', 'lever Risk-Reduction (+8)', 'inertia Procedural Gravity (-10)', 'corroborated by a live signal (+15)'],
        owner_says: 'I am the escalation path at 3am, and I have been for two years.',
      },
      { rank: 2, title: 'Payment approval runs on email trust', detail: 'The BEC worked because the process assumes email is authentic. Nothing about that has changed.', tier: 'company',
        opportunity_rating: 71, corroborated: false, urgency: 'high', pull: 'Cost-Out', inertia: 'Political Cost', owner: 'CFO',
        rating_why: ['urgency high (+40)', 'company level (+25)', 'lever Cost-Out (+8)', 'inertia Political Cost (-14)'],
      },
      { rank: 3, title: 'An acquisition doubles the estate', detail: 'Ninety more people and an unknown network, landing on a team of four.', tier: 'company',
        opportunity_rating: 64, corroborated: true, urgency: 'medium', pull: 'Growth', inertia: 'Market Dynamics', owner: 'IT Director',
        rating_why: ['urgency medium (+24)', 'company level (+25)', 'lever Growth (+8)', 'inertia Market Dynamics (-6)', 'corroborated by a live signal (+15)'],
      },
      { rank: 4, title: 'One hire will not fix coverage', detail: 'Mid-market manufacturers routinely hire a first analyst and discover 24/7 was never one person\'s job.', tier: 'subindustry',
        opportunity_rating: 29, corroborated: false, urgency: 'medium', inertia: 'No Forcing Function', owner: 'IT Director',
        rating_why: ['urgency medium (+24)', 'subindustry level (+12)', 'inertia No Forcing Function (-15)'],
      },
    ],

    // Five angles, persona x pain. The first is the anchor everything else
    // follows, which is what stops the call and the drip telling two stories.
    // The hero is the strongest PLAY, inherited from strategy s1 below. Fit is
    // deliberately absent from it and lives on the company card instead.
    opportunity: {
      score: 90, band: 'call today',
      components: { pain: 40, specificity: 30, corroboration: 15, freshness: 10 },
      why: [
        'pain rated 88/100 (+40)',
        'company level (+30)',
        'corroborated by a detected signal (+15)',
        'trigger is fresh (+10)',
      ],
    },
    divergence: null,

    // The sparring vocabulary, so the demo shows the plug in as a rep sees it.
    drills: [
      { id: 'question', label: 'This question', brief: 'The buyer answers your question the way a real one would: partially, defensively, or with a question back.' },
      { id: 'objection', label: 'This objection', brief: 'The buyer raises this objection in their own words. Answer it.' },
      { id: 'strategy', label: 'This play', brief: 'You open on this angle. The buyer reacts, and keeps reacting.' },
      { id: 'pitch', label: 'Elevator pitch', brief: 'Thirty seconds on what you do and why it matters to them. No prompt, no warm up.' },
    ],
    difficulties: [
      { id: 'friendly', label: 'Friendly', note: 'Engaged, gives you room, asks real questions.' },
      { id: 'normal', label: 'Normal', note: 'Busy and unconvinced. The default, because it is the common case.' },
      { id: 'hostile', label: 'Hostile', note: 'Short, interrupts, wants you off the phone.' },
    ],
    stances: [
      { id: 'friendly', label: 'Friendly', note: 'On board, and helps you sharpen it.' },
      { id: 'normal', label: 'Normal', note: 'Weighs both sides evenly and asks what would decide it.' },
      { id: 'hostile', label: 'Hostile', note: 'Pushes back hard. Assumes it is wrong until proven otherwise.' },
    ],

    // One play still running and one already lost, so the panel shows both
    // halves of its job without a database.
    opportunities: [
      { id: 1, strategy_id: 's1', strategy_title: 'Buy the night shift, not a platform',
        target_persona: 'CTO/IT', pain_anchor: 'Overnight coverage', pain_tier: 'company',
        strategy_force: 'counter_inertia', opportunity_score: 90,
        stage_reached: 'meeting_held', outcome: null },
      { id: 2, strategy_id: 's4', strategy_title: 'Pass the audit before it is asked for',
        target_persona: 'Risk/Compliance', pain_anchor: 'Customer security reviews',
        pain_tier: 'subindustry', strategy_force: 'economic_pull', opportunity_score: 47,
        stage_reached: 'evaluating', outcome: 'lost_to_no_decision', competitor: null },
    ],
    outcome_vocab: [
      { id: 'won', category: 'won', means: 'They bought. The play worked.', requires: null },
      { id: 'lost_to_competitor', category: 'lost', means: 'They bought from someone else.', requires: 'competitor' },
      { id: 'lost_to_no_decision', category: 'lost', means: 'They chose the status quo.', requires: null },
      { id: 'lost_to_alternative', category: 'lost', means: 'They solved it another way.', requires: null },
      { id: 'ghosted', category: 'no_decision', means: 'They went dark.', requires: null },
      { id: 'disqualified', category: 'no_decision', means: 'We ended it.', requires: null },
    ],
    stages: ['no_contact', 'contacted', 'meeting_held', 'evaluating', 'proposal', 'procurement'],
    profile: {
      industry: 'Industrial manufacturing',
      subindustry: 'Automotive components',
      // Must agree with account.hq and account.employee_count above. A hero that
      // contradicts the panel three inches below it is the fastest way to lose a
      // room, and this demo exists to be shown to Arctic Wolf.
      city: 'Columbus', state: 'Ohio', country: 'United States',
      employee_estimate: 840,
      one_liner: 'Contract manufacturer of stamped and machined components for automotive and industrial OEMs.',
      description: 'Ridgeline Manufacturing makes precision metal components for automotive and industrial equipment manufacturers. Its six Midwest plants support production programs that run across multiple shifts. The company is based in Columbus, Ohio, United States.',
      products_services: ['Metal stamping', 'Precision machining', 'Production assembly'],
      target_customers: 'Automotive and industrial equipment manufacturers',
      markets_served: ['United States'],
      leadership: [], partnerships: [], sources: [], gaps: ['Named leadership', 'Partner relationships'],
      source: 'demo', status: 'partial',
    },
    chosen_strategy_id: 's1',
    strategies: [
      { id: 's1', title: 'Buy the night shift, not a platform', target_persona: 'CTO/IT', pain_anchor: 'Overnight coverage',
        strategy_force: 'counter_inertia', confidence: 82,
        // Two ways in, on the PLAY. The pairing changes with the play, so this
        // one pairs the CTO with the CFO who signs; the talent play below would
        // pair differently. Both are pitched directly, on their own stake, so
        // that when they talk to each other they already agree. Neither is a
        // fallback and neither carries the argument for the other.
        ways_in: {
          primary: {
            title: 'CTO/IT',
            why: 'He owns the gap and has already tried to close it by hiring.',
            says: 'I have had that req open since March.',
            pull: 'Risk-Reduction',
            inertia: 'Procedural Gravity',
          },
          secondary: {
            title: 'CFO/Finance',
            why: 'She approved the headcount that has not been fillable, so the unfilled req is her line too.',
            says: 'I budgeted for a person we cannot seem to find.',
            pull: 'Cost-Out',
            inertia: 'Sunk Cost',
            goal: 'Sell them on their own stake, not on the CTO’s. When the two of '
              + 'them discuss it, they should already agree.',
          },
        },
        explanation: 'Ridgeline does not need convincing the gap exists. They need a way to close it that does not depend on hiring three analysts they cannot find.',
        customer_pain: 'One person is the escalation path at 3am, and has been for two years.',
        first_step: 'A 30 day watch on the plant network only, reporting to the IT Director they already have. No rip and replace.',
        pain_tier: 'company',
        opportunity: { score: 90, band: 'call today', components: { pain: 40, specificity: 30, corroboration: 15, freshness: 10 },
          why: ['pain rated 88/100 (+40)', 'company level (+30)', 'corroborated by a detected signal (+15)', 'trigger is fresh (+10)'] } },
      { id: 's2', title: 'Make the next invoice fraud impossible', target_persona: 'Finance/CFO', pain_anchor: 'Payment approval',
        strategy_force: 'economic_pull', confidence: 74,
        explanation: 'The wire fraud already cost real money once. The CFO owns both the loss and the process that allowed it.',
        customer_pain: 'Approval still assumes an email is who it says it is.',
        first_step: 'Walk the payment approval path with finance and mark every point where identity is assumed rather than verified.',
        pain_tier: 'company',
        opportunity: { score: 72, band: 'call today', components: { pain: 32, specificity: 30, corroboration: 0, freshness: 10 },
          why: ['pain rated 71/100 (+32)', 'company level (+30)', 'nothing independently confirms it (+0)', 'trigger is fresh (+10)'] } },
      { id: 's3', title: 'De-risk the Indiana integration', target_persona: 'Executive/C-Suite', pain_anchor: 'Acquisition load',
        strategy_force: 'balanced', confidence: 68,
        explanation: 'The acquisition has a date on it. That date is the only forcing function on this account.',
        customer_pain: 'Ninety more people and an unknown network land on a team of four.',
        first_step: 'Assess the acquired estate before close, so day one is not the first time anyone looks at it.',
        pain_tier: 'company',
        opportunity: { score: 84, band: 'call today', components: { pain: 29, specificity: 30, corroboration: 15, freshness: 10 },
          why: ['pain rated 64/100 (+29)', 'company level (+30)', 'corroborated by a detected signal (+15)', 'trigger is fresh (+10)'] } },
      { id: 's4', title: 'Pass the audit before it is asked for', target_persona: 'Risk/Compliance', pain_anchor: 'Customer security reviews',
        strategy_force: 'economic_pull', confidence: 61,
        explanation: 'Their automotive customers audit suppliers. A failed review costs contracts, not fines.',
        customer_pain: 'Security questionnaires get answered by whoever has time that week.',
        first_step: 'Take the last customer questionnaire they returned and mark every answer that would not survive being asked for evidence.',
        pain_tier: 'subindustry',
        opportunity: { score: 47, band: 'worth a call', components: { pain: 23, specificity: 14, corroboration: 0, freshness: 10 },
          why: ['pain rated 52/100 (+23)', 'subindustry level (+14)', 'nothing independently confirms it (+0)', 'trigger is fresh (+10)'] } },
      { id: 's5', title: 'Give the one analyst a team', target_persona: 'CTO/IT', pain_anchor: 'Key person risk',
        strategy_force: 'counter_inertia', confidence: 55,
        explanation: 'The quiet risk is that the person carrying this leaves. Replacing them costs more than covering them.',
        customer_pain: 'The escalation path is a single named human with no backup.',
        first_step: 'Ask what happens to coverage the week that person takes annual leave.',
        pain_tier: 'subindustry',
        opportunity: { score: 37, band: 'low priority', components: { pain: 13, specificity: 14, corroboration: 0, freshness: 10 },
          why: ['pain rated 29/100 (+13)', 'subindustry level (+14)', 'nothing independently confirms it (+0)', 'trigger is fresh (+10)'] } },
    ],

    questions: [
      { stage: 'Situation', question: 'Who picks up the phone when something looks wrong at two in the morning?',
        purpose: 'Establishes that coverage, not tooling, is the gap.',
        pain_it_targets: 'Nobody is watching overnight',
        tone_guidance: 'Genuinely curious. This is not a trick question and should not sound like one.',
        positive_responses: [
          { they_say: 'Honestly, nobody until the morning',
            you_say_points: ['common at their size', 'ask what the delay has cost so far'] },
          { they_say: 'Whoever is on call, but they are not a security person',
            you_say_points: ['on call is not the same as covered', 'ask how they decide it is serious'] },
        ],
        negative_responses: [
          { they_say: 'We have an MSP for that',
            you_say_points: ['do not argue the MSP', 'uptime and alerting are usually separate', 'What does yours commit to after hours?'] },
          { they_say: 'Our alerts go to a shared inbox',
            you_say_points: ['a shared inbox is nobody', 'ask who opened the last one, and when'] },
        ] },
      { stage: 'Problem', question: 'After the invoice issue, what changed about how payments get approved?',
        purpose: 'Finds out whether the fix was process, technology, or nothing.',
        pain_it_targets: 'Payment approval runs on email trust',
        tone_guidance: 'Curious, never accusatory. She approved those payments and may still be sore about it.',
        positive_responses: ['We added a callback step but it is not always followed', 'Not much, honestly'],
        negative_responses: ['We rebuilt the whole process', 'That is finance, not my area'] },
      { stage: 'Implication', question: 'When the Indiana site comes on, who is responsible for their systems on day one?',
        purpose: 'Makes the acquisition concrete as added load rather than an abstract risk.',
        pain_it_targets: 'An acquisition doubles the estate',
        tone_guidance: 'Matter-of-fact. Let the answer do the work.',
        positive_responses: ['Good question, we have not worked that out', 'Same four people'],
        negative_responses: ['They keep their own IT', 'That is eighteen months away'] },
    ],

    // Forward looking, both tiers. The demo has to be the product: it shipped a
    // read-aloud opener after the call panel moved to beats, and a demo showing
    // the old thing is how what we show a customer drifts from what exists.
    direction: {
      found: true,
      company: {
        found: true,
        summary: 'They have told shareholders they are consolidating two plants into one line and '
          + 'taking on a supplier they acquired in Indiana. Both are integration work with a date on it.',
        statements: [
          {
            tier: 'company',
            kind: 'expansion',
            what: 'They acquired a supplier in Indiana and said integration runs through next year.',
            quote: 'The integration of our Indiana operations will continue through fiscal 2027, '
              + 'including consolidation of information systems.',
            timeframe: 'through fiscal 2027',
            why_a_seller_cares: 'Two estates becoming one, on a deadline. That is when coverage gaps appear '
              + 'and when someone is already asking who owns what.',
            quotable: true,
            how_to_raise_it: 'They said this publicly, so quote it. "You mentioned ... on the call" is safe because they did.',
          },
        ],
        sources: [
          { url: 'https://example.com/ridgeline-annual-report-2026.pdf', kind: 'annual report', year: 2026, title: 'Annual report 2026' },
        ],
        searched: true,
        note: null,
      },
      industry: [
        {
          tier: 'subindustry',
          what: 'Cybersecurity requirements for defense supply chain manufacturers reach their final '
            + 'phase-in, with assessments required at contract award.',
          effective: 'phased through 2027',
          jurisdiction: 'United States (DoD)',
          who_it_applies_to: 'contractors and subcontractors handling controlled unclassified information',
          source: 'US Department of Defense',
          url: 'https://example.com/cmmc-phase-in',
          // A pattern, never a finding. They may already be assessed, and
          // implying otherwise to someone who handled it last year is the same
          // failure as telling a CTO their own DMARC policy.
          how_to_raise_it: 'Most manufacturers with defense work are somewhere in the phase-in right now. '
            + 'Is that something Ridgeline is having to work through, or is it already behind you?',
          quotable: false,
        },
      ],
      note: null,
    },

    call: {
      // The demo has to be the product. It shipped a word for word opener after
      // the call panel moved to beats, and a demo that shows the old thing is
      // how the thing shown to a customer stops matching the thing that exists.
      must_land: [
        'They are covering nights with people who have day jobs, and that is a decision they made by default',
      ],
      beats: [
        {
          beat: 'Open on the analyst req, ask what made now the moment',
          why: 'A first security hire is a decision someone had to justify. Dana signed it off, so she knows the reason.',
          key_phrases: ['first security analyst', 'what made now the moment'],
          exact_words: null,
        },
        {
          beat: 'Name the pattern, do not claim it about them',
          why: 'Most finance leads get here after something already went wrong. Said as a pattern it invites a story; said as an observation it reads as a guess about their internals.',
          key_phrases: ['most finance leads I talk to', 'was that true here too'],
          exact_words: null,
        },
        {
          beat: 'Ask who is covering nights until the analyst starts',
          why: 'This is the gap she cannot staff her way out of before the hire lands, and it is the one she has probably not priced.',
          key_phrases: ['until they start', 'nights and weekends'],
          exact_words: null,
        },
        {
          beat: 'If she asks what you actually do, stay inside the claim',
          why: 'This is the one place to use exact words. Improvising around coverage is how a rep promises something that is not true.',
          key_phrases: ['24/7 monitoring', 'our analysts, not yours'],
          exact_words: 'We monitor your environment around the clock with our own analysts, and we call you when something needs a decision.',
        },
        {
          beat: 'Ask for twenty minutes, name two windows',
          why: 'An open ask makes her do the arranging, which is the work she is already short of.',
          key_phrases: ['twenty minutes', 'Thursday or early next week'],
          exact_words: null,
        },
      ],
      avoid: [
        'Any claim about the size of her team. Nobody established it, and she will know instantly',
        'Saying you noticed something about their security posture. You noticed a job posting, nothing more',
      ],
      opener: 'Dana, I saw you are hiring your first security analyst. Most finance leads I talk to '
        + 'get to that decision after something already went wrong, and I wondered whether that was '
        + 'true here too. What made now the moment?',
      tone: 'Warm, unhurried, and genuinely asking. The question at the end is real, let her answer it.',
      voicemail: 'Dana, it is Alex at Arctic Wolf. I noticed you are hiring a security analyst and '
        + 'had a question about how you are covering nights until they start. Worth two minutes, '
        + 'I am on 614 555 0148.',
      attempt_two: {
        when: 'Day 16',
        approach: 'Different angle: the Indiana acquisition rather than the hire. If a gatekeeper '
          + 'answers, ask for whoever is handling IT integration for the acquisition, that is a '
          + 'question they can route without deciding anything.',
      },
    },

    objections: [
      { id: 'have_msp', canonical: 'Our MSP handles that',
        variants: ['our IT provider does that', 'we outsource it', 'we have a guy'],
        triggers: ['msp', 'provider', 'outsource', 'vendor'],
        prior: 0.42, predicted_for_account: true,
        really_means: 'Usually "I do not want to run another project", not a defence of the MSP.',
        counter_points: [
          'fair, most companies their size are there',
          'MSP contracts cover uptime, not 3am alerts',
          'usually two separate agreements',
          'not saying theirs is doing anything wrong',
        ],
        then_ask: 'When something does fire at 3am, who actually picks it up, and how do you find out it happened?',
        if_they_hold_points: [
          'stop pushing',
          'get the MSP renewal date and who signs it',
          'that date is worth more than winning this exchange',
        ],
        counter_stats: { trials: 34, confidence: 0.71, trusted: true, served_as: 'champion' } },
      { id: 'no_budget', canonical: 'No budget this year',
        variants: ['budget is frozen', 'we spent it on the hire', 'not until next fiscal'],
        triggers: ['budget', 'fiscal', 'spend', 'money'],
        prior: 0.31,
        counter_points: [
          'budget is committed, not absent',
          'it is going into one salary',
          'one salary buys about a third of the coverage',
        ],
        counter_stats: { trials: 19, confidence: 0.63, trusted: true, served_as: 'champion' } },
      { id: 'too_small', canonical: 'We are not a target',
        variants: ['nobody would bother with us', 'we are not big enough', 'we make parts'],
        triggers: ['target', 'small', 'bother'],
        prior: 0.18,
        counter_points: [
          'the invoice fraud was not aimed at them specifically',
          'that is the point, none of it is targeted now',
          'ask how it reached the approver at all',
        ],
        counter_stats: { trials: 3, confidence: 0.18, trusted: false, served_as: 'challenger' },
        unproven: true },
      { id: 'already_looking', canonical: 'We are already talking to someone',
        variants: ['we are evaluating options', 'we have a shortlist'],
        triggers: ['evaluating', 'shortlist', 'already talking'],
        prior: 0.22,
        counter_points: [
          'makes sense, do not fight it',
          'ask who else is on the list',
          'offer where we genuinely differ, not that we are the only option',
        ],
        counter_stats: { trials: 0, confidence: 0, trusted: false },
        unproven: true, vendor_written: true },
    ],

    drip: [
      { step: 1, label: 'Initial Outreach', send_day: 'Day 1',
        subject: 'The analyst req, and the 3am question',
        body: 'Dana,\n\nI saw Ridgeline is hiring its first security analyst. That is usually a decision '
          + 'that gets made after something happens rather than before.\n\nThe part that catches most '
          + 'manufacturers out is that one analyst covers about a third of the week. The plants run '
          + 'three shifts; the analyst works one.\n\nWorth a short conversation about how you are '
          + 'covering the other two?\n\nAlex',
        purpose: 'Establish the coverage gap without pitching anything.',
        if_no_response: 'Move to the acquisition angle in email 2 rather than repeating this one.' },
      { step: 2, label: 'Value-Add Follow-Up', send_day: 'Day 4',
        subject: 'What the Indiana deal adds',
        body: 'Dana,\n\nFollowing on from the analyst question, the acquisition you announced in '
          + 'the spring adds ninety people and a network your team has never seen.\n\nThat usually '
          + 'lands on the same four people who were already stretched. No ask here, just the thing '
          + 'I would want on my own list.\n\nAlex',
        purpose: 'Add a second, independent pressure without asking for anything.',
        if_no_response: 'Sharpen to the payments angle, it is the one she personally owns.' },
      { step: 3, label: 'Pain-Point Trigger', send_day: 'Day 8',
        subject: 'The supplier payment question',
        body: 'Dana,\n\nOne question I keep asking finance leads: if a supplier emailed new bank '
          + 'details tomorrow, who would pick up the phone and check before it went out?\n\nFor most '
          + 'companies the honest answer is nobody, and it is nobody\'s fault, there is no step in '
          + 'the process that requires it.\n\nAlex',
        purpose: 'The pain she personally signed off on, asked as a process question rather than an accusation.',
        if_no_response: 'Switch to peer proof in email 4.' },
      { step: 4, label: 'Social Proof & Nudge', send_day: 'Day 14',
        subject: 'How Kessler handled the same gap',
        body: 'Dana,\n\nKessler Industrial, similar size, four plants, hit the same wall last year, '
          + 'hired an analyst, then realised nights and weekends were still uncovered.\n\nHappy to '
          + 'walk you through what they did instead. Fifteen minutes, and I will send the summary '
          + 'either way.\n\nAlex',
        purpose: 'Peer story plus a specific, low-friction ask.',
        if_no_response: 'Break up cleanly in email 5.' },
      { step: 5, label: 'Breakup', send_day: 'Day 21',
        subject: 'Closing the loop',
        body: 'Dana,\n\nI have not heard back, which usually means the timing is wrong rather than '
          + 'the topic.\n\nI will stop here. If the analyst search stalls or the Indiana integration '
          + 'gets closer, I am easy to find.\n\nAlex',
        purpose: 'Leave without begging, and leave a reason to come back.',
        if_no_response: 'Stop. Re-enter only on a new trigger.' },
    ],

    linkedin: [
      { day: 2, action: 'connect',
        note: 'Dana, saw the analyst req at Ridgeline. I spend most of my time with manufacturers '
          + 'working out night and weekend coverage, so it caught my eye. Happy to be a useful '
          + 'connection either way.' },
      { day: 10, action: 'engage',
        angle: 'She reposted the Indiana acquisition announcement. Comment on the integration '
          + 'challenge specifically, not the deal, and keep it about operations, not security.' },
    ],

    proof_if_asked: [
      { signal: 'open_roles', proof: 'The Security Analyst posting on their careers page, dated the 3rd.' },
      { signal: 'breach_history', proof: 'Their own customer notification, published in April.' },
      { signal: 'news', proof: 'The acquisition press release, and local coverage in Columbus Business First.' },
    ],
  };
  // The sequence map, woven by the real cadence.weave from the demo's own
  // emails and LinkedIn touches, with calls on the days cadence.js schedules
  // them (6 and 16). Required here, not at the top, so loading this module
  // never pulls the whole cadence stack in.
  lead.timeline = require('./cadence').weave(lead.drip, lead.linkedin,
    [{ day: 6, attempt: 1 }, { day: 16, attempt: 2 }]);
  return lead;
}

/**
 * What is being sold, and the play being run with it. Pinned to the top of
 * every panel so nobody (a rep a week later, or someone opening a shared link)
 * has to remember what was picked.
 */
function solutionLabel(sol) {
  if (sol?.name) return sol.name;
  let u; try { u = new URL(sol?.url || ''); } catch { return ''; }
  const host = u.hostname.replace(/^www\./, '');
  // The last readable part of the product page's address, as words.
  const seg = u.pathname.split('/').filter(Boolean).pop() || '';
  const words = seg.replace(/\.[a-z]+$/i, '').replace(/[-_]+/g, ' ').trim();
  if (!words || /^\d+$/.test(words)) return host;
  const titled = words.split(' ').map(w => (w.length <= 3 && /^(and|or|of|for|the|to|in)$/i.test(w))
    ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1)).join(' ');
  return `${titled} (${host})`;
}

function playStrip(lead) {
  // A research-only build stores the top rated play as chosen, but nobody has
  // picked it yet, so it must not be shown as the strategy.
  const waiting = Boolean(lead.requested && !Object.values(lead.requested).some(Boolean));
  const st = waiting ? null : (lead.strategies || []).find(s => s.id === lead.chosen_strategy_id);
  // A whole product line: each strategy names the product it leads with, so
  // that product is what is being sold, next to the vendor.
  const vendor = solutionLabel(lead.solution);
  const product = String(st?.product || '').trim();
  const sold = product && !vendor.toLowerCase().includes(product.toLowerCase())
    ? (vendor ? `${vendor} · ${product}` : product) : vendor;
  if (!sold && !st && !(lead.strategies || []).length) return '';
  const detail = st ? [st.target_persona && `aimed at ${st.target_persona}`, st.pain_anchor && `pain: ${st.pain_anchor}`]
    .filter(Boolean).map(t => `<span class="ps-detail">${esc(t)}</span>`).join('') : '';
  return `
<div class="playstrip" id="playstrip">
  <div class="playstrip-inner">
    ${sold ? `<p class="ps-line"><span class="ps-label">Selling</span><span class="ps-value">${esc(sold)}</span></p>` : ''}
    <p class="ps-line ps-strategy"><span class="ps-label">Strategy</span>${st
      ? `<a class="ps-value ps-link" href="#strategies" data-goto="strategies">${esc(st.title)}</a>${detail}`
      : '<span class="ps-value ps-none">Not chosen yet</span>'}</p>
  </div>
</div>`;
}

/**
 * The prospect's colours, as CSS custom properties on :root.
 *
 * Injected inline rather than written into a stylesheet because they differ per
 * lead — this IS the per-page identity. Every value is validated as a hex before
 * it reaches the document; a brand colour comes from a third-party website, so
 * it is untrusted input like anything else.
 */
function brandStyle(b) {
  if (!b?.ok) return '';
  const hex = v => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? v : null);
  const vars = {
    '--accent': hex(b.accent),
    '--accent-text': hex(b.accent_text),
    '--accent-ink': hex(b.accent_ink),
    '--accent-wash': hex(b.accent_wash),
    '--accent-edge': hex(b.accent_edge),
  };
  const body = Object.entries(vars).filter(([, v]) => v).map(([k, v]) => `${k}:${v}`).join(';');
  return body ? `<style>:root{${body}}</style>` : '';
}

// The Push Back box belongs inside the group it is used with, not floating
// under the rail. Everything in that group is for the moment someone is
// actually talking, and so is this.
const PUSHBACK_HTML = `
    <div class="pushback">
      <label for="pb-input">Push back</label>
      <input id="pb-input" type="text" autocomplete="off" spellcheck="false"
             placeholder="What did they just say?">
      <div id="pb-suggest" class="pb-suggest" hidden></div>
      <!-- Asked the moment the rep commits, while they still remember. An
           observation nobody labels never enters the arithmetic. -->
      <div id="pb-landed" class="pb-landed" hidden></div>
      <p class="pb-hint">Type three letters. <kbd>&uarr;&darr;</kbd> to pick, <kbd>&crarr;</kbd> for the counter.</p>
    </div>`;

// Panels a shared (read-only, signed-out) page leaves out: they are the rep's
// private work or only do something for a signed-in rep.
const SHARED_HIDDEN = new Set(['people', 'deals', 'prep', 'vendor', 'ask']);

// Engage Lite (a lead from DRiX Forms) answers an inquiry, so the outreach
// panels go. The two inquiry panels only exist on such a lead.
const LITE_HIDDEN = new Set(['drip', 'linkedin', 'call', 'linkedin_solo', 'flow']);
const FORMS_ONLY = new Set(['inquiry', 'also']);

function renderNav(shared = false, lite = false) {
  return GROUPS.map((g) => {
    const boxes = PANELS.filter(p => p.group === g.id && !(shared && SHARED_HIDDEN.has(p.id))
      && !(lite ? LITE_HIDDEN.has(p.id) : FORMS_ONLY.has(p.id)));
    if (!boxes.length) return '';
    // The key is no longer printed on the box. It still works, and it is on the
    // tooltip so it stays discoverable, but twelve visible keycaps cost a line
    // of vertical space each to tell a rep something they either already know
    // with their fingers or will never look for mid-call.
    const buttons = boxes.map(p => `
        <button class="navbtn" data-panel="${p.id}" type="button" title="${esc(p.label)} (${p.key})">
          <span class="nb-label">${esc(p.label)}</span>
          <span class="nb-hint">${esc(p.hint)}</span>
        </button>`).join('');

    // data-tone carries the group's colour into CSS. One attribute rather than
    // a class per hue, so adding a group is a data change, not a stylesheet one.
    return `
    <section class="navgroup" data-tone="${g.tone}">
      <h2 class="ng-head">
        <span class="ng-label">${esc(g.label)}</span>
        ${g.hint ? `<span class="ng-hint">${esc(g.hint)}</span>` : ''}
      </h2>
      <div class="ng-boxes">${buttons}</div>
      ${g.id === 'live' && !shared ? PUSHBACK_HTML : ''}
    </section>`;
  }).join('');
}

/**
 * The document shell. Panels are rendered by the client from the JSON island —
 * server-rendering them too would double the payload for no gain, since none of
 * this is indexed and all of it is behind a session.
 */
function renderHtml(lead) {
  const a = lead.account || {};
  const c = lead.contact || {};
  const b = lead.brand || {};
  const name = a.company_name || a.domain || 'Account';

  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(name)} · DRiX Engage</title>
<!-- drix-ui first: it owns the palette and the components, and lead.css is only
     the furniture around them. Loading it second would let the shell win. -->
<link rel="stylesheet" href="/assets/drix-ui.css">
<link rel="stylesheet" href="/assets/lead.css">
${brandStyle(b)}
</head>
<body class="lead dx${lead.shared ? ' shared' : ''}">

<header class="topbar">
  ${lead.shared ? '<span class="brand">DRiX <span>Engage</span></span>' : '<a class="brand" href="/app">DRiX <span>Engage</span></a>'}
  <div class="topright">
    ${lead.demo ? '<span class="demo-badge">demo data</span>' : ''}
    ${!lead.demo && lead.account_id ? '<button type="button" id="share-btn" class="share-btn">Share a public link</button>' : ''}
  </div>
</header>
${lead.shared ? '' : `<div id="share-pop" class="share-pop" hidden>
  <p>Anyone with this link can read this whole lead page: the company, the strategies, the emails, the LinkedIn messages, the questions and the objections. They cannot change or run anything, and they do not see contacts, relationships or opportunities.</p>
  <div class="share-row"><input type="text" id="share-url" readonly aria-label="Public link"><button type="button" id="share-copy" class="share-btn">Copy link</button></div>
  <p id="share-msg" class="share-msg" role="status"></p>
</div>`}

<!-- The company, and the one number that says whether this is the kind of
     company this vendor sells to at all. Fit is a fact about the COMPANY and
     lives here only; opportunity is a fact about a PLAY and lives on the
     strategy cards. -->
<div class="hero">
  <div class="hero-inner">
    ${b.logo ? `<img class="mark" src="${esc(b.logo)}" alt="" loading="lazy" onerror="this.remove()">` : ''}
    <div class="hero-text">
      <h1 class="company">${esc(name)}</h1>
      ${subheads(lead)}
      <p class="whom">${c.name ? `<b>${esc(c.name)}</b>` : 'No named contact'}${c.title ? ` · ${esc(c.title)}` : ''}
        ${a.domain ? `<span class="dom">${esc(a.domain)}</span>` : ''}</p>
    </div>
    ${fitBadge(lead.fit)}
  </div>
</div>

${playStrip(lead)}

${divergenceNote(lead.divergence)}

<div class="shell">
  <main id="panel" class="panel" tabindex="-1"><!-- rendered client-side --></main>

  <aside class="rail">
    <nav id="nav">${renderNav(lead.shared, Boolean(lead.forms))}</nav>

  </aside>
</div>

${jsonIsland('lead-data', lead)}
<script src="/assets/pushback.js"></script>
<script src="/assets/waiting-quotes.js"></script>
<script src="/assets/lead.js"></script>
</body></html>`;
}

module.exports = { renderHtml, demoLead, PANELS, esc };
