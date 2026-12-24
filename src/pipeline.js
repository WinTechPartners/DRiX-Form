'use strict';
const crypto = require('crypto');
const { companyDomain } = require('./util');
const { buildInMeantime } = require('./inmeantime');
const { renderAck, renderBrief } = require('./emails');
const { makeTde } = require('./tde');
const { makeEngage } = require('./engage');
const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
function makePipeline({ store, callModule, send, forms, tde = makeTde(), env = process.env, engage = makeEngage({ env }), sleep = defaultSleep, log = console.log, now = Date.now }) {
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

    // lane B: hand the lead to Engage, which builds the full campaign. The rep opens it as a normal Engage lead.
    const laneB = (async () => {
      const R = { byProduct: [] };
      if (!rec.domain) {
        errors.company = hasEnd
          ? `No website was given for ${target.name}, so it was not researched. A company's site is never guessed from its name.`
          : 'The email is a personal address. A company site is never guessed from the company name.';
        return R;
      }
      const where = rec.form.page ? ` (they were on ${rec.form.page})` : '';
      const detail = (x) => `${rec.form.name || rec.form.email}${rec.form.title ? ` (${rec.form.title})` : ''} at ${rec.form.company}${hasEnd ? `, a partner of ${cfg.seller.name},` : ''} filled out the ${cfg.seller.name} web form${hasEnd ? ` for their customer ${target.name}` : ''} asking about ${x.name}${where}.${rec.form.notes ? ` They wrote: ${String(rec.form.notes).slice(0, 400)}` : ''}`;
      R.byProduct = await Promise.all(selected.map(async (x) => {
        const out = { name: x.name, domain: x.domain };
        const h = await timed(`engage hand-off ${x.name}`, () => engage.handoff({
          source: 'customer', rep_email: [].concat(cfg.notify)[0], project_name: `${cfg.seller.name} web form`,
          solution_url: x.url, domain: rec.domain, company_name: target.name,
          lead_source: { kind: 'inbound_form', detail: detail(x).slice(0, 590) },
          brief: [
            `INBOUND INQUIRY. ${detail(x)} This is why the rep is calling, and it outranks everything else.`,
            `Every pain point and strategy should bear on ${x.name} and the problems around it at this company.`,
          ].join('\n'),
          // The person who filled the form is the partner (or the company itself when there is no end customer).
          contacts: hasEnd ? [] : [{ slot: 'c1', name: rec.form.name || null, email: rec.form.email, title: rec.form.title || x.likely_role || null }],
        }));
        if (!h) return { ...out, error: errors[`engage hand-off ${x.name}`] };
        Object.assign(out, { account_id: h.account_id, job_id: h.job_id, url: h.url });
        // The campaign is built in the background. Wait for it, so the rep's email can say why it matters to them.
        const until = now() + Number(env.ENGAGE_WAIT_MS || 25 * 60 * 1000);
        let state = 'running';
        while (now() < until) {
          const st = await engage.status(h.job_id).catch((e) => ({ state: 'unknown', error: e.message }));
          state = st.state;
          if (state === 'done') break;
          if (state === 'failed') { errors[`engage build ${x.name}`] = st.error || 'The build failed.'; break; }
          await sleep(Number(env.ENGAGE_POLL_MS || 10000));
        }
        out.state = state;
        if (state === 'done') out.lead = await timed(`engage result ${x.name}`, () => engage.result(h.account_id));
        else if (state !== 'failed') errors[`engage build ${x.name}`] = 'The build was still running when the email went out. It will be ready in the lead.';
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
    const detailUrl = research.byProduct.find((b) => b.url)?.url || null;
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
