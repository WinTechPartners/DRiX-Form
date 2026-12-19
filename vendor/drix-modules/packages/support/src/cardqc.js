// cardqc.js — the fact-verification agent for a pre-call card.
//
// DRiX-Leads has four QC agents that check an EMAIL before it is sent. A bad
// email is embarrassing but recoverable. This one checks a card a rep reads
// ALOUD on a live call — a hallucinated fact there is spoken to a prospect as
// truth and cannot be unsaid. It is strict by design and FAILS CLOSED: if the
// verifying LLM errors, the card does not pass.
//
// Only this agent came across from Leads. The four email agents stayed there,
// because DRiX Engage does not send email.

'use strict';

const objectionDb = require('@drix/objections/src/objection-db');

const consequence = require('@drix/consequence/src/consequence');

const JSON_SHAPE = `
Return ONLY valid JSON, no markdown fences, exactly this shape:
{"pass": true|false, "issues": [{"email_step": <int, 0 if not email-specific>, "field": "<what>", "found": "<offending text>", "problem": "<what is wrong>", "suggestion": "<corrected text>"}], "notes": "<optional>"}
pass must be true ONLY when issues is empty.`;


const LLM_OPTS = { maxTokens: 2500, temperature: 0.1, retries: 1 };

function foldResult(name, out) {
  if (!out || typeof out.pass !== 'boolean') return { agent: name, pass: false, issues: [{ problem: 'QC agent returned no verdict' }] };
  return { agent: name, pass: out.pass, issues: Array.isArray(out.issues) ? out.issues : [], notes: out.notes || '' };
}

// ─── 5. CALL SCRIPT (DRiX Engage) ───────────────────────────────────────────────
//
// The other four agents check an email before it is sent — a bad one is
// embarrassing but recoverable. This one checks a card a rep reads ALOUD on a
// live call. A hallucinated fact here is spoken to a prospect as truth and
// cannot be unsaid, so this agent is strict by design: anything the card asserts
// about the prospect that is not in the supplied ground truth is a failure.

const CALL_SCRIPT_PROMPT = `You are the fact-verification agent for a cold-call card. A sales rep will read this card aloud to a prospect within the next few minutes.

You are given GROUND TRUTH (everything DRiX actually detected about this prospect, plus what the rep's own solution can truthfully claim), the CARD (why_now, opener, voicemail, objection counters, claims_made), and the SEQUENCE: the emails that will be sent, the LinkedIn messages, and the parts of the call the rep says word for word.

TASK: find every statement in the CARD OR THE SEQUENCE that asserts something about THIS PROSPECT which the ground truth does not support.

Check the emails as strictly as the card. They go to a prospect's inbox with the rep's name on them, they are read at leisure, and they can be forwarded to the person who actually knows the answer. A fabricated figure in an email is more dangerous than one on a call, not less, because it is written down.

An unattributed statistic is a failure. "67% of regional banks underestimate their exposure" is a claim a prospect can ask about, and a rep who cannot say where it came from has lost the thread. If a number is not in ground truth, fail it and say which email it is in.

FAIL a claim when it:
  - states a fact about the prospect absent from ground truth (headcount, budget, tools, staff names, incidents, dates, locations)
  - inflates a detected signal (ground truth "hiring a security analyst" → card says "your SOC is understaffed" is an inflation; note it)
  - implies knowledge the rep does not have ("I saw your team is struggling with…") when only a public job posting was detected
  - attributes a quote, decision, or intent to a named person without evidence
  - makes a competitive claim about a named vendor that is not in the supplied battlecard points
  - names a compliance obligation the ground truth never established

GROUND TRUTH INCLUDES company_profile AND pain_points. Both are legitimate evidence:

  company_profile — the company's own published description of itself. Anything
    it states (what they do, who they serve, the markets they sell into, how they
    position themselves) IS established fact. Do not flag a claim for being absent
    from detected_signals when the profile supports it.

  pain_points — patterns generated for this company and its segment. These
    support a claim ONLY when the card frames them as a pattern ("most companies
    in your position", "MSPs serving regulated clients usually find"). The SAME
    content asserted as observed fact about this prospect ("your team is
    drowning in alerts", "I noticed you are struggling with") is a FAIL, because
    the rep did not observe it and cannot defend it. Judge the framing, not the
    topic.

Do NOT flag: ordinary sales framing, questions (a question asserts nothing), general industry statements not tied to this prospect, the rep's own solution claims that appear in the supplied proof points, or anything the company_profile establishes.

Check the card's "claims_made" list for completeness too — if the card asserts something prospect-specific that it failed to list there, flag that as a separate issue with field "claims_made".
${JSON_SHAPE}`;

/**
 * Verify one pre-call card before a rep reads it aloud.
 * @param card { why_now, opener, voicemail, objections, qualify, displacement, claims_made }
 * @param ctx  { company_name, domain, signals, solution_proof_points, battlecard_points, contact }
 * @param callLLM the app's callLLM(systemPrompt, userContent, opts) → parsed JSON
 */
async function runCardQualityChecks(card, ctx, callLLM) {
  const payload = {
    ground_truth: {
      company: ctx.company_name || ctx.domain,
      domain: ctx.domain,
      employee_count: ctx.employee_count ?? 'unknown — never state a headcount',
      detected_signals: (ctx.signals || []).map(s => ({
        signal: s.signal, summary: s.summary, detail: s.detail || null, age_days: s.age_days ?? null,
      })),
      contact: ctx.contact ? { name: ctx.contact.name, title: ctx.contact.title } : null,
      // The company's own published profile. The card is written from this, so
      // the verifier must see it too: without it every profile-grounded claim
      // was flagged as invented and QC failed 11 accounts out of 11. A verifier
      // holding less evidence than the writer does not catch lies, it just
      // rejects the truth.
      company_profile: ctx.company_profile || null,
      // Pain is legitimate grounding for a reason to call, but it is a PATTERN,
      // not a dated fact. Stated as "most companies in your position" it is
      // fair; asserted as something we observed about them it is not, and that
      // distinction is exactly what this agent exists to police.
      pain_points: (ctx.pain_points || []).slice(0, 12),
      solution_proof_points: (ctx.solution_proof_points || []).slice(0, 12),
      battlecard_points: ctx.battlecard_points || [],
    },
    card: {
      why_now: card.why_now,
      opener: card.opener,
      voicemail: card.voicemail,
      // Counters are bullet points now. Joined for the checker, which reads
      // claims rather than phrasing, and must still see every claim made.
      objection_counters: (card.objections || []).map(o => ({
        objection: o.objection,
        counter: objectionDb.pointsToText(o.counter_points || o.counter),
      })),
      displacement: card.displacement,
      claims_made: card.claims_made || [],
    },
    // Everything else a rep sends or says, checked against the SAME ground
    // truth as the card.
    //
    // QC used to see the card alone, and the label said "Fact-checking it"
    // while the sequence was still being written, which was true and read as a
    // promise it was not keeping. The emails go to a prospect's inbox with the
    // rep's name on them and were never verified by anything: DRiX Mail shipped
    // "$1.2 million" and "67% of regional banks" on a live account, neither
    // traceable to anything supplied.
    //
    // A claim is a claim whichever channel carries it.
    sequence: {
      emails: (ctx.drip || []).map(e => ({
        step: e.step, subject: e.subject, body: e.body,
      })),
      linkedin: (ctx.linkedin || []).map(m => ({ step: m.step, body: m.body })),
      // The call is beats now, and the only part said verbatim is a claim, so
      // that is exactly the part a verifier must see.
      call_claims: (ctx.call_beats || [])
        .map(b => b.exact_words).filter(Boolean),
    },
  };

  let out;
  try {
    out = await callLLM(CALL_SCRIPT_PROMPT, JSON.stringify(payload), { ...LLM_OPTS, maxTokens: 3000 });
  } catch (e) {
    // The LLM agent failed, but the jargon guard needs no LLM — still run it,
    // so a degraded QC pass is not a blind one.
    const spoken = consequence.checkSpokenLines(card, { title: ctx.title });
    return {
      pass: false,
      checks: [
        { agent: 'call_script', pass: false, issues: [{ problem: `agent error: ${e.message}` }] },
        { agent: 'plain_speech', pass: spoken.pass, issues: spoken.violations.map(v => ({
          problem: `"${v.term}" appears in the ${v.field}`, quote: v.line })) },
      ],
      issue_count: 1 + spoken.violations.length,
      checked_at: new Date().toISOString(),
    };
  }

  const check = foldResult('call_script', out);

  // Deterministic, and it runs whatever the LLM agent concluded. The writer
  // drifts back toward jargon over time because its source material IS
  // technical, and a prompt rule is a request rather than a guarantee. This is
  // the guarantee: a card that opens on DMARC or a SIEM does not reach a rep,
  // because the person who answers the phone cannot act on either word.
  const spoken = consequence.checkSpokenLines(card, { title: ctx.title });
  const jargonCheck = {
    agent: 'plain_speech',
    pass: spoken.pass,
    issues: spoken.violations.map(v => ({
      problem: `"${v.term}" appears in the ${v.field} — whoever picks up is not the technical expert. `
        + `Say the business consequence instead.`,
      quote: v.line,
    })),
  };

  const checks = [check, jargonCheck];
  return {
    pass: checks.every(c => c.pass),
    checks,
    issue_count: checks.reduce((n, c) => n + c.issues.length, 0),
    checked_at: new Date().toISOString(),
  };
}

module.exports = { runCardQualityChecks };
