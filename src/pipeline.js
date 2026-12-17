'use strict';
const crypto = require('crypto');
const { companyDomain } = require('./util');
const { buildInMeantime } = require('./inmeantime');
const { renderAck, renderBrief } = require('./emails');
const { makeTde } = require('./tde');

const newId = () => `frm_${crypto.randomBytes(9).toString('hex')}`;
const band = (n) => (!n ? 'unknown size' : n <= 50 ? '1-50 employees' : n <= 200 ? '51-200 employees' : n <= 1000 ? '201-1000 employees' : 'over 1000 employees');

/**
 * What happens on submit. The visitor is answered before any of this runs.
 *
 * Every DRiX module is called exactly as built, with the input its contract names, and what it
 * returns is stored and shown untouched. This file only sequences them and passes one module's
 * output to the next, the way DRiX Engage does.
 *
 *   lane A  sma (TDE only) -> acknowledgement email to the customer
 *   lane B  TDE company profile (builds the company's atoms; gives industry, sub-industry, size)
 *           then in parallel: company-research, industry-research, subindustry-research,
 *             role-research, solution-research
 *           then pain-points for company, sub-industry, industry and role (in parallel)
 *           then brief -> strategy (the module's own top pick) -> question-blocks
 *   then    one email to the seller's team with every layer, per-step timings, and a copy of the
 *           acknowledgement
 *
 * Every step records its error and the run carries on. The text SMA chat bot is v2: rec.chat.
 */
function makePipeline({ store, callModule, send, forms, tde = makeTde(), env = process.env, log = console.log, now = Date.now }) {
  async function run(id) {
    const rec = store.get(id);
    const cfg = forms[rec.form_key];
    const T0 = now();
    const errors = {};
    const steps = [];
    rec.state = 'running'; store.save(rec);

    const timed = async (name, fn) => {
      const start = now() - T0;
      try { const v = await fn(); steps.push({ name, start_ms: start, ms: now() - T0 - start, ok: true }); return v; }
      catch (e) { errors[name] = e.message; log(`[form ${id}] ${name}: ${e.message}`); steps.push({ name, start_ms: start, ms: now() - T0 - start, ok: false, error: e.message }); return null; }
    };
    // Who the research is about. A partner usually asks on behalf of an end customer; with none given it is the submitter's own company.
    const hasEnd = !!(rec.form.end_customer_name || rec.form.end_customer_domain);
    const target = { name: rec.form.end_customer_name || rec.form.company, domain: rec.domain };
    // The partner themselves, described from their email domain (a work address only; never guessed from a name).
    const partnerLane = (async () => {
      if (!rec.partner_domain || rec.partner_domain === rec.domain) return null;
      const pp = await timed('partner profile', () => tde.companyProfile(rec.partner_domain, rec.form.company, { maxWaitMs: 60000 }));
      return pp && { domain: rec.partner_domain, profile: pp.profile || {}, atom_count: pp.atoms.length };
    })();

    // The products they chose, each with its own vendor site from our list.
    const selected = (cfg.products || []).filter((x) => (rec.form.products || []).includes(x.name));
    // A vendor's own site has to be in TDE before anything can be said about it. Build it once, share it.
    const vendorReady = new Map();
    const ensureVendor = (p) => {
      if (!vendorReady.has(p.domain)) vendorReady.set(p.domain, timed(`vendor atoms ${p.name}`, () => tde.warmAndWait(p.domain, p.name, 75000)));
      return vendorReady.get(p.domain);
    };

    // lane A
    const laneA = (async () => {
      const inMeantime = await timed('sma (in the meantime)', () => buildInMeantime(rec.form, callModule, (m) => log(`[form ${id}] ${m}`), cfg.products || [], ensureVendor));
      const ack = renderAck({ form: rec.form, seller: cfg.seller, inMeantime: inMeantime || { answered: false, items: [] } });
      const out = { in_meantime: !!inMeantime?.answered, answers: inMeantime?.items || [], subject: ack.subject, ready_ms: now() - T0 };
      if (String(env.CUSTOMER_EMAIL || '').toLowerCase() === 'off') { out.sent = false; out.error = 'customer email is switched off'; }
      else {
        const r = await timed('customer email', () => send({ to: rec.form.email, subject: ack.subject, html: ack.html, text: ack.text, replyTo: cfg.notify[0] }).then((x) => { if (!x.ok) throw new Error(x.error); return x; }));
        out.sent = !!r; if (!r) out.error = errors['customer email'];
      }
      out.done_ms = now() - T0;
      return { ack, meta: out, answers: inMeantime?.items || [] };
    })();

    // lane B
    const laneB = (async () => {
      const R = { cards: {}, pains: {}, tde: null };
      if (!rec.domain) {
        errors.company = hasEnd
          ? `No website was given for ${target.name}, so it was not researched. A company's site is never guessed from its name.`
          : 'The email is a personal address. A company site is never guessed from the company name.';
        return R;
      }

      const prof = await timed('company profile', () => tde.companyProfile(rec.domain, target.name));
      const p = prof?.profile || {};
      R.tde = prof && { profile: p, atom_count: prof.atoms.length, warm: prof.warm, source: prof.source };
      const industry = p.industry || null; let subindustry = p.subindustry || p.sub_industry || null;
      const lead = hasEnd ? null : (p.leadership || []).find((x) => x?.name && rec.form.name && x.name.toLowerCase() === rec.form.name.toLowerCase());
      const title = lead?.title || selected[0]?.likely_role || 'Head of IT or Security';
      R.role_basis = lead ? `${rec.form.name} is listed as ${lead.title}` : `assumed from the product asked about (${selected.length ? selected.map((x) => x.category).join(', ') : 'no product chosen'}); the form does not ask for a title`;
      const roleEntity = `${title}|${industry || 'unknown industry'}|${band(Number(p.employee_estimate) || null)}`;
      R.inputs = { industry, subindustry, role: roleEntity };

      const [company, ind, sub, role] = await Promise.all([
        timed('company-research', () => callModule('company-research', { domain: rec.domain, companyName: target.name }, { timeoutMs: 150000 })),
        industry ? timed('industry-research', () => callModule('industry-research', { entity: industry }, { timeoutMs: 150000 })) : null,
        subindustry ? timed('subindustry-research', () => callModule('subindustry-research', { entity: subindustry }, { timeoutMs: 150000 })) : null,
        timed('role-research', () => callModule('role-research', { entity: roleEntity }, { timeoutMs: 150000 })),
      ]);
      const solutions = await Promise.all(selected.map(async (x) => {
        await ensureVendor(x);
        return timed(`solution-research ${x.name}`, () => callModule('solution-research', { name: `${x.name} ${x.category}`, url: x.url, category: x.category }, { timeoutMs: 150000 }));
      }));
      R.company = company; R.cards.industry = ind; R.cards.subindustry = sub; R.cards.role = role;
      // TDE sometimes has no sub-industry. Company research already knows whether the company is a regulated bank,
      // so name the sub-industry from that (an input to the module, never a change to it) and run it afterwards.
      if (!subindustry && (company?.package?.isBankRegulated || /bank/i.test(industry || ''))) {
        const emp = Number(p.employee_estimate) || null;
        subindustry = emp && emp > 1000 ? 'Regional banking' : 'Community banking';
        R.subindustry_basis = `No sub-industry was on file; the industry is banking${company?.package?.isBankRegulated ? ' and the bank-regulator lookup found a record' : ''}, so "${subindustry}" was used`;
        R.inputs.subindustry = subindustry;
        R.cards.subindustry = await timed('subindustry-research', () => callModule('subindustry-research', { entity: subindustry }, { timeoutMs: 150000 }));
      }
      if (!industry) errors['industry-research'] = 'No industry on file for this company';
      if (!subindustry) errors['subindustry-research'] = 'No sub-industry on file for this company';

      const painIn = (level, entity) => ({ level, entity, cards: R.cards, inputs: { level, role: roleEntity } });
      const [pc, ps, pi, pr] = await Promise.all([
        timed('pain-points company', () => callModule('pain-points', painIn('company', rec.domain), { timeoutMs: 150000 })),
        subindustry ? timed('pain-points subindustry', () => callModule('pain-points', painIn('subindustry', subindustry), { timeoutMs: 150000 })) : null,
        industry ? timed('pain-points industry', () => callModule('pain-points', painIn('industry', industry), { timeoutMs: 150000 })) : null,
        timed('pain-points role', () => callModule('pain-points', painIn('role', roleEntity), { timeoutMs: 150000 })),
      ]);
      R.pains = { company: pc, subindustry: ps, industry: pi, role: pr };

      const briefCards = { company: pc, role: R.cards.role, subindustry: R.cards.subindustry, industry: R.cards.industry };
      R.brief = await timed('brief', () => callModule('brief', { cards: briefCards, strategyCount: 5 }, { timeoutMs: 30000 }));

      const grouped = {};
      for (const [lvl, key] of [['company', 'company_pain'], ['subindustry', 'subindustry_pain'], ['industry', 'industry_pain'], ['role', 'role_pain']]) {
        const c = R.pains[lvl]; if (c?.findings?.length) grouped[key] = c.findings.map((f) => { const { level, ...pain } = f.data || {}; return { ...pain, sources: f.sources }; });
      }
      const customer = { name: target.name, summary: p.description || p.summary || '', atoms: prof?.atoms || [] };
      // One strategy and one set of question blocks per product they chose.
      R.byProduct = await Promise.all(selected.map(async (x, i) => {
        const solution = solutions[i];
        const solutionIntel = solution?.text || solution || null;
        const out = { name: x.name, domain: x.domain, solution };
        out.strategy = await timed(`strategy ${x.name}`, () => callModule('strategy', {
          input: { customer, solution: solutionIntel, pains: grouped, how_we_got_this_contact: `${rec.form.name} at ${rec.form.company}${hasEnd ? ', a partner of ' + cfg.seller.name + ',' : ''} filled in the ${cfg.seller.name} web form${hasEnd ? ' for their customer ' + target.name : ''} asking about ${x.name}: ${rec.form.notes || 'no notes'}`, rep_wants_to_pitch: x.name },
          strategy_mix: R.brief?.strategy_mix, flowMode: 'default',
        }, { timeoutMs: 180000 }));
        const all = out.strategy?.strategies || [];
        out.chosen = all.find((st) => st.id === out.strategy?.top_pick_id) || all[0] || null;
        if (out.chosen) {
          out.questions = await timed(`question-blocks ${x.name}`, () => callModule('question-blocks', {
            customer, solutionIntel, painGroups: grouped, chosenStrategy: out.chosen,
            customerName: target.name, customerWebsite: `https://${rec.domain}`, industryName: industry,
          }, { timeoutMs: 180000 }));
        } else errors[`question-blocks ${x.name}`] = 'No strategy came back, so there is no angle to write questions for.';
        return out;
      }));
      return R;
    })();

    const [{ ack, meta, answers }, research] = await Promise.all([laneA, laneB]);
    research.answers = answers;
    research.partner = await partnerLane;
    research.target = target; research.has_end_customer = hasEnd;
    rec.ack = meta;
    rec.research = { ...research, errors };
    rec.timings = { total_ms: now() - T0, ack_ready_ms: meta.ready_ms, steps };
    const detailUrl = `${String(env.PUBLIC_URL || 'https://drix-form-staging-modules.up.railway.app').replace(/\/+$/, '')}/r/${rec.id}`;
    const brief = renderBrief({ rec, seller: cfg.seller, ack, detailUrl });
    rec.brief_html = brief.html;
    const s = await send({ to: cfg.notify, subject: brief.subject, html: brief.html, text: brief.text, replyTo: rec.form.email });
    rec.brief_email = { sent: !!s.ok, error: s.error };
    rec.state = s.ok ? 'done' : 'done_email_failed';
    log(`[form ${id}] ${rec.state} total=${rec.timings.total_ms}ms ack_ready=${meta.ready_ms}ms ack=${JSON.stringify(meta)} brief=${JSON.stringify(rec.brief_email)} errors=${JSON.stringify(errors)} steps=${JSON.stringify(steps.map((x) => [x.name, x.ms, x.ok]))}`);
    store.save(rec);
    return rec;
  }
  return { run, newId };
}

module.exports = { makePipeline, newId };
