'use strict';
// ONE integrated sequence: 5 emails + 3 LinkedIn messages + 2 call scripts,
// written together on a single through-line and ordered by day. This replaces
// separate email, paired-LinkedIn and phone writers: writing them apart is what
// made them repeat each other and read like three campaigns.
//
// Code enforces what the playbook can be checked for (see playbook.js): counts per
// channel, word and character limits, banned openers, no links or dashes, a
// source on every touch (only a close-out may be fact free), non-decreasing days,
// and that every touch's `follows` points at an EARLIER touch.
const { groundedAgent, sourcesFor } = require('@drix/contract');
const contract = require('../contract.json');
const P = require('./playbook');

const COUNTS = { email: P.drip.limits.count, linkedin: P.linkedin.limits.paired, call: P.phone.limits.count };
const DASH = /[–—]/;
const words = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;
const noFacts = (s) => !/\d/.test(s) && !/\s[A-Z][a-z]+\s+[A-Z][a-z]+/.test(String(s).replace(/^\S+\s/, ''));

const PROMPT = `Write ONE integrated outreach sequence for context.strategy: ${COUNTS.email} emails, ${COUNTS.linkedin} LinkedIn messages and ${COUNTS.call} call scripts, as a single story. Pick one through-line first (the "thread"), then give every touch a new angle on it and a day number (days increase; space touches, mix channels, never two touches on one day in one channel). Each touch may point back to an earlier one with "follows" (its seq), for example a LinkedIn note the day before email 2, or a call that references email 1; never repeat an earlier touch and never write "just bumping this".
Emails: 5 to 6 word subject (never "quick question"), body ${P.drip.limits.bodyTargetWords.join(' to ')} words, one idea, one easy ask; the last email is a short close-out.
LinkedIn: touch 1 is a connection note (max ${P.linkedin.limits.noteMaxChars} chars, no pitch); the other two are DMs to the connected contact (max ${P.linkedin.limits.dmMaxChars} chars). No links.
Calls: opener is a warm pattern-interrupting greeting (never ask if it is a bad time), a one sentence reason for the call tied to a cited fact, 2 to 3 open questions, and what to say if a gatekeeper answers.
Every statement about the prospect, its segment or its industry cites atom ids from ATOMS; at least two specifics per email except the close-out. No invented facts or stats. No dashes. Sound like one person.
Return { "thread": "<the through-line in one sentence>", "items": [ { "seq": 1-${COUNTS.email + COUNTS.linkedin + COUNTS.call}, "channel": "email|linkedin|call", "day": 0, "follows": null,
  "subject": "", "body": "",                    // email
  "kind": "note|dm", "text": "",                // linkedin
  "opener": "", "reason": "", "questions": [""], "if_gatekeeper": "",   // call
  "atoms": [ids], "fact_free": false } ] }`;

const check = {
  email: (it) => it.subject && it.body && words(it.subject) <= P.drip.limits.subjectMaxWords && words(it.body) <= P.drip.limits.bodyMaxWords && !/^quick question/i.test(it.subject),
  linkedin: (it) => it.text && (it.kind === 'note' ? it.text.length <= P.linkedin.limits.noteMaxChars : it.text.length <= P.linkedin.limits.dmMaxChars) && !/https?:\/\//i.test(it.text),
  call: (it) => it.opener && it.reason && (it.questions || []).length >= 2 && !P.phone.limits.bannedOpeners.some((r) => r.test(it.opener)),
};
const textOf = (it) => it.channel === 'email' ? `${it.subject}\n\n${it.body}` : it.channel === 'linkedin' ? it.text : [it.opener, it.reason, ...(it.questions || [])].join('\n');
const SRC = { email: P.SOURCES.hunter, linkedin: P.SOURCES.belkins, call: P.SOURCES.gong };

const agent = groundedAgent({
  id: contract.name, level: 'individual', ttlDays: contract.ttl_days, minFindings: contract.min_findings, prompt: PROMPT, query: 'drip campaign',
  toFinding: (it, idx) => {
    if (!check[it.channel] || !check[it.channel](it) || !Number.isInteger(it.day) || it.day < 0) return null;
    const text = textOf(it); if (!text || DASH.test(text)) return null;
    const sources = sourcesFor(it.atoms, idx);
    const closeOut = it.channel === 'email' && it.fact_free === true && noFacts(text);
    if (!sources.length && !closeOut) return null;
    return { claim: text, sources: sources.length ? sources : [{ url: SRC.email, quote: 'close-out, no prospect claim' }],
      data: { seq: it.seq, channel: it.channel, day: it.day, follows: it.follows ?? null, ...(it.channel === 'email' ? { subject: it.subject, body: it.body } : it.channel === 'linkedin' ? { kind: it.kind, text: it.text } : { opener: it.opener, reason: it.reason, questions: it.questions, if_gatekeeper: it.if_gatekeeper }) } };
  },
});

/** Sequence-level rules that no single touch can show. Returns problems[]. */
function sequenceProblems(findings) {
  const problems = [];
  const by = (c) => findings.filter((f) => f.data.channel === c).length;
  for (const [c, n] of Object.entries(COUNTS)) if (by(c) !== n) problems.push(`${by(c)} ${c} touches survived the checks; the sequence needs ${n}`);
  const seqs = findings.map((f) => f.data.seq);
  if (new Set(seqs).size !== seqs.length) problems.push('duplicate seq numbers');
  const ordered = [...findings].sort((a, b) => a.data.seq - b.data.seq);
  ordered.forEach((f, i) => { if (i && f.data.day < ordered[i - 1].data.day) problems.push(`touch ${f.data.seq} is dated before touch ${ordered[i - 1].data.seq}`); });
  const have = new Set(seqs);
  findings.forEach((f) => { if (f.data.follows != null && !(have.has(f.data.follows) && f.data.follows < f.data.seq)) problems.push(`touch ${f.data.seq} follows ${f.data.follows}, which is not an earlier touch`); });
  const li = ordered.filter((f) => f.data.channel === 'linkedin'); if (li.length && li[0].data.kind !== 'note') problems.push('the first LinkedIn touch must be the connection note');
  return problems;
}

async function run(input, deps) {
  const card = await agent.execute({ ...input, ...deps });
  if (card.status === 'failed') return card;
  const findings = [...card.findings].sort((a, b) => a.data.seq - b.data.seq);
  const problems = sequenceProblems(findings);
  return { ...card, findings, status: problems.length ? 'thin' : card.status, problems,
    timeline: findings.map((f) => ({ seq: f.data.seq, channel: f.data.channel, day: f.data.day, follows: f.data.follows })),
    reseller_note: `${P.drip.resellerNote} ${P.linkedin.resellerNote} ${P.phone.resellerNote}`,
    playbook_rules: [...P.drip.rules, ...P.linkedin.rules, ...P.phone.rules].map(({ id, kind, source }) => ({ id, kind, source })) };
}

module.exports = { contract, run, agent, sequenceProblems, playbook: P };
