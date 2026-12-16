'use strict';
const { esc, plain, oneLine } = require('./util');

const P = 'style="margin:0 0 12px;line-height:1.55"';
const WRAP = 'style="font-family:-apple-system,Segoe UI,Arial,sans-serif;font-size:15px;color:#111827;max-width:620px"';

/** The acknowledgement the customer gets. Returns { subject, html, text }. */
function renderAck({ form, seller, inMeantime }) {
  const first = oneLine(form.name).split(' ')[0] || 'there';
  const subject = plain(`Thanks, ${seller.name} has your request`);
  let meantime = '';
  let meantimeText = '';
  if (inMeantime?.answered) {
    const links = inMeantime.sources.map((s) => `<li><a href="${esc(s.url)}">${esc(s.url)}</a></li>`).join('');
    meantime = `<p ${P}><strong>In the meantime...</strong></p>
<p ${P}>${esc(inMeantime.text).replace(/\n{2,}/g, `</p><p ${P}>`).replace(/\n/g, '<br>')}</p>
${links ? `<p style="margin:0 0 4px">Where this comes from:</p><ul style="margin:0 0 12px;padding-left:20px">${links}</ul>` : ''}`;
    meantimeText = `\nIn the meantime...\n${inMeantime.text}\n${inMeantime.sources.map((s) => `- ${s.url}`).join('\n')}\n`;
  } else {
    meantime = `<p ${P}><strong>In the meantime...</strong></p><p ${P}>We would rather give you a real answer than a generic one, so the person who follows up will come ready to talk about what you asked.</p>`;
    meantimeText = '\nIn the meantime...\nWe would rather give you a real answer than a generic one, so the person who follows up will come ready to talk about what you asked.\n';
  }
  const ask = form.product || form.notes.slice(0, 120);
  const html = `<div ${WRAP}>
<p ${P}>Hi ${esc(first)},</p>
<p ${P}>Thank you for your request about <strong>${esc(ask)}</strong>. Someone from ${esc(seller.name)} will be with you in a little while.</p>
${meantime}
<p ${P}>Just reply to this email if anything changes.</p>
<p style="margin:16px 0 0">${esc(seller.name)}</p></div>`;
  const text = `Hi ${first},\n\nThank you for your request about ${ask}. Someone from ${seller.name} will be with you in a little while.\n${meantimeText}\nJust reply to this email if anything changes.\n\n${seller.name}\n`;
  return { subject, html, text };
}

const { show, card, sec, fail } = require('./render');

const secs = (ms) => (ms == null ? 'n/a' : `${(ms / 1000).toFixed(1)}s`);

/** The brief for the seller's team: every layer the modules returned, shown as returned. */
function renderBrief({ rec, seller, ack }) {
  const f = rec.form;
  const r = rec.research || {};
  const E = r.errors || {};
  const row = (k, v) => (v ? `<tr><td style="padding:2px 14px 2px 0;color:#6b7280">${esc(k)}</td><td>${esc(v)}</td></tr>` : '');
  const subject = oneLine(plain(`New request: ${f.name} at ${f.company}${f.product ? ` (${f.product})` : ''}`)).slice(0, 200);
  const t = rec.timings || {};
  const err = (k, label) => (E[k] ? fail(`${label} did not complete: ${E[k]}`) : '');

  const tde = r.tde?.profile || {};
  const profile = r.tde ? show({ description: tde.description || tde.summary, industry: tde.industry, subindustry: tde.subindustry || tde.sub_industry, employees: tde.employee_estimate || tde.employee_range, location: [tde.city, tde.state, tde.country].filter(Boolean).join(', '), products_services: tde.products_services, target_customers: tde.target_customers, leadership: tde.leadership, atoms_in_TDE: r.tde.atom_count }) : '';
  const co = r.company;
  const companyBody = co ? show({ accountSummary: co.accountSummary, dealSignals: co.dealSignals, complianceHooks: co.complianceHooks, criticalFindings: co.criticalFindings, emailSecurity: co.emailSecurity, financial: co.financial, techStack: co.techStack, orgSignals: co.orgSignals, buyingCommittee: co.buyingCommittee, isGreenfield: co.isGreenfield, isBankRegulated: co.isBankRegulated, isPubliclyTraded: co.isPubliclyTraded, hasAdvancedEmailSecurity: co.hasAdvancedEmailSecurity }) : '';

  const painBlock = (lvl, label) => (r.pains?.[lvl] ? card(r.pains[lvl]) : fail(E[`pain-points ${lvl}`] ? `${label} pain points did not complete: ${E[`pain-points ${lvl}`]}` : `${label} pain points were not run.`));

  const strategies = r.strategy?.strategies || [];
  const stratBody = strategies.length
    ? `<ol style="margin:0 0 8px;padding-left:22px">${strategies.map((x) => `<li style="margin:0 0 10px">${x.id === r.chosen?.id ? '<strong>(chosen, the module\'s top pick)</strong> ' : ''}${show(x)}</li>`).join('')}</ol>${r.brief ? `<p style="color:#6b7280">Strategy mix from the brief: ${esc(JSON.stringify(r.brief.strategy_mix))}. Layer weights: ${esc(JSON.stringify(r.brief.weights))}. Thin layers: ${esc((r.brief.thin || []).join(', ') || 'none')}.</p>` : ''}`
    : fail(E.strategy ? `Strategy did not complete: ${E.strategy}` : 'No strategies came back.');

  const q = r.questions;
  const qBody = q ? show(q) : fail(E['question-blocks'] ? `Question blocks did not complete: ${E['question-blocks']}` : 'Question blocks were not run.');

  const timingRows = (t.steps || []).map((x) => `<tr><td style="padding:1px 14px 1px 0">${esc(x.name)}</td><td style="text-align:right;padding-right:14px">${secs(x.ms)}</td><td style="color:#6b7280">started at ${secs(x.start_ms)}${x.ok ? '' : ' (failed)'}</td></tr>`).join('');

  const ackStatus = rec.ack?.sent ? 'sent to the customer' : `NOT sent (${rec.ack?.error || 'off'})`;
  const html = `<div ${WRAP}>
<p style="margin:0 0 4px;color:#6b7280;font-size:13px">DRiX Form</p>
<h2 style="margin:0 0 12px;font-size:20px">${esc(f.name)} at ${esc(f.company)}</h2>
<table style="border-collapse:collapse;margin:0 0 12px">${row('Email', f.email)}${row('Company', f.company)}${row('Domain', rec.domain || 'unknown, personal email')}${row('Product / solution', f.product)}${row('Notes', f.notes)}${row('Received', rec.created_at)}</table>
${sec('Timing', `<table style="border-collapse:collapse;margin:0 0 6px"><tr><td style="padding:1px 14px 1px 0"><strong>Acknowledgement ready</strong></td><td style="text-align:right;padding-right:14px"><strong>${secs(t.ack_ready_ms)}</strong></td><td></td></tr>${timingRows}<tr><td style="padding:4px 14px 1px 0"><strong>Total</strong></td><td style="text-align:right;padding-right:14px"><strong>${secs(t.total_ms)}</strong></td><td></td></tr></table>`)}
${sec('The company', err('TDE company profile', 'TDE company profile') + err('company-research', 'Company research') + (E.company ? fail(E.company) : '') + `<h4 style="margin:10px 0 4px">What TDE knows</h4>${profile}<h4 style="margin:10px 0 4px">Company research</h4>${companyBody}`)}
${sec('Sub-industry', (r.subindustry_basis ? `<p style="margin:0 0 6px;color:#6b7280">${esc(r.subindustry_basis)}</p>` : '') + (r.cards?.subindustry ? card(r.cards.subindustry) : fail(E['subindustry-research'] || 'Not run.')), r.inputs?.subindustry)}
${sec('Industry', r.cards?.industry ? card(r.cards.industry) : fail(E['industry-research'] || 'Not run.'), r.inputs?.industry)}
${sec('The role', `<p style="margin:0 0 6px;color:#6b7280">${esc(r.role_basis || '')}</p>${r.cards?.role ? card(r.cards.role) : fail(E['role-research'] || 'Not run.')}`, r.inputs?.role)}
${sec('The solution', r.solution ? show(r.solution) : fail(E['solution-research'] || 'Not run: the product is not on the vendor list.'), f.product)}
${sec('Company pain points', painBlock('company', 'Company'))}
${sec('Sub-industry pain points', painBlock('subindustry', 'Sub-industry'))}
${sec('Industry pain points', painBlock('industry', 'Industry'))}
${sec('Role pain points', painBlock('role', 'Role'))}
${sec('Strategies', stratBody)}
${sec('Question blocks', qBody, r.chosen ? `for: ${r.chosen.title || r.chosen.id}` : '')}
<hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0">
<p style="margin:0 0 6px"><strong>Acknowledgement email</strong> <span style="color:#6b7280">(${esc(ackStatus)})</span></p>
<div style="border:1px solid #e5e7eb;border-radius:8px;padding:12px 16px">
<p style="margin:0 0 10px;color:#6b7280;font-size:13px">To: ${esc(f.email)}<br>Subject: ${esc(ack.subject)}</p>${ack.html}</div>
<p style="margin:16px 0 0;color:#6b7280;font-size:13px">Every section is the modules' own output, unedited. No paid contact lookups were used.</p></div>`;
  const text = `${subject}\n\n${f.name} <${f.email}>, ${f.company}\nProduct: ${f.product}\nNotes: ${f.notes}\n\nTotal ${secs(t.total_ms)}; acknowledgement ready ${secs(t.ack_ready_ms)}.\n\nAcknowledgement (${ackStatus}):\nSubject: ${ack.subject}\n\n${ack.text}`;
  return { subject, html, text };
}

module.exports = { renderAck, renderBrief };
