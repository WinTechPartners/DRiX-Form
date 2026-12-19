// cadence.js — the panels that were empty, and the channel DRiX was missing.
//
// ─── WHAT ALREADY EXISTED, AND WHAT DID NOT ──────────────────────────────────
//
// Brain's discovery-intel already returns the whole Ready Lead in ONE call:
//
//   { painIndicators[4], questions[3], emailCampaign[5] }
//
// So Pain points, Questions and Drip were never missing capability — they were
// missing a function call. This is that call.
//
// What genuinely did not exist is the rest of the cadence. Brain's Day 1/4/8/14/21
// timeline has exactly one channel on it: email. No LinkedIn touch, no phone
// touch, and the question blocks are generated but never attached to the call
// where a rep would use them. That is the gap DRiX Engage exists to close, and it
// is the only thing in this file that is genuinely new.
//
// ─── WHEN THIS RUNS ──────────────────────────────────────────────────────────
//
// At BUILD time, on the cron, never on page load. Discovery intel is a 16k-token
// generation; the lead page's whole promise is that no panel waits for anything.
// So this produces a blob, the blob is stored, and the page reads it.
//
// ─── THE CONTINUITY RULE ─────────────────────────────────────────────────────
//
// The new touches take the SAME chosen strategy, the SAME pain anchor and the
// SAME contact title as the emails. DRiX-Mail already enforces continuity within
// email ("the 5 emails are ONE accumulating case, not five independent pitches").
// If the Day 2 LinkedIn note and the Day 6 call do not build on the same thread,
// the prospect gets one story by email and a different one by phone, and the
// whole sequence reads as spam from two people.

'use strict';

const brain = require('@drix/question-blocks/src/brain');
const consequence = require('@drix/consequence/src/consequence');
const complete = require('@drix/support/src/complete');
const sanitize = require('@drix/support/src/sanitize');
const dripWriter = require('@drix/drip-campaign/src/drip');
const mail = require('@drix/support/src/mail-client');
const landing = require('@drix/landing-page/src/landing');
const linkedinWriter = require('@drix/drip-campaign/src/linkedin');
const linkedinSolo = require('@drix/linkedin-direct/src/linkedin-solo');
const strategyCore = require('@drix/support/src/strategy-core');
const personClient = require('@drix/support/src/person-client');

// Where the new touches sit relative to Brain's email days (1, 4, 8, 14, 21).
// Deliberately BETWEEN emails rather than on top of them: two contacts on the
// same day from the same person reads as automation, which is precisely the
// impression that loses the account.
const INTERLEAVE = [
  { day: 2,  channel: 'linkedin', action: 'connect', after_email: 1 },
  { day: 6,  channel: 'call',     attempt: 1,        after_email: 2 },
  { day: 10, channel: 'linkedin', action: 'engage',  after_email: 3 },
  { day: 16, channel: 'call',     attempt: 2,        after_email: 4 },
];

const QUESTION_TOPUP_PROMPT = `You are finishing a discovery question set that was cut off mid-generation.

You are given the questions that already exist and the stages still needed. Write ONLY the missing stages.

- Do NOT rewrite or duplicate a question that already exists. The rep sees both.
- Each question must be specific enough that the prospect thinks "this person researched my company."
- A question may reference what the company says PUBLICLY about itself. It may never assert something about their internal operation. Ask, do not tell.
- purpose explains the strategic reason behind asking, not the obvious one.
- The stages flow as one conversation: OPENING reveals the pain, DEEPENING quantifies it, ADVANCEMENT gets the prospect to envision the change.

Return ONLY valid JSON, no markdown fences:
{"questions":[{"stage":"<the stage you were asked for>","question":"...","purpose":"...","pain_it_targets":"...","tone_guidance":"...","positive_responses":[{"response":"...","next_step":"..."},{"response":"...","next_step":"..."}],"neutral_negative_responses":[{"response":"...","pivot":"..."},{"response":"...","pivot":"..."}]}]}`;

const DRIP_TOPUP_PROMPT = `You are finishing an email drip that was cut off mid-generation. You write the emails that are missing.

The five emails are ONE accumulating case, not five independent pitches that happen to share a pain. Each email after the first must explicitly build on a specific point raised in an earlier email, and you are shown which emails already exist so you can do exactly that.

- Do NOT rewrite or restate an email that already exists.
- Never invent a specific incident, figure, date, or system. If you were not given it, do not assert it.
- Write to the named role. A drip that would read the same to any title on the org chart has failed.
- Later emails get shorter and the ask gets more direct, never more desperate.
- No dashes as sentence punctuation. Use commas, colons, periods or parentheses.

Return ONLY valid JSON, no markdown fences:
{"emails":[{"step":2,"label":"Email 2","send_day":"Day 4","subject":"...","body":"...","purpose":"<what this email is for>","if_no_response":"<what the next touch does>"}]}`;

const LINKEDIN_PROMPT = `You write the LinkedIn touches that sit between the emails in a sales cadence.

You are given the email drip that is already written and already sending, the account's pain points, the contact's role, and the trigger the whole sequence hangs on.

Return ONLY valid JSON, no markdown fences:
{
  "connect": {
    "note": "<the connection request note. HARD LIMIT 280 characters. Reference the trigger, not the product. No pitch, no ask, no link.>"
  },
  "engage": {
    "angle": "<what the rep should look for on their feed and what to say about it. One or two sentences of instruction TO THE REP, not copy to paste.>",
    "fallback": "<what to do if the contact has posted nothing worth engaging with — a specific alternative action, not 'skip'.>"
  }
}

NON-NEGOTIABLE:
- These touches must BUILD ON the emails, never repeat them. If email 1 raised the hiring req, the connection note may reference it in passing but must not re-argue it. The prospect sees both.
- The connection note is not a pitch. It earns the connection, nothing more. A note that asks for time gets declined and burns the channel.
- Never mention the product, the company you work for, or a meeting in the connect note.
- The engage angle is INSTRUCTION for a human, so write it as instruction: what to look for, and what to say. Do not write a comment to be pasted verbatim — a pasted comment reads as a bot and reflects on the rep personally.
- Under 280 characters for the note. Count them.`;

// A rep does not read a call. They have one.
//
// This used to return an opener to be spoken word for word, and a script has
// two failure modes that talking points do not. It is audible: the pacing goes
// flat, the rep tracks their place on the page instead of listening, and the
// prospect can hear all of it. And it does not survive contact: the moment the
// prospect interrupts, which is the normal case, the rep has lost their place
// and has nothing to fall back on. Beats bend. A script breaks.
//
// The exception is CLAIMS, and it is not a small one. When a rep improvises
// near a proof point they over-claim, and the QC on this very account caught
// exactly that: "most banks your size have someone" asserts a headcount nobody
// established. So anything asserting a capability, a number, or a customer
// result is carried verbatim and marked as such. Everything else is a beat.
//
// The word for word version still comes back, at the end, as `example`. It is
// there to show a rep what landing the beats sounds like, not to be read aloud,
// and the page says so.
const CALL_PROMPT = `You prepare a rep for a phone call. You do NOT write a script for them to read.

You are given: the trigger, what it costs THIS role specifically, the pain points, the discovery questions already prepared, the emails already sent by this point in the sequence, and how the previous call attempt went if there was one.

WHY BEATS AND NOT A SCRIPT

A read script is audible. The rep tracks their place on the page instead of listening, the pacing goes flat, and the prospect hears it. Worse, a script breaks the moment the prospect interrupts, which is the normal case, and then the rep has nothing. Your job is to make the rep ready to talk, not to give them something to perform.

So you return the THINGS THEY MUST GET ACROSS, in order, in their own words.

Return ONLY valid JSON, no markdown fences:
{
  "beats": [
    {
      "beat": "<the point to land, as a short phrase the rep can take in at a glance. Not a sentence to read out.>",
      "why": "<why this matters to THIS company and THIS role specifically, one line, for the rep>",
      "key_phrases": ["<2 to 4 words or short phrases worth actually using, because they are the customer's own language or the precise term>"],
      "exact_words": "<ONLY when this beat asserts a capability, a number, or a customer result. Then give the exact wording, because improvising near a claim is how a rep over-claims. Otherwise null.>"
    }
  ],
  "must_land": ["<the 1 or 2 things that, if the call achieves nothing else, have to land>"],
  "avoid": ["<traps specific to THIS account: a thing they must not assert, a word that will read as research they have not done>"],
  "example": "<LAST. One word-for-word version of the opening, 2 to 3 sentences, showing what hitting the first beats sounds like. A reference, not a line to read.>",
  "tone": "<one line of delivery guidance: how to say it, not what to say>",
  "voicemail": "<under 45 words spoken. Name, company, one reason, callback ask. No pitch.>",
  "if_gatekeeper": "<what to say to whoever answers instead. A question they can route without having to decide anything.>",
  "leads_with": "<which of the supplied signals the first beat leads on>"
}

RULES FOR BEATS

- Four to six beats. More than that is a script with bullet points in front of it.
- A beat is what to GET ACROSS, never a sentence to recite. "Name the fraud notice on their site, ask if the back end kept pace" is a beat. "Hi, I noticed your fraud notice and wanted to ask..." is a script.
- key_phrases are the words worth keeping: the customer's own language from their site, the precise industry term, the number that matters. They are not a sentence chopped up.
- The first beat must reference the trigger. The last beat must be the ask.
- Every beat must be specific to this company. A beat that would work for any company in the territory is filler, and you should return fewer, sharper beats instead.
- ASK, do not TELL. You may reference what the company says PUBLICLY about itself. You may never assert something about the inside of their operation: their team size, their tooling, what they are struggling with. Say "most companies in your position" and ask whether it is true for them.
- exact_words is for claims only. If you are filling it in for a beat that asserts nothing checkable, you are writing a script again.

CONTINUITY:
- By this day the contact has already received specific emails. Carry the SUBJECT forward, never the sending. Do not open by telling them you emailed: "I sent you a few notes" makes them feel they owe you a reply they did not give, and the honest answer to it is "sorry, I have been busy", which is a defensive start you then have to climb out of. Open on the thing itself, the way you would if the emails did not exist. Do not re-argue a point the emails already made.
- On attempt 2, do NOT repeat attempt 1's angle. They did not respond to it. Take a different one of the supplied signals.`;

/**
 * Everything the lead page's panels need, generated once and stored.
 *
 * @param account   { domain, company_name, employee_count }
 * @param contact   { name, title } — the named contact, whose ROLE angles everything
 * @param solution  from TDE
 * @param signals   summarised, from the pulse
 * @param callLLM   injected, per this repo's convention
 * @returns { pain, questions, drip, linkedin, calls, generated_at }
 */
// Branch replies arrive from discoveryIntel as prose, because that generator
// lives in the vendored brain at a frozen pin and cannot be re-prompted from
// here. They have the same problem the objection counters had: a rep glances at
// them with a prospect on the line and cannot read a sentence and speak at the
// same time.
//
// So they are converted here, once, at build time. One call for every branch on
// the page rather than one per branch: this runs on the cron, and a per-branch
// call would be thirty requests to rewrite thirty short strings.
//
// The trailing question is preserved verbatim as its own point. A question is
// asked word for word, and a badly worded question gets a badly worded answer.
const BRANCH_POINTS_PROMPT = `You are converting a sales rep's scripted replies into TALKING POINTS.

You are given a numbered list of replies a rep might give during discovery.

Return ONLY valid JSON, no markdown fences, exactly this shape:
{ "replies": [ {"i": 0, "points": ["<short phrase>", "..."]} ] }

RULES:
- 2 to 3 points per reply. Each is a short phrase, under about 10 words.
- NEVER a full sentence, never dialogue, never "I" and never quotation marks.
  A rep glances at these and says it in their own words.
- If the reply ends with a QUESTION the rep should ask, keep that question as the
  final point, written out in full and exactly as given. A question is asked word
  for word; everything leading up to it is not.
- Never add a claim, a number or a fact that is not already in the reply.
- Return one entry for every input index, in order. If a reply is empty, return
  an empty points array for it.`;

async function branchesToPoints(questions, callLLM) {
  const flat = [];
  for (const q of questions) {
    for (const key of ['positive_responses', 'negative_responses']) {
      for (const b of (q[key] || [])) {
        if (b.you_say) flat.push({ b, text: b.you_say });
      }
    }
  }
  if (!flat.length || typeof callLLM !== 'function') return questions;

  let parsed;
  try {
    parsed = await callLLM(BRANCH_POINTS_PROMPT,
      JSON.stringify({ replies: flat.map((f, i) => ({ i, reply: f.text })) }),
      { maxTokens: 2500, temperature: 0.2, retries: 1 });
  } catch (e) {
    // Degrade to the prose we already have. A thinner branch beats no branch,
    // and the renderer marks a long single point as prose so it is visible.
    console.warn(`[cadence] branch points failed: ${e.message}`);
    return questions;
  }

  for (const r of (parsed?.replies || [])) {
    const target = flat[Number(r.i)];
    if (!target) continue;
    const points = (Array.isArray(r.points) ? r.points : [])
      .map(x => String(x || '').trim()).filter(Boolean);
    if (points.length) target.b.you_say_points = points;
  }
  return questions;
}

async function buildCadence({
  account, contact, solution, signals = [], painGroups = null,
  chosenStrategy = null, strategies = null, profile = null, direction = null,
  // Whose emails these are. DRiX Mail files a campaign under the SENDING
  // company, so without this the drip cannot be written at all.
  senderDomain = null, repEmail = null,
  // Which deliverables were asked for: { drip, questions, linkedin, calls,
  // landing }. Null means all of them, which is every build that never chose.
  only = null,
  // Optional: told the name of each piece as it finishes (questions, drip, calls,
  // linkedin), so a page can show the build filling in. Never affects the build.
  onStage = null,
  // Also write the four LinkedIn-only messages (the strategy pick asks for this).
  withSolo = false,
  // What the other roles at this company are already being told: [{ role,
  // subjects, points }]. One company, one story: this role's copy is written
  // to reinforce theirs, never to contradict or repeat it. See otherRolesFrom.
  otherRoles = null,
}, callLLM) {
  if (typeof callLLM !== 'function') throw new Error('cadence: callLLM must be injected');
  const stage = (key) => { try { if (onStage) onStage(key); } catch { /* progress only */ } };
  const wants = only
    ? {
      drip: only.drip !== false, questions: Boolean(only.questions), linkedin: Boolean(only.linkedin), calls: Boolean(only.calls), landing: Boolean(only.landing),
      drip_count: only.drip_count || 5, linkedin_count: only.linkedin_count || 3,
      // Four standalone LinkedIn messages instead of the email campaign.
      linkedin_solo: Boolean(only.linkedin_solo),
    }
    : { drip: true, questions: true, linkedin: true, calls: true, landing: true, drip_count: 5, linkedin_count: 3 };

  const framed = consequence.translate(signals, { title: contact?.title });
  // The trigger has to belong to the play being written. The strongest signal on
  // the account is not a why-now for a story it has nothing to do with.
  const fits = (f) => consequence.fitsStrategy(f, chosenStrategy);
  const trigger = framed.openers.find(fits) || framed.support.find(fits) || null;

  // ── Pain, questions and the drip: one Brain call, not three ───────────────
  let intel = null;
  try {
    // The discovery call is the questions, so a build that did not ask for them
    // does not pay for the largest generation in the pipeline.
    intel = !wants.questions ? null : await brain.discoveryIntel.generateDiscoveryIntel({
      // The CUSTOMER's own profile. This used to pass solution?.atoms, so the
      // generator was told the vendor's battlecards were the prospect.
      customer: { name: account.company_name || account.domain, summary: account.summary || '', atoms: account.atoms || [] },
      solutionIntel: solution || null,
      painGroups,
      chosenStrategy,
      customerName: account.company_name || account.domain,
      customerWebsite: account.domain ? `https://${account.domain}` : null,
      industryName: account.industry || null,
    });
  } catch (e) {
    // Degrade to a thinner lead rather than no lead. A page with a call script
    // and no drip still beats a rep with nothing.
    console.warn(`[cadence] discovery intel failed for ${account.domain}: ${e.message}`);
  }

  // Pain comes from painIntel's GROUPED output, not discovery-intel's four
  // chips. painIntel returns { company_pain, subindustry_pain, industry_pain },
  // each entry carrying the persona who owns it, the urgency, the economic pull
  // and the inertia holding them still — which is the material a rep can
  // actually use. The four chips are a fallback for when painIntel did not run.
  const pain = painFrom(painGroups, intel, signals);

  // Each response is an OBJECT — { response, next_step } on the positive side and
  // { response, pivot } on the negative — not a string. Rendering them raw put
  // "[object Object]" on screen. The pivot is the valuable half: it is the exact
  // words to say when the prospect pushes back.
  const asBranch = (arr, followKey) => (Array.isArray(arr) ? arr : []).map(r => (
    typeof r === 'string' ? { they_say: r, you_say: '' }
      : { they_say: r.response || '', you_say: r[followKey] || r.next_step || r.pivot || '' }
  ));

  const questions = (intel?.questions || []).map(q => ({
    stage: q.stage || '',
    question: q.question || '',
    purpose: q.purpose || '',
    pain_it_targets: q.pain_it_targets || '',
    tone_guidance: q.tone_guidance || '',
    positive_responses: asBranch(q.positive_responses, 'next_step'),
    negative_responses: asBranch(q.neutral_negative_responses || q.negative_responses, 'pivot'),
  }));

  // The prompt orders exactly three questions, one per stage. When the model
  // hits its output cap mid JSON the salvage closes the braces and returns
  // whatever finished, which is how this page shipped with one question and no
  // emails. Ask for the stages that are missing rather than render a third of
  // a discovery flow.
  const STAGES = ['OPENING - Discovery', 'DEEPENING - Pain Exploration', 'ADVANCEMENT - Next Step'];
  const qFill = !wants.questions ? { list: questions } : await complete.topUp({
    have: questions,
    want: 3,
    label: `questions for ${account.domain}`,
    describe: q => `${q.stage}: ${q.question}`,
    ask: async (missing, existing) => {
      const out = await callLLM(QUESTION_TOPUP_PROMPT, JSON.stringify({
        company: account.company_name || account.domain,
        role: framed.role,
        chosen_angle: chosenStrategy || null,
        // Six, not three. The generator produces more than this now, and a
        // writer shown three pains writes three angles.
        pain_points: pain.slice(0, 6),
        questions_that_already_exist: existing,
        stages_still_needed: STAGES.slice(3 - missing),
      }), { maxTokens: 4000, temperature: 0.5, retries: 1 });
      return (out?.questions || []).map(q => ({
        stage: q.stage || '',
        question: q.question || '',
        purpose: q.purpose || '',
        pain_it_targets: q.pain_it_targets || '',
        tone_guidance: q.tone_guidance || '',
        positive_responses: asBranch(q.positive_responses, 'next_step'),
        negative_responses: asBranch(q.neutral_negative_responses || q.negative_responses, 'pivot'),
      }));
    },
  });
  questions.length = 0;
  questions.push(...qFill.list);

  // Prose replies become points a rep can glance at. One call for the whole
  // page, at build time, never on page load.
  if (wants.questions) await branchesToPoints(questions, callLLM);
  stage('questions');

  // ── ONE STRATEGY, THEN THE CHANNELS ──────────────────────────────────────
  //
  // Every channel used to decide for itself what this account's story was: the
  // facet map picked five angles, the LinkedIn writer picked four more, and
  // nothing checked that the two agreed. A prospect who got both read two
  // different arguments from one person.
  //
  // The core is arithmetic over research that already ran, so this costs no
  // model call and cannot fail the build. The arc it produces is the sequence,
  // and the LinkedIn touches hang off the email positions rather than off days
  // of their own.
  const core = strategyCore.buildStrategyCore({
    account, profile, solution, pain, strategies, chosenStrategy, trigger, signals,
    // The handoff carries a title ladder, not one title. The first is the one
    // this build writes in full; the rest are the arcs a rep can ask for.
    titles: Array.isArray(contact?.titles) && contact.titles.length
      ? contact.titles
      : [contact?.title].filter(Boolean),
  });
  const arc = strategyCore.arcForTitle(core, core.titles[0] || '');
  // ONE ARC PER TITLE, OFF THE ONE CORE.
  //
  // The emails and the LinkedIn track are written for the top title, because
  // copy costs a generation each. The other titles get their angle, their
  // objection and their five positions now, which is the expensive thinking,
  // so writing one of them later is a request rather than a research job.
  const roleArcs = Object.fromEntries(core.titles.map(t => [t, strategyCore.arcForTitle(core, t)]));

  // ── The five emails ──────────────────────────────────────────────────────
  //
  // The drip is written HERE, one standalone email at a time from a one-time
  // facet map: each email shows a different facet of the case and stands alone,
  // so any one can be written on request without the other four. DRiX Mail
  // wrote all five as one accumulating case, which is the opposite shape, so it
  // is no longer called for the drip.
  const fromMail = null;
  const written = !wants.drip ? null : await dripWriter.writeIndependentDrip({
    account,
    contact,
    role: framed.role,
    solution: solution || null,
    industry: profile?.industry || account.industry || null,
    subindustry: profile?.subindustry || null,
    pain,
    chosenStrategy,
    trigger,
    profile,
    // The locked five positions. The map plans inside them instead of choosing
    // its own.
    arc,
    otherRoles,
  }, { count: wants.drip_count }, callLLM);

  // discoveryIntel writes its own emailCampaign as the last key in its schema,
  // which is the first thing a truncated response loses. Last resort only.
  const candidate = written?.drip?.length ? written.drip : [];

  // Same truncation story as the questions. emailCampaign is the LAST key in
  // the discovery schema, so when the response is cut off it is the first thing
  // to vanish entirely, which is why this page showed no emails at all while
  // still showing a question. Write the ones that are missing rather than
  // present a five email drip that has two emails in it.
  const dFill = !wants.drip ? { list: [], asked_for: 0, complete: false } : await complete.topUp({
    have: candidate,
    want: wants.drip_count,
    label: `drip for ${account.domain}`,
    describe: e => `Day ${e.send_day}: ${e.subject} (${e.purpose})`,
    ask: async (missing, existing) => {
      const out = await callLLM(DRIP_TOPUP_PROMPT, JSON.stringify({
        company: account.company_name || account.domain,
        contact: contact ? { name: contact.name, title: contact.title, ...personClient.backgroundFor(contact) } : null,
        role: framed.role,
        chosen_angle: chosenStrategy || null,
        // Six, not three. The generator produces more than this now, and a
        // writer shown three pains writes three angles.
        pain_points: pain.slice(0, 6),
        trigger: trigger ? { evidence: trigger.evidence, consequence: trigger.consequence } : null,
        emails_that_already_exist: existing,
        how_many_to_write: missing,
        step_numbers_needed: Array.from({ length: missing }, (_, i) => candidate.length + i + 1),
      }), { maxTokens: 6000, temperature: 0.6, retries: 1 });
      return (out?.emails || []).map((e, i) => ({
        step: e.step || candidate.length + i + 1,
        label: e.label || `Email ${e.step || candidate.length + i + 1}`,
        send_day: e.send_day || `Day ${[1, 4, 8, 14, 21][(e.step || candidate.length + i + 1) - 1] || ''}`,
        subject: e.subject || '',
        body: e.body || '',
        purpose: e.purpose || '',
        if_no_response: e.if_no_response || '',
        source: 'top-up',
      }));
    },
  });

  const drip = dFill.list;
  stage('drip');
  // Named honestly. A rep who sees a thin drip should be able to find out
  // which engine wrote it and whether anything was rescued after a cut off.
  const engine = fromMail?.drip?.length ? 'drix-mail' : (written?.drip?.length ? 'sdr' : 'fallback');
  const dripSource = !drip.length ? 'none' : (dFill.asked_for ? `${engine} + top-up` : engine);
  const dripComplete = dFill.complete;
  // What the continuity and grounding checks caught.
  //
  // Run over whatever was written, by whichever engine. They were only applied
  // to the local writer, so DRiX Mail's output went unchecked and shipped an
  // email opening "I wanted to circle back", which is on the banned list for
  // the good reason that it tells the reader nothing has happened since the
  // last one. The rules are rules about the emails, not about who wrote them.
  //
  // Advisory: a flagged drip a rep can read and fix beats no drip at all.
  //
  // The grounding check needs to know what we actually supplied, so it is given
  // the same material the writer was. DRiX Mail's email 2 asserted "67% of
  // regional banks underestimate fraud exposure", a checkable number attributed
  // to nobody, and it went out unflagged. A real figure is the strongest thing
  // in a cold email and a fabricated one is the most expensive, which is why
  // this flags rather than deletes: the rep verifies it or cuts it.
  const grounding = { pain, profile, account, trigger, solution: solution || null };
  const dripWarnings = [
    ...(written?.warnings || []),
    ...dripWriter.checkFiller(drip),
    ...dripWriter.checkClaims(drip, grounding),
    // The frame, checked on the emails too. The rep opens a business
    // conversation; they do not describe the prospect's own estate back to
    // them. The rules said so for months and only two fields were ever checked.
    ...consequence.checkConstructions({
      email: drip.map(e => `${e.subject || ''} ${e.body || ''}`),
    }).map(h => `Email ${h.index + 1} ${h.why}: "${h.term}"`),
  ].filter((w, i, a) => a.indexOf(w) === i);

  // ── The channels Brain does not produce ──────────────────────────────────
  const context = {
    company: account.company_name || account.domain,
    contact: contact ? { name: contact.name, title: contact.title, ...personClient.backgroundFor(contact) } : null,
    role: framed.role,
    trigger: trigger ? { evidence: trigger.evidence, consequence: trigger.consequence } : null,
    // Six, not three. The generator produces more than this now, and a
        // writer shown three pains writes three angles.
        pain_points: pain.slice(0, 6),
    emails_already_sent: drip.map(e => ({ day: e.send_day, subject: e.subject, purpose: e.purpose })),
  };

  // Score every strategy on its own merits. Opportunity belongs to the PLAY:
  // the same company can carry a weak angle and a strong one at once, and a
  // single account-level number would hide exactly that.
  //
  // The play inherits tier, rating and corroboration from the pain it is
  // anchored on, which is why the anchor has to be matched back to the pain
  // list rather than scored from its own three-word label.
  // Freshness belongs to the play too: only a signal that fits its story can
  // make it urgent.
  const freshestFor = (st) => signals.find(s => consequence.fitsStrategy(s, st))?.freshness || 'unknown';
  const scoredStrategies = (Array.isArray(strategies) ? strategies : []).map((st) => {
    const anchored = matchPain(st.pain_anchor || st.title, pain);
    return {
      ...st,
      pain_tier: anchored?.tier || null,
      // Two ways in, and they belong to the STRATEGY rather than to the
      // account. A strategy is persona x pain, so the pair falls out of the
      // pain it is anchored to: that pain's two personas ARE the play's two
      // roles. A talent angle therefore pairs differently from a fraud angle,
      // and naming two titles once per account would be wrong on most plays.
      //
      // Neither is a fallback and neither is a messenger. Both are pitched
      // directly, on their own stake, so that when they talk to each other they
      // already agree and each hardens the other.
      //
      // WHICH OF THE TWO THE STRATEGY IS AIMED AT IS RESOLVED, NOT ASSUMED.
      //
      // strategyIntel picks target_persona and painIntel picks the pain's two
      // personas, separately, and it is told to spread personas across the five
      // plays. So a strategy can legitimately target the pain's SECOND persona.
      // Taking the title from the strategy and the rationale from the pain's
      // primary put one role's title next to another role's inner voice, with a
      // quote attributed to someone who never said it.
      ways_in: waysIn(st, anchored),
      opportunity: scoreOpportunity({
        painRating: anchored?.opportunity_rating ?? null,
        tier: anchored?.tier || null,
        corroborated: Boolean(anchored?.corroborated),
        freshness: freshestFor(st),
      }),
    };
  });

  const linkedin = wants.linkedin ? await buildLinkedIn(context, callLLM) : [];
  const calls = wants.calls ? await buildCalls(context, questions, framed, callLLM) : [];
  stage('calls');

  // ── The page the drip links to ───────────────────────────────────────────
  //
  // Built here because everything it needs is already in hand and the pass is
  // already making model calls, and because the alternative is generating it on
  // the request path. A prospect who followed a link from a cold email will not
  // wait through a model call to find out what we wanted, and a generation that
  // fails while they are looking at it fails in front of the one person it was
  // written for.
  //
  // It gets the CONSEQUENCE half of the trigger and never the evidence, same as
  // every other channel. Writing the audit down instead of speaking it does not
  // soften it, it makes it permanent and forwardable.
  // The four LinkedIn messages, written here rather than behind a button.
  //
  // They sat behind "Write the four messages" because they were added after the
  // build path existed. A rep had to press a button and wait, on every account,
  // for something the build already had every input for. LinkedIn is a peer of
  // the email drip, not an extra, so it is written when the drip is.
  let linkedinDrip = null;
  // A full build (a strategy picked, nothing narrowed) also writes the four
  // LinkedIn-only messages and keeps them apart from the three paired ones, so
  // they are ready when the rep opens that panel instead of written while they wait.
  const soloToo = withSolo && !only;
  let soloMessages = null;
  // LINKEDIN ONLY. Four standalone messages, each built on a different event at
  // the company, written when there is no email campaign for them to disagree
  // with. Marked so the page and the rewrite button know which set this is.
  if (wants.linkedin_solo || soloToo) {
    try {
      const solo = await linkedinSolo.buildLinkedInDrip({
        companyName: account.company_name || account.domain,
        sector: profile?.industry || account.industry || null,
        painPoints: pain.map(p => p.title).filter(Boolean).slice(0, 6),
        painTiers: painTiersFor(pain),
        role: framed.role,
        signals,
        direction,
        profile,
        whyNow: trigger?.consequence || null,
        sellerContext: solution?.summary || solution?.name || null,
        otherRoles,
      }, callLLM);
      soloMessages = solo ? { ...solo, mode: 'standalone' } : null;
      if (wants.linkedin_solo) linkedinDrip = soloMessages;
    } catch (e) {
      console.warn(`[cadence] standalone linkedin failed for ${account.domain}: ${e.message}`);
    }
  }
  try {
    linkedinDrip = !wants.linkedin ? linkedinDrip : await linkedinWriter.buildLinkedInDrip({
      companyName: account.company_name || account.domain,
      // THE SAME CASE AS THE EMAILS. Without this the writer had three "what is
      // happening" signal fields and no steer toward the chosen strategy, so it
      // built each message on whichever raw signal read the juiciest (a missing
      // CSP header, say) even when that has nothing to do with the strategy the
      // emails are actually arguing. alongside_email only ever said what NOT to
      // repeat; this says what story the three messages are still telling.
      chosenStrategy: chosenStrategy ? { title: chosenStrategy.title || null, why: chosenStrategy.customer_pain || chosenStrategy.why || null } : null,
      sector: profile?.industry || account.industry || null,
      painPoints: pain.map(p => p.title).filter(Boolean).slice(0, 6),
      // THE GROUPS, NOT A LIST OF TIER NAMES.
      //
      // This passed pain.map(p => p.tier), an array of the strings 'company',
      // 'subindustry' and 'industry'. The writer reads painTiers.company and
      // painTiers.subindustry off it, and an array has neither, so all three
      // tiers resolved to [] on every single build. The prompt then closed the
      // fourth message on "the sector_pattern supplied to you" and was supplied
      // nothing, which is the silent failure the comment in linkedin.js warns
      // about, reintroduced here when this call was moved into the build.
      painTiers: painTiersFor(pain),
      role: framed.role,
      // Backward looking: what the pulse dated. Forward looking: what they have
      // said they will do. Between them they are the "what is happening" the
      // four messages are supposed to be built on, and neither reached the
      // writer before, which is why it reached for the product instead.
      signals,
      direction,
      profile,
      whyNow: trigger?.consequence || null,
      sellerContext: solution?.summary || solution?.name || null,
      // WHICH EMAIL EACH TOUCH FOLLOWS.
      //
      // Positions 1, 3 and 5 of the arc carry a LinkedIn touch; the other two
      // do not, which is what keeps a contact off two channels on one day. The
      // subject and the planned points travel with it so the message can take a
      // different way in rather than restating the email the reader just had.
      pairedEmails: arc.filter(a => a.linkedin).map((a) => {
        const planned = (written?.facet_map || []).find(f => f.step === a.step) || null;
        const sent = drip.find(e => e.step === a.step) || null;
        return {
          step: a.linkedin.position,
          email_step: a.step,
          send_day: a.linkedin.send_day,
          facet: a.facet,
          subject: sent?.subject || null,
          // What the email actually said, so the message can carry the same story on.
          body: String(sent?.body || '').slice(0, 800),
          key_points: planned?.key_points || [],
        };
      }),
      otherRoles,
    }, callLLM);
  } catch (e) {
    // A thinner page, never a failed build. The button on the panel is still
    // there as a retry for exactly this case.
    console.warn(`[cadence] linkedin drip failed for ${account.domain}: ${e.message}`);
  }

  const landingPage = !wants.landing ? null : await landing.buildLanding({
    vendor: solution ? { name: solution.name || null, domain: solution.url || solution.domain || null } : null,
    company: account.company_name || account.domain,
    industry: profile?.industry || account.industry || null,
    role: framed.role,
    trigger: trigger ? { consequence: trigger.consequence } : null,
    // Six, not three. The generator produces more than this now, and a
        // writer shown three pains writes three angles.
        pain_points: pain.slice(0, 6),
    solution_summary: solution?.summary || '',
    solution_atoms: (solution?.atoms || []).slice(0, 40),
    // So the page continues the argument the emails started rather than
    // restating email one to someone who has already read all five.
    drip_subjects: drip.map(e => e.subject).filter(Boolean),
  }, callLLM);

  stage('linkedin');

  // "First only" is a delivery choice. The whole sequence was written, because
  // continuity and the fact checks depend on it, and what is kept is the first
  // of it. Warnings about the emails and messages that were dropped go too.
  const kept = (list, n) => (Array.isArray(list) ? list.slice(0, n) : list);
  const aboutKept = (w, n) => { const m = /^(?:Email|Step) (\d+)/.exec(w); return !m || Number(m[1]) <= n; };
  const dripKept = kept(drip, wants.drip_count);
  const dripWarningsKept = dripWarnings.filter(w => aboutKept(w, wants.drip_count));
  const linkedinDripKept = linkedinDrip && Array.isArray(linkedinDrip.messages) && wants.linkedin_count < linkedinDrip.messages.length
    ? { ...linkedinDrip, messages: kept(linkedinDrip.messages, wants.linkedin_count),
      warnings: (linkedinDrip.warnings || []).filter(w => aboutKept(w, wants.linkedin_count)) }
    : linkedinDrip;

  return sanitize.scrub({
    pain, questions, drip: dripKept, linkedin, calls,
    // The four messages, ready on arrival rather than one press away.
    linkedin_drip: linkedinDripKept,
    // The four LinkedIn-only messages, written alongside on a full build.
    ...(soloToo && soloMessages ? { linkedin_solo: soloMessages } : {}),
    // Which engine wrote the emails, and what it said about its own confidence.
    // A rep looking at the fallback should be told that is what they are
    // looking at, rather than being shown the weaker drip as though it were
    // the product.
    drip_source: dripSource,
    drip_complete: dripComplete,
    drip_warnings: dripWarningsKept,
    drip_confidence_note: written?.confidence_note || null,
    drip_campaign_id: null,
    // The five planned angles, so any email can be written later on request.
    facet_map: written?.facet_map || null,
    // ONE STRATEGY PER ACCOUNT, SHARED BY EVERY CHANNEL.
    //
    // The insight carries its own source, or the label "inference" when nothing
    // sourced it, so the rep can see which half of a sequence rests on research
    // and which rests on a reasonable guess. role_angles holds one angle per
    // handed-over title, and campaign_arc holds the five positions with their
    // paired LinkedIn touches.
    strategy_core: core,
    campaign_arc: arc,
    // Keyed by title, in the order the sending app's ladder ranked them.
    role_arcs: roleArcs,
    // strategyIntel has always run in the hydrate pipeline and its five
    // strategies were then dropped: nothing persisted them and no panel read
    // them. Carried here because sdr_cadences is where everything the page
    // renders already lives.
    strategies: scoredStrategies,
    chosen_strategy_id: chosenStrategy?.id || null,
    // Firmographics for the hero. Stored with the cadence because that is the
    // blob the lead page reads, and the page must never fetch.
    profile: profile || {},
    // The grouped pain, kept alongside the flattened list. Switching strategy
    // rebuilds only what hangs off the play, and painIntel's grouped output is
    // a property of the COMPANY: regenerating it would cost a 16k-token call to
    // arrive back where we started.
    pain_groups: painGroups || null,
    // The interleaved view — what the rep actually works through, in order.
    // The third LinkedIn touch is the close, and it hangs off email 5 rather
    // than off INTERLEAVE, which only ever described the two mid-sequence
    // touches. Without this the rep's timeline ends before the sequence does.
    timeline: weave(dripKept, linkedinTimeline(linkedin, linkedinDripKept), calls),
    // The prospect-facing page. Null when generation failed, and the rest of
    // the cadence ships regardless: a drip with no page to link to is a worse
    // drip, not a broken one.
    //
    // No URL on it yet. Minting the slug is a database write and this function
    // does not touch the database — db.saveCadence stamps the URL on and adds
    // the postscript to every email, because that is the one funnel all three
    // callers of this function pass through.
    landing: landingPage,
    // Who the drip was written for. Carried so the slug can be keyed to a
    // person rather than to the company: without it every recipient at one
    // account shares a URL and a visit names only the domain.
    recipient: contact ? { name: contact.name || null, title: contact.title || null, email: contact.email || null } : null,
    generated_at: new Date().toISOString(),
    // How much the research stood on: facts (atoms) about the company and about
    // what is sold. Null when this build was not handed the atoms (a strategy
    // switch), so the stored count is kept rather than overwritten with zero.
    research_base: Array.isArray(account.atoms)
      ? { company_atoms: account.atoms.length, solution_atoms: Array.isArray(solution?.atoms) ? solution.atoms.length : 0 }
      : null,
    // What this build was asked for, so the page can tell "not requested" from
    // "failed". Null means everything (a build that never chose).
    requested: only ? {
      drip: wants.drip, questions: wants.questions, linkedin: wants.linkedin, calls: wants.calls,
      landing: wants.landing, linkedin_solo: wants.linkedin_solo, card: Boolean(only.card),
    } : null,
    degraded: !intel,
  });
}

async function buildLinkedIn(context, callLLM) {
  let out;
  try {
    out = await callLLM(`${LINKEDIN_PROMPT}

${consequence.CONVERSATION_RULES}`, JSON.stringify(context),
      { maxTokens: 3000, temperature: 0.5, retries: 1 });
  } catch (e) {
    console.warn(`[cadence] linkedin generation failed: ${e.message}`);
    return [];
  }
  const touches = [];
  if (out?.connect?.note) {
    touches.push({
      day: 2, action: 'connect',
      // Enforced rather than requested. LinkedIn silently truncates past 300 and
      // a note cut off mid-sentence is worse than a shorter one.
      note: String(out.connect.note).slice(0, 280),
    });
  }
  if (out?.engage?.angle) {
    touches.push({
      day: 10, action: 'engage',
      angle: out.engage.angle,
      fallback: out.engage.fallback || '',
    });
  }
  return touches;
}

async function buildCalls(context, questions, framed, callLLM) {
  const calls = [];
  for (const spec of INTERLEAVE.filter(t => t.channel === 'call')) {
    const payload = {
      ...context,
      attempt: spec.attempt,
      day: spec.day,
      previous_attempt: calls[0] ? { leads_with: calls[0].leads_with, opener: calls[0].opener } : null,
      // Every signal we could lead on, so attempt 2 can pick a different one.
      available_signals: [...framed.openers, ...framed.support]
        .map(f => ({ signal: f.signal, consequence: f.consequence })),
      questions_prepared: questions.map(q => ({ stage: q.stage, question: q.question })),
      emails_sent_by_now: context.emails_already_sent
        .filter(e => parseInt(String(e.day).replace(/\D/g, ''), 10) < spec.day),
    };

    let out;
    try {
      // The shared rules never reached this prompt, only the card's. That is why
      // the call script opened "I saw you have DMARC reject enforced across your
      // M365 environment": every rule forbidding it existed, and none of them
      // were in the room. One source of truth for how a rep speaks, used by
      // every generator that writes something a rep says.
      out = await callLLM(`${CALL_PROMPT}

${consequence.CONVERSATION_RULES}`, JSON.stringify(payload),
        { maxTokens: 4000, temperature: 0.4, retries: 1 });
    } catch (e) {
      console.warn(`[cadence] call ${spec.attempt} generation failed: ${e.message}`);
      continue;
    }
    // A call is usable when it has beats. The old shape keyed on `opener`, so
    // this accepts either while any stored card still carries the old one.
    const beats = (Array.isArray(out?.beats) ? out.beats : [])
      .map(b => ({
        beat: String(b?.beat || '').trim(),
        why: String(b?.why || '').trim(),
        key_phrases: (Array.isArray(b?.key_phrases) ? b.key_phrases : [])
          .map(k => String(k || '').trim()).filter(Boolean).slice(0, 4),
        // Only a claim gets exact wording. A beat that carries verbatim text
        // without asserting anything is a script sneaking back in.
        exact_words: b?.exact_words ? String(b.exact_words).trim() : null,
      }))
      .filter(b => b.beat);
    if (!beats.length && !out?.example && !out?.opener) continue;

    calls.push({
      day: spec.day,
      attempt: spec.attempt,
      beats,
      must_land: (Array.isArray(out?.must_land) ? out.must_land : []).map(String).slice(0, 2),
      avoid: (Array.isArray(out?.avoid) ? out.avoid : []).map(String).slice(0, 4),
      // Kept, and labelled on the page as a reference rather than a line to
      // read. `opener` stays as the field name so nothing downstream that
      // already reads it breaks.
      opener: out.example || out.opener || '',
      tone: out.tone || '',
      voicemail: out.voicemail || '',
      if_gatekeeper: out.if_gatekeeper || '',
      leads_with: out.leads_with || '',
      // The question blocks belong ON the call, which is the whole point — they
      // were being generated and then left where nobody would use them.
      questions,
    });
  }
  return calls;
}

/**
 * One ordered list of every touch, across every channel.
 *
 * This is what the page's spine renders, and it is the artefact the whole
 * product exists to produce: a rep can see that Day 6's call follows Day 4's
 * email and precedes Day 8's, and that all three are about the same thing.
 */
// ─── OPPORTUNITY RATING ──────────────────────────────────────────────────────
//
// painIntel gives urgency as high/medium/low, which is not enough to rank a
// panel of a dozen pains against each other. This turns what it DOES give us
// into one 0-100 number.
//
// Deliberately arithmetic, not another LLM call. Two reasons. A model asked to
// score a pain will produce a confident number from nothing, and it will
// produce a different one next run for the same input, so a rep watching the
// panel reorder itself learns to distrust it. This is stable and every point
// is attributable, which is why `why` is returned alongside the score.
//
// The four inputs, and why each is weighted the way it is:
//
//   urgency    what painIntel actually judged. The largest single term.
//   tier       company pain outranks segment pain outranks industry pain,
//              because specificity is what earns a cold open. This mirrors the
//              opener/support split in consequence.js.
//   inertia    SUBTRACTS. A real, urgent pain nobody will act on this quarter
//              is a worse opportunity than a smaller one with a forcing
//              function. "No Forcing Function" is the heaviest drag for that
//              reason, and it is the one buyers never say out loud.
//   corroborated  a live signal we detected independently confirms it. Rare,
//              and the difference between a pattern and a reason to call today.

const URGENCY_POINTS = { high: 40, medium: 24, low: 10 };

const TIER_POINTS = { company: 25, subindustry: 12, industry: 5 };

// How much each force holds them still. Bigger number, worse opportunity.
const INERTIA_DRAG = {
  'No Forcing Function': 15,
  'Political Cost': 14,
  'Sunk Cost': 12,
  'Change Fatigue': 12,
  'Risk Aversion': 10,
  'Procedural Gravity': 10,
  'Market Dynamics': 6,
};

/**
 * Score one pain 0-100, with the arithmetic shown.
 * @returns { score, why: [] }
 */
function rateOpportunity({ urgency, tier, inertia, economicLever, corroborated = false, ownedByContact = false } = {}) {
  const why = [];
  let score = 0;

  const u = URGENCY_POINTS[String(urgency || '').toLowerCase()];
  if (u != null) { score += u; why.push(`urgency ${urgency} (+${u})`); }

  const t = TIER_POINTS[tier];
  if (t != null) { score += t; why.push(`${tier} level (+${t})`); }

  // A named lever is what a rep opens the business case with. Its absence means
  // we know it hurts but not what moves money, which is a weaker call.
  if (economicLever) { score += 8; why.push(`lever ${economicLever} (+8)`); }

  const d = INERTIA_DRAG[inertia];
  if (d != null) { score -= d; why.push(`inertia ${inertia} (-${d})`); }

  if (corroborated) { score += 15; why.push('corroborated by a live signal (+15)'); }
  if (ownedByContact) { score += 10; why.push('owned by the person being called (+10)'); }

  return { score: Math.max(0, Math.min(100, Math.round(score))), why };
}

// Does anything we independently detected mention this pain? Word-level overlap
// on the meaningful words only: "security" matching "security" is a real hit,
// "their" matching "their" is not.
const STOPWORDS = new Set(['the','and','for','with','from','that','this','their','they','are','was','has','have','not','all','any','can','its','our','into','over','under','more','less','than','when','what','who','how','why']);

function corroboratedBy(painTitle, signals = []) {
  const words = String(painTitle || '').toLowerCase().match(/[a-z]{4,}/g) || [];
  const meaningful = words.filter(w => !STOPWORDS.has(w));
  if (!meaningful.length || !signals.length) return false;
  const hay = signals.map(s => `${s.summary || ''} ${s.signal || ''}`).join(' ').toLowerCase();
  return meaningful.some(w => hay.includes(w));
}

// ─── OPPORTUNITY ─────────────────────────────────────────────────────────────
//
// Opportunity is a property of the PLAY, not of the account. Same company, five
// strategies, five different numbers. "Should I call them" is not answerable
// until you know what you would be calling about.
//
// FIT IS NOT AN INPUT. Not as a term, not as a ceiling.
//
// The first version made fit worth 40 of 100 and then capped a poorly-fitting
// account at 25. Both were wrong, for the same reason: they treated UNUSUAL as
// BAD. A company well outside the ICP that has one situation the solution
// answers exactly is a real lead, and frequently the best one in the territory,
// because every competitor is working the obvious segment and nobody is looking
// there. Discounting it because the company is not the normal customer is the
// product deciding to hide its most interesting output.
//
// What the fit cap was ACTUALLY protecting against was noise: a generic
// industry-wide pain plus a press-release trigger scoring 58 and reading like a
// reason to call. That is not a fit problem. That is a scoring problem, and it
// belongs here.
//
// So a score has to be BOUGHT WITH SPECIFICITY:
//
//   pain          0-45  the anchored pain's own rating, which already carries
//                       urgency, economic lever and inertia.
//   specificity   0-30  what tier the pain sits at. Company pain is about THEM;
//                       industry pain is about everyone, and a fact true of
//                       every company is not a reason to call any of them.
//   corroboration 0-15  something we detected independently confirms it. This
//                       is what separates a pattern from a reason.
//   freshness     0-10  how recent the strongest dated trigger is.
//
// The weights are chosen so one invariant holds without a special case:
// ONLY A COMPANY-TIER PAIN, OR A CORROBORATED ONE, CAN REACH "call today".
// A sub-industry pattern with nothing behind it tops out at 69, an industry one
// at 59. Both can still say "worth a call", which is honest, because arguing
// from a pattern is a legitimate call. Neither can claim urgency it has not
// earned. There is no cap anywhere; the arithmetic simply cannot get there.

const SPECIFICITY_POINTS = { company: 30, subindustry: 14, industry: 4 };
const FRESHNESS_POINTS = { fresh: 10, recent: 6, stale: 2, unknown: 0 };

/**
 * Score one play, 0-100.
 *
 * @param painRating    0-100 from rateOpportunity, or null if unscored
 * @param tier          'company' | 'subindustry' | 'industry'
 * @param corroborated  a detected signal independently supports this pain
 * @param freshness     'fresh' | 'recent' | 'stale' | 'unknown'
 * @returns { score, band, why: [], components }
 */
function scoreOpportunity({ painRating = null, tier = null, corroborated = false, freshness = 'unknown' } = {}) {
  const why = [];

  const painPart = painRating == null ? 0 : Math.round((painRating / 100) * 45);
  why.push(painRating == null ? 'pain not scored (+0)' : `pain rated ${painRating}/100 (+${painPart})`);

  const specPart = SPECIFICITY_POINTS[tier] ?? 0;
  why.push(tier ? `${tier} level (+${specPart})` : 'tier unknown (+0)');

  const corrPart = corroborated ? 15 : 0;
  why.push(corroborated ? 'corroborated by a detected signal (+15)' : 'nothing independently confirms it (+0)');

  const freshPart = FRESHNESS_POINTS[freshness] ?? 0;
  why.push(freshness === 'unknown' ? 'no dated trigger (+0)' : `trigger is ${freshness} (+${freshPart})`);

  const score = Math.max(0, Math.min(100, painPart + specPart + corrPart + freshPart));

  // Unscored and untiered means nothing has run, which is a different claim
  // from having looked and found little.
  const assessed = painRating != null || tier != null || corroborated || freshness !== 'unknown';
  const band = !assessed ? 'not yet assessed'
    : score >= 70 ? 'call today'
    : score >= 45 ? 'worth a call'
    : 'low priority';

  return { score, band, why, components: { pain: painPart, specificity: specPart, corroboration: corrPart, freshness: freshPart } };
}

/**
 * The account's headline number is its STRONGEST play, not an average.
 * Averaging would let four weak angles bury the one that is worth the call.
 */
function bestOpportunity(plays = []) {
  const scored = plays.map(p => p.opportunity).filter(o => o && typeof o.score === 'number');
  if (!scored.length) return scoreOpportunity({});
  return scored.reduce((best, o) => (o.score > best.score ? o : best));
}

/**
 * A strong play at a company the ICP does not like is the anomaly worth
 * surfacing, not an error to correct. Said out loud on the card so a rep knows
 * it is deliberate rather than a scoring accident.
 */
function fitDivergence(fitScore, opportunityScore) {
  if (typeof fitScore !== 'number' || typeof opportunityScore !== 'number') return null;
  if (fitScore < 0.35 && opportunityScore >= 60) {
    return {
      kind: 'strong_play_poor_fit',
      note: 'Outside the usual ICP, but this specific play is strong. Worth the call on its own merits, '
        + 'and worth noticing if it keeps happening in this segment.',
    };
  }
  if (fitScore >= 0.75 && opportunityScore < 45) {
    return {
      kind: 'good_fit_no_angle',
      note: 'The right kind of company, but nothing specific to open on yet. Leave it to the pulse '
        + 'rather than burning a dial.',
    };
  }
  return null;
}

// Match a strategy's short pain_anchor back to the pain it was built from, so
// the play can inherit that pain's tier, rating and corroboration. Word overlap
// on meaningful words only, because the anchor is a 2-5 word label and never a
// verbatim copy of the pain title.
/**
 * The two people a play can be worked through.
 *
 * Both come from the pain the play is anchored to, because a strategy is
 * persona x pain and that pain already names who owns it and who else carries
 * it, each with their own rationale, inner voice and levers.
 *
 * The only real work here is deciding which of the two the strategy is aimed
 * at, rather than assuming it is the first. They are generated by different
 * agents, and strategyIntel is told to spread personas across the five plays,
 * so a play targeting the pain's SECOND persona is normal rather than a bug.
 */
function waysIn(strategy, anchored) {
  const target = String(strategy?.target_persona || '').toLowerCase().trim();

  const asDoor = (title, why, says, pull, inertia) => (title ? {
    title, why: why || null, says: says || null, pull: pull || null, inertia: inertia || null,
  } : null);

  const owner = asDoor(anchored?.owner, anchored?.owner_why, anchored?.owner_says,
    anchored?.pull, anchored?.inertia);
  const other = asDoor(anchored?.also_affected?.owner, anchored?.also_affected?.why,
    anchored?.also_affected?.says, anchored?.also_affected?.pull, anchored?.also_affected?.inertia);

  // Loose match: painIntel and strategyIntel draw from the same persona list,
  // but one may say "CISO/Security" where the other says "CISO".
  const sameRole = (a, b) => {
    if (!a || !b) return false;
    const x = a.toLowerCase(), y = b.toLowerCase();
    return x === y || x.includes(y) || y.includes(x)
      || x.split('/')[0] === y.split('/')[0];
  };

  let primary = owner;
  let secondary = other;

  // The play is aimed at the pain's second persona, so they ARE the way in and
  // the pain's owner becomes the other thread.
  if (other && target && sameRole(other.title, target) && !sameRole(owner?.title, target)) {
    primary = other;
    secondary = owner;
  }

  // The play names a role the pain does not. Keep it as the way in rather than
  // silently retitling it, but do NOT lend it someone else's words: an inner
  // voice attributed to the wrong role is a quote a rep repeats to the person
  // who did not say it.
  if (target && !sameRole(primary?.title, target)) {
    secondary = primary;
    primary = {
      title: strategy.target_persona,
      why: null, says: null, pull: null, inertia: null,
      unresearched: true,
    };
  }

  if (secondary) {
    secondary.goal = 'Sell them on their own stake, not on '
      + (primary?.title || 'the other role')
      + "'s. When the two of them discuss it, they should already agree.";
  }

  return {
    primary: primary || null,
    secondary: secondary && secondary.title !== primary?.title ? secondary : null,
    // Why there is only one door, when there is only one. "The pain names
    // nobody else" and "we could not tell which pain this play came from" are
    // different failures and used to render as the same sentence.
    one_door_because: (secondary && secondary.title !== primary?.title) ? null
      : (!anchored
        ? 'This play could not be matched back to a specific pain, so the second person who carries it is unknown. That is a gap in our matching, not a fact about the company.'
        : 'The research names nobody else who carries this pain. A second title invented is worse than one door honestly.'),
  };
}

function matchPain(anchor, pain = []) {
  const words = String(anchor || '').toLowerCase().match(/[a-z]{4,}/g) || [];
  const meaningful = words.filter(w => !STOPWORDS.has(w));
  if (!meaningful.length || !pain.length) return null;
  let best = null, bestHits = 0;
  for (const p of pain) {
    const hay = `${p.title || ''} ${p.detail || ''}`.toLowerCase();
    // By stem, not whole word: a play labelled "Thin 24x7 Coverage" belongs to the pain
    // "Thin IT team cannot cover 24x7", and "coverage" never appears in it.
    const hits = meaningful.filter(w => hay.includes(w.length > 5 ? w.slice(0, 5) : w)).length;
    if (hits > bestHits) { best = p; bestHits = hits; }
  }
  // One shared word between a 3-word label and a sentence is coincidence.
  return bestHits >= Math.min(2, meaningful.length) ? best : null;
}

/**
 * Flatten painIntel's three tiers into one ranked list, company pain first.
 *
 * The grouped output is far richer than discovery-intel's four chips: each entry
 * names the persona who owns it, how urgent it is, what economic lever moves
 * them and what inertia holds them still. A rep can open a call on any of that;
 * they cannot open a call on a two-word chip.
 */
/**
 * The flat pain list, regrouped into the three tiers linkedin.js reads.
 *
 * Two shapes had to be reconciled and neither could simply be handed over.
 * painGroups keys its tiers company_pain / subindustry_pain / industry_pain and
 * its entries carry title and detail; the LinkedIn writer reads company /
 * subindustry / industry and pain / evidence. Passing either one straight
 * through resolves every tier to [] WITHOUT ERRORING, which is why the fourth
 * message was being told to close on a sector pattern and handed nothing.
 *
 * Built from the flattened list rather than from painGroups so it holds
 * whichever source painFrom actually used.
 */
function painTiersFor(pain = []) {
  const out = { company: [], subindustry: [], industry: [] };
  for (const p of (Array.isArray(pain) ? pain : [])) {
    const bucket = out[p?.tier];
    if (bucket) bucket.push({ pain: p.title || null, evidence: p.detail || null });
  }
  return out;
}

function painFrom(painGroups, intel, signals = []) {
  const tiers = [
    ['company', painGroups?.company_pain],
    ['subindustry', painGroups?.subindustry_pain],
    ['industry', painGroups?.industry_pain],
  ];

  const out = [];
  for (const [tier, list] of tiers) {
    for (const p of (Array.isArray(list) ? list : [])) {
      const owner = p.persona_primary || p.persona || null;
      const corroborated = corroboratedBy(p.title, signals);
      const rating = rateOpportunity({
        urgency: owner?.urgency || p.urgency,
        tier,
        inertia: owner?.inertia_force || owner?.inertia || p.inertia_force,
        economicLever: owner?.economic_lever || owner?.pull || p.economic_lever,
        corroborated,
      });
      out.push({
        rank: out.length + 1,
        tier,
        title: p.title || p.headline || p.label || '',
        detail: p.description || p.evidence || p.explanation || '',
        // How good an opportunity this is, 0-100, with the arithmetic shown so a
        // rep can see WHY one pain outranks another instead of trusting a number.
        opportunity_rating: rating.score,
        rating_why: rating.why,
        corroborated,
        // The background a rep reads before dialling. painIntel already produced
        // all three parts; they were being dropped on the floor rather than
        // generated fresh.
        background: [
          p.description || '',
          p.evidence ? `Evidence: ${p.evidence}` : '',
          owner?.perspective ? `${owner.title || 'They'} think: "${owner.perspective}"` : '',
        ].filter(Boolean).join('\n\n'),
        // The parts that make this usable on a call rather than merely true.
        owner: typeof owner === 'string' ? owner : (owner?.title || null),
        // painIntel names these economic_lever / inertia_force / perspective on
        // the persona. Reading owner.pull / owner.inertia / owner.quote matched
        // nothing, so the three fields that make a pain usable on a call were
        // always null even when painIntel had filled them in.
        owner_says: owner?.perspective || owner?.quote || owner?.internal_quote || null,
        owner_why: owner?.rationale || null,
        urgency: owner?.urgency || p.urgency || null,
        pull: owner?.economic_lever || owner?.pull || p.economic_lever || null,
        inertia: owner?.inertia_force || owner?.inertia || p.inertia_force || null,
        // The second way into the account, and NOT an alternative to the first.
        //
        // This is a second thread worked at the same time, and its purpose is
        // to move the primary. You are not choosing between the CTO and the
        // security lead: you are getting the security lead to raise it with the
        // CTO. That makes the ask a different shape, aimed inward rather than
        // at the rep, which is why the levers are carried too: what moves this
        // person is rarely what moves the one who signs.
        also_affected: p.persona_secondary ? {
          owner: p.persona_secondary.title || null,
          why: p.persona_secondary.rationale || null,
          says: p.persona_secondary.perspective || null,
          urgency: p.persona_secondary.urgency || null,
          pull: p.persona_secondary.economic_lever || null,
          inertia: p.persona_secondary.inertia_force || null,
        } : null,
      });
    }
  }
  if (out.length) {
    // Rank by opportunity, not by the order painIntel happened to emit. Company
    // pain still tends to win because the tier is worth 25 points, but a fading
    // company pain now correctly sits below an urgent, corroborated segment one.
    const ranked = out.filter(p => p.title)
      .sort((a, b) => (b.opportunity_rating ?? -1) - (a.opportunity_rating ?? -1));
    ranked.forEach((p, i) => { p.rank = i + 1; });
    return ranked;
  }

  // painIntel did not run or returned nothing. Fall back to discovery-intel's
  // chips — thinner, but better than an empty panel.
  return (intel?.painIndicators || []).map((p, i) => ({
    rank: i + 1,
    tier: 'company',
    title: p.label || p.title || '',
    detail: p.explanation || p.description || '',
    // painIntel did not run, so there is no urgency, lever or inertia to score.
    // Say that rather than emitting a number computed from nothing.
    opportunity_rating: null,
    rating_why: ['painIntel did not run, so this pain is unscored'],
    corroborated: false,
    background: p.explanation || p.description || '',
  })).filter(p => p.title);
}

// The timeline's LinkedIn column, which comes from two places for now: the
// older two-touch artifact the page already renders, plus the close, which only
// the three-touch track knows about. Days are deduplicated so a touch never
// appears twice when the two agree.
function linkedinTimeline(touches = [], track = null) {
  const list = Array.isArray(touches) ? touches.slice() : [];
  const messages = Array.isArray(track?.messages) ? track.messages : [];
  for (const m of messages) {
    const day = parseInt(String(m.day || '').replace(/\D/g, ''), 10);
    if (!Number.isFinite(day) || list.some(t => t.day === day)) continue;
    const last = track?.mode === 'standalone' ? 4 : 3;
    list.push({ day, action: m.step === 1 ? 'connect' : (m.step === last ? 'close' : 'engage') });
  }
  return list.sort((a, b) => a.day - b.day);
}

function weave(drip = [], linkedin = [], calls = []) {
  const dayOf = v => {
    const n = parseInt(String(v).replace(/\D/g, ''), 10);
    return Number.isFinite(n) ? n : 999;
  };
  const touches = [
    ...drip.map(e => ({ day: dayOf(e.send_day), channel: 'email', step: e.step, label: e.label, subject: e.subject })),
    ...linkedin.map(l => ({ day: l.day, channel: 'linkedin', label: l.action })),
    ...calls.map(c => ({ day: c.day, channel: 'call', label: `Attempt ${c.attempt}` })),
  ];
  return touches.sort((a, b) => a.day - b.day
    // On a shared day, email goes first — it is the one that was already sent.
    || (a.channel === 'email' ? -1 : 1));
}

/**
 * What a rebuild must NOT destroy.
 *
 * `db.saveCadence` writes the whole blob: `SET cadence = EXCLUDED.cadence`. It
 * is a replace, not a merge. So any caller that rebuilds a cadence and saves it
 * without these fields silently deletes them, and the panels that read them go
 * blank with no error anywhere.
 *
 * That is exactly what the pulse was doing. It rebuilds a cadence for every
 * account that moved, passed neither `strategies` nor `chosenStrategy`, and
 * saved the result over the top. Five strategies, the chosen play, the company
 * profile and the grouped pain all vanished on a cron, over and over, on every
 * account that was working correctly. The Strategies panel rendered "did not
 * run" for accounts where it had run perfectly well an hour earlier.
 *
 * These fields describe the COMPANY. They do not change because a rep picked a
 * different angle and they do not change because the pulse found a new signal.
 * There is one definition of that list and it lives here, so the next caller
 * that rebuilds a cadence cannot make the same mistake by omission.
 *
 * @param stored   the cadence already in the database, or null
 * @param rebuilt  the freshly built cadence
 * @param over     explicit overrides, for the caller that genuinely changed one
 */
function preserveCompanyFields(stored, rebuilt, over = {}) {
  const s = stored || {};
  const r = rebuilt || {};
  const keep = (key, fallback) => {
    if (Object.prototype.hasOwnProperty.call(over, key)) return over[key];
    const fresh = r[key];
    // A freshly built cadence that was never given these inputs reports them as
    // empty rather than absent, so "empty and we have something stored" has to
    // count as absent or the replace still wins.
    const freshIsEmpty = fresh === null || fresh === undefined
      || (Array.isArray(fresh) && fresh.length === 0)
      || (typeof fresh === 'object' && !Array.isArray(fresh) && Object.keys(fresh).length === 0);
    if (!freshIsEmpty) return fresh;
    const old = s[key];
    const oldIsEmpty = old === null || old === undefined
      || (Array.isArray(old) && old.length === 0)
      || (typeof old === 'object' && !Array.isArray(old) && Object.keys(old).length === 0);
    return oldIsEmpty ? (fresh !== undefined ? fresh : fallback) : old;
  };

  return {
    ...r,
    strategies: keep('strategies', []),
    chosen_strategy_id: keep('chosen_strategy_id', null),
    built_strategy_ids: keep('built_strategy_ids', []),
    // What was written for each play, kept so switching back to one that was
    // already built restores it at once instead of writing it again.
    strategy_content: keep('strategy_content', {}),
    research_base: keep('research_base', null),
    profile: keep('profile', {}),
    // Forward looking. A property of the COMPANY, like the profile and the
    // pain, so switching the play must not discard a filing we already read.
    direction: keep('direction', null),
    // What has been written to each role on this account. A property of the
    // work done rather than of the play, so rebuilding must not discard a
    // track a rep already paid to generate.
    tracks: keep('tracks', {}),
    // Written with the cadence now; a rebuild must not drop it.
    linkedin_drip: keep('linkedin_drip', null),
    linkedin_solo: keep('linkedin_solo', null),
    linkedin_solo_roles: keep('linkedin_solo_roles', {}),
    pain_groups: keep('pain_groups', null),
    pain: keep('pain', []),
    // NOT because the page is a company-level field — it argues the chosen
    // strategy and a strategy switch should rebuild it, which `keep` allows
    // whenever the rebuild produced one. This is for the case where it did not:
    // generation fails, the fresh value is null, and a plain spread would blank
    // a page whose URL is already sitting in five people's inboxes. Serving
    // yesterday's argument beats serving "this link is no longer available".
    landing: keep('landing', null),
    // The product's name, from the build's solution research. A strategy switch
    // does not re-read the solution, so it must not drop the name.
    solution_name: keep('solution_name', null),
    // Who the rep is speaking with, by role. A property of the buyer, not the
    // play, so neither a switch nor the pulse may drop it.
    role_profiles: keep('role_profiles', {}),
  };
}

module.exports = {
  buildCadence, preserveCompanyFields, weave, painFrom, painTiersFor, rateOpportunity, corroboratedBy, waysIn,
  scoreOpportunity, bestOpportunity, fitDivergence, matchPain,
  branchesToPoints, BRANCH_POINTS_PROMPT,
  INTERLEAVE, LINKEDIN_PROMPT, CALL_PROMPT,
  URGENCY_POINTS, TIER_POINTS, INERTIA_DRAG, SPECIFICITY_POINTS, FRESHNESS_POINTS,
};
