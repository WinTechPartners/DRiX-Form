'use strict';
const crypto = require('crypto');
const { companyDomain, capped } = require('./util');
const { buildInMeantime } = require('./inmeantime');
const { renderAck, renderBrief } = require('./emails');

const newId = () => `frm_${crypto.randomBytes(9).toString('hex')}`;

/**
 * What happens on submit. The caller has already answered the visitor, so nothing here blocks them.
 *
 *   lane A (fast): sma answers the question from TDE -> acknowledgement email to the customer
 *   lane B (slow): company-research -> pain-points -> question-blocks
 *   then: one email to the seller's team with the research and a copy of the acknowledgement
 *
 * Every step records its own error and the run carries on. Lane A never waits on lane B.
 * v2 text SMA chat bot: `rec.chat` is reserved; the bot would be offered from the acknowledgement
 * and read the same TDE collections. Not built.
 */
function makePipeline({ store, callModule, send, forms, env = process.env, log = console.log }) {
  async function run(id) {
    const rec = store.get(id);
    const cfg = forms[rec.form_key];
    const t0 = Date.now();
    const errors = {};
    rec.state = 'running'; store.save(rec);
    const note = (k) => (e) => { errors[k] = e.message; log(`[form ${id}] ${k}: ${e.message}`); };

    // lane A
    const laneA = (async () => {
      const inMeantime = await buildInMeantime(rec.form, callModule, (m) => log(`[form ${id}] ${m}`), cfg.products || []);
      const ack = renderAck({ form: rec.form, seller: cfg.seller, inMeantime });
      const out = { in_meantime: inMeantime.answered, subject: ack.subject };
      if (String(env.CUSTOMER_EMAIL || '').toLowerCase() === 'off') { out.sent = false; out.error = 'customer email is switched off'; }
      else {
        const r = await send({ to: rec.form.email, subject: ack.subject, html: ack.html, text: ack.text, replyTo: cfg.notify[0] });
        out.sent = !!r.ok; if (!r.ok) out.error = r.error;
      }
      return { ack, meta: out };
    })();

    // lane B
    const laneB = (async () => {
      const r = {};
      const co = rec.domain
        ? await capped(callModule('company-research', { domain: rec.domain, companyName: rec.form.company }, { timeoutMs: 120000 }), 125000, note('company'))
        : null;
      r.company = co;
      if (rec.domain) {
        const pains = await capped(callModule('pain-points', { level: 'company', entity: rec.domain }, { timeoutMs: 90000 }), 95000, note('pains'));
        r.pains = pains?.findings || [];
        if (pains && pains.status && pains.status !== 'ok') r.pains_status = pains.status;
      }
      const painGroups = { company_pain: (r.pains || []).map((p) => p.data).filter(Boolean) };
      const qb = await capped(callModule('question-blocks', {
        customer: { atoms: co?.intelAtoms || [], summary: co?.accountSummary || '' },
        solutionIntel: { product: rec.form.product || null, asked: rec.form.notes || null },
        painGroups,
        chosenStrategy: { title: rec.form.product || 'What they asked about', explanation: rec.form.notes, customer_pain: rec.form.notes, target_persona: 'General' },
        customerName: rec.form.company, customerWebsite: rec.domain ? `https://${rec.domain}` : null,
      }, { timeoutMs: 120000 }), 125000, note('questions'));
      r.questions = Array.isArray(qb?.questions) ? qb.questions : [];
      return r;
    })();

    const [{ ack, meta }, research] = await Promise.all([laneA, laneB]);
    rec.ack = meta;
    rec.research = { ...research, errors };
    rec.timings = { total: Date.now() - t0 };
    const brief = renderBrief({ rec, seller: cfg.seller, ack });
    const s = await send({ to: cfg.notify, subject: brief.subject, html: brief.html, text: brief.text, replyTo: rec.form.email });
    rec.brief_email = { sent: !!s.ok, error: s.error };
    rec.state = s.ok ? 'done' : 'done_email_failed';
    log(`[form ${id}] ${rec.state} ack=${JSON.stringify(meta)} brief=${JSON.stringify(rec.brief_email)} errors=${JSON.stringify(errors)}`);
    store.save(rec);
    return rec;
  }
  return { run, newId };
}

module.exports = { makePipeline, newId };
