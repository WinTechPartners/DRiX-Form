'use strict';
// Prospect landing page. Section roles are a CLOSED vocabulary supplied by the
// caller; an unknown role is dropped, never remapped (a wrong role pollutes every
// rollup it lands in, a gap is visible). Exactly one call to action.
const { groundedAgent, sourcesFor } = require('@drix/contract');
const contract = require('../contract.json');
const P = require('./playbook');

const DASH = /[–—]/;
function build(roles) {
  const set = new Set(roles);
  return groundedAgent({
    id: contract.name, level: 'individual', ttlDays: contract.ttl_days, minFindings: contract.min_findings,
    prompt: `Write the sections of a prospect landing page for context.strategy. Each section has a role from this closed list: ${roles.join(', ')}, and each role is used at most once. If "hero" and "close" are in the list they are always present: hero is first (its heading is the page headline about THEIR situation, its body the one or two sentence subhead) and close is last (its heading is the ask, its body two sentences at most; it may be fact free). Other sections carry a 2 to 4 word "eyebrow", and optionally "items" ([{label, detail}], one sentence each) where a list reads better than prose. Exactly one call to action on the whole page (set "cta" on one section only), at most ${P.limits.maxFields} form fields. Name the publisher honestly; do not imply the page belongs to the vendor. Every statement about the prospect cites atom ids from ATOMS. No invented facts. No dashes.
Return { "items": [ { "role": "", "eyebrow": "", "heading": "", "body": "", "items": [], "cta": null, "atoms": [ids], "fact_free": false } ] }`,
    query: 'landing',
    toFinding: (it, idx) => {
      const sources = sourcesFor(it.atoms, idx); const text = `${it.heading || ''}\n${it.body || ''}`.trim();
      const closeOut = it.role === 'close' && it.fact_free === true && !/\d/.test(text);
      if (!set.has(it.role) || !it.heading || !it.body || DASH.test(text) || (!sources.length && !closeOut)) return null;
      const items = (Array.isArray(it.items) ? it.items : []).map((i) => ({ label: String(i?.label || '').trim(), detail: String(i?.detail || '').trim() })).filter((i) => i.label || i.detail).slice(0, 8);
      return { claim: text, sources: sources.length ? sources : [{ url: P.SOURCES.flint, quote: 'close-out, no prospect claim' }],
        data: { role: it.role, eyebrow: String(it.eyebrow || '').trim(), heading: it.heading, body: it.body, items, cta: it.cta || null } };
    },
  });
}
const MAX_SECTIONS = 8;
/** The cards' findings as one page: headline and subhead from hero, the ask from close, one section per other role, in the order written. Null unless the vocabulary has hero and close. */
function assemblePage(findings, roles) {
  if (!roles.includes('hero') || !roles.includes('close')) return null;
  const by = new Map();
  for (const f of findings) if (!by.has(f.data.role)) by.set(f.data.role, f.data);
  const hero = by.get('hero'); const close = by.get('close');
  if (!hero || !close) return null;
  const sections = [...by.values()].filter((d) => d.role !== 'hero' && d.role !== 'close').slice(0, MAX_SECTIONS)
    .map(({ role, eyebrow, heading, body, items }) => ({ role, eyebrow, heading, body, items }));
  if (!sections.length) return null;
  return { headline: hero.heading, subhead: hero.body, sections, close: { heading: close.heading, body: close.body }, roles_used: ['hero', ...sections.map((s) => s.role), 'close'] };
}
async function run({ roles, ...input }, deps) {
  if (!Array.isArray(roles) || !roles.length) throw new Error('roles (the closed section vocabulary) is required');
  const card = await build(roles).execute({ ...input, ...deps });
  const ctas = card.findings.filter((f) => f.data.cta).length;
  const problems = ctas > P.limits.maxCtas ? [`page has ${ctas} calls to action; the playbook allows ${P.limits.maxCtas}`] : [];
  const page = card.status === 'failed' ? null : assemblePage(card.findings, roles);
  if (roles.includes('hero') && roles.includes('close') && card.status !== 'failed' && !page) problems.push('the page needs a hero, a close and at least one section between them');
  return { ...card, page, status: problems.length ? 'thin' : card.status, problems, reseller_note: P.resellerNote, playbook_rules: P.rules.map(({ id, kind, source }) => ({ id, kind, source })) };
}
module.exports = { contract, run, assemblePage, playbook: P };
