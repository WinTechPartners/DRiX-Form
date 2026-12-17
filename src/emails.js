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
  const answered = (inMeantime?.items || []).filter((i) => i.answered);
  if (answered.length) {
    const many = (inMeantime.items || []).length > 1;
    meantime = `<p ${P}><strong>In the meantime...</strong></p>` + answered.map((i) => {
      const links = i.sources.map((x) => `<li><a href="${esc(x.url)}">${esc(x.url)}</a></li>`).join('');
      return `${many ? `<p style="margin:0 0 4px"><strong>${esc(i.product)}</strong></p>` : ''}<p ${P}>${esc(i.text).replace(/\n{2,}/g, `</p><p ${P}>`).replace(/\n/g, '<br>')}</p>${links ? `<p style="margin:0 0 4px">Where this comes from:</p><ul style="margin:0 0 12px;padding-left:20px">${links}</ul>` : ''}`;
    }).join('');
    meantimeText = `\nIn the meantime...\n` + answered.map((i) => `${many ? `${i.product}: ` : ''}${i.text}\n${i.sources.map((x) => `- ${x.url}`).join('\n')}\n`).join('\n');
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

const target = (rec) => rec.research?.target || { name: rec.form.company, domain: rec.domain };
const partnerFacts = (pt) => { const p = pt?.profile || {}; return { description: p.description || p.summary || p.one_liner, industry: p.industry, employees: p.employee_estimate || p.employee_range, location: [p.city, p.state, p.country].filter(Boolean).join(', '), products_services: p.products_services, target_customers: p.target_customers }; };
const secs = (ms) => (ms == null ? 'n/a' : `${(ms / 1000).toFixed(1)}s`);

/** The brief for the seller's team: every layer the modules returned, shown as returned. */
function renderDetail({ rec, seller, ack }) {
  ack = ack || renderAck({ form: rec.form, seller, inMeantime: { answered: false, items: rec.research?.answers || [] } });
  const f = rec.form;
  const r = rec.research || {};
  const E = r.errors || {};
  const row = (k, v) => (v ? `<tr><td style="padding:2px 14px 2px 0;color:#6b7280">${esc(k)}</td><td>${esc(v)}</td></tr>` : '');
  const subject = oneLine(plain(`New request: ${f.name} at ${f.company}${rec.research?.has_end_customer ? ` for ${target(rec).name}` : ''}${f.product ? ` (${f.product})` : ''}`)).slice(0, 200);
  const t = rec.timings || {};
  const err = (k, label) => (E[k] ? fail(`${label} did not complete: ${E[k]}`) : '');

  const tde = r.tde?.profile || {};
  const profile = r.tde ? show({ description: tde.description || tde.summary, industry: tde.industry, subindustry: tde.subindustry || tde.sub_industry, employees: tde.employee_estimate || tde.employee_range, location: [tde.city, tde.state, tde.country].filter(Boolean).join(', '), products_services: tde.products_services, target_customers: tde.target_customers, leadership: tde.leadership, facts_on_file: r.tde.atom_count }) : '';
  const co = r.company;
  const companyBody = co ? show({ accountSummary: co.accountSummary, dealSignals: co.dealSignals, complianceHooks: co.complianceHooks, criticalFindings: co.criticalFindings, emailSecurity: co.emailSecurity, financial: co.financial, techStack: co.techStack, orgSignals: co.orgSignals, buyingCommittee: co.buyingCommittee, isGreenfield: co.isGreenfield, isBankRegulated: co.isBankRegulated, isPubliclyTraded: co.isPubliclyTraded, hasAdvancedEmailSecurity: co.hasAdvancedEmailSecurity }) : '';

  const painBlock = (lvl, label) => (r.pains?.[lvl] ? card(r.pains[lvl]) : fail(E[`pain-points ${lvl}`] ? `${label} pain points did not complete: ${E[`pain-points ${lvl}`]}` : `${label} pain points were not run.`));

  const perProduct = (r.byProduct || []).map((bp) => {
    const strategies = bp.strategy?.strategies || [];
    const stratBody = strategies.length
      ? `<ol style="margin:0 0 8px;padding-left:22px">${strategies.map((x) => `<li style="margin:0 0 10px">${x.id === bp.chosen?.id ? '<strong>(chosen, the module\'s top pick)</strong> ' : ''}${show(x)}</li>`).join('')}</ol>`
      : fail(E[`strategy ${bp.name}`] ? `Strategy did not complete: ${E[`strategy ${bp.name}`]}` : 'No strategies came back.');
    const qBody = bp.questions ? show(bp.questions) : fail(E[`question-blocks ${bp.name}`] ? `Question blocks did not complete: ${E[`question-blocks ${bp.name}`]}` : 'Question blocks were not run.');
    return sec(`${bp.name}: the solution`, bp.solution ? show(bp.solution) : fail(E[`solution-research ${bp.name}`] || 'Not run.'))
      + sec(`${bp.name}: strategies`, stratBody)
      + sec(`${bp.name}: question blocks`, qBody, bp.chosen ? `for: ${bp.chosen.title || bp.chosen.id}` : '');
  }).join('');
  const briefNote = r.brief ? `<p style="color:#6b7280">Strategy mix from the brief: ${esc(JSON.stringify(r.brief.strategy_mix))}. Layer weights: ${esc(JSON.stringify(r.brief.weights))}. Thin layers: ${esc((r.brief.thin || []).join(', ') || 'none')}.</p>` : '';

  const timingRows = (t.steps || []).map((x) => `<tr><td style="padding:1px 14px 1px 0">${esc(x.name)}</td><td style="text-align:right;padding-right:14px">${secs(x.ms)}</td><td style="color:#6b7280">started at ${secs(x.start_ms)}${x.ok ? '' : ' (failed)'}</td></tr>`).join('');

  const ackStatus = rec.ack?.sent ? 'sent to the customer' : `NOT sent (${rec.ack?.error || 'off'})`;
  const html = `<div ${WRAP}>
<p style="margin:0 0 4px;color:#6b7280;font-size:13px">DRiX Form</p>
<h2 style="margin:0 0 12px;font-size:20px">${esc(f.name)} at ${esc(f.company)}</h2>
<table style="border-collapse:collapse;margin:0 0 12px">${row('Email', f.email)}${row('Company', f.company)}${row('Their customer', r.has_end_customer ? target(rec).name : '')}${row('Researched site', rec.domain || 'none (not guessed)')}${row('Product / solution', f.product)}${row('Notes', f.notes)}${row('Received', rec.created_at)}</table>
${sec('Timing', `<table style="border-collapse:collapse;margin:0 0 6px"><tr><td style="padding:1px 14px 1px 0"><strong>Acknowledgement ready</strong></td><td style="text-align:right;padding-right:14px"><strong>${secs(t.ack_ready_ms)}</strong></td><td></td></tr>${timingRows}<tr><td style="padding:4px 14px 1px 0"><strong>Total</strong></td><td style="text-align:right;padding-right:14px"><strong>${secs(t.total_ms)}</strong></td><td></td></tr></table>`)}
${sec('The partner', r.partner ? show(partnerFacts(r.partner)) : fail(E['partner profile'] || (rec.partner_domain ? 'The submitter is the company being researched.' : 'The email is a personal address, so the partner was not researched.')), rec.partner_domain || '')}
${sec(r.has_end_customer ? 'The end customer' : 'The company', err('company profile', 'Company profile') + err('company-research', 'Company research') + (E.company ? fail(E.company) : '') + `<h4 style="margin:10px 0 4px">What we know</h4>${profile}<h4 style="margin:10px 0 4px">Company research</h4>${companyBody}`)}
${sec('Sub-industry', (r.subindustry_basis ? `<p style="margin:0 0 6px;color:#6b7280">${esc(r.subindustry_basis)}</p>` : '') + (r.cards?.subindustry ? card(r.cards.subindustry) : fail(E['subindustry-research'] || 'Not run.')), r.inputs?.subindustry)}
${sec('Industry', r.cards?.industry ? card(r.cards.industry) : fail(E['industry-research'] || 'Not run.'), r.inputs?.industry)}
${sec('The role', `<p style="margin:0 0 6px;color:#6b7280">${esc(r.role_basis || '')}</p>${r.cards?.role ? card(r.cards.role) : fail(E['role-research'] || 'Not run.')}`, r.inputs?.role)}
${sec('Company pain points', painBlock('company', 'Company'))}
${sec('Sub-industry pain points', painBlock('subindustry', 'Sub-industry'))}
${sec('Industry pain points', painBlock('industry', 'Industry'))}
${sec('Role pain points', painBlock('role', 'Role'))}
${briefNote}
${perProduct}
<hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0">
<p style="margin:0 0 6px"><strong>Acknowledgement email</strong> <span style="color:#6b7280">(${esc(ackStatus)})</span></p>
<div style="border:1px solid #e5e7eb;border-radius:8px;padding:12px 16px">
<p style="margin:0 0 10px;color:#6b7280;font-size:13px">To: ${esc(f.email)}<br>Subject: ${esc(ack.subject)}</p>${ack.html}</div>
<p style="margin:16px 0 0;color:#6b7280;font-size:13px">Every section is the modules' own output, unedited. No paid contact lookups were used.</p></div>`;
  const text = `${subject}\n\n${f.name} <${f.email}>, ${f.company}\nProduct: ${f.product}\nNotes: ${f.notes}\n\nTotal ${secs(t.total_ms)}; acknowledgement ready ${secs(t.ack_ready_ms)}.\n\nAcknowledgement (${ackStatus}):\nSubject: ${ack.subject}\n\n${ack.text}`;
  const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(subject)}</title></head><body style="margin:0;padding:18px">${html}</body></html>`;
  return { subject, html: page, text };
}

// ---------------------------------------------------------------------------------------------
// The email for the seller's team: short, for a sales rep. The answer first, then the pains,
// the angle and the three questions. Everything it shows is what the modules returned, picked and
// laid out, not rewritten. The complete output is one click away.
// ---------------------------------------------------------------------------------------------
const C = { blue: '#2563eb', green: '#059669', orange: '#ea580c', purple: '#7c3aed', red: '#dc2626', ink: '#0f172a', dim: '#64748b', wash: '#f1f5f9' };
const card2 = (color, title, body) => `<div style="border:1px solid #e2e8f0;border-left:4px solid ${color};border-radius:8px;padding:10px 14px;margin:0 0 10px;background:#fff"><div style="font-weight:700;color:${C.ink};margin:0 0 4px">${title}</div>${body}</div>`;
const h = (color, label) => `<div style="margin:22px 0 8px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;font-weight:700;color:${color}">${esc(label)}</div>`;
const small = (t) => `<div style="color:${C.dim};font-size:13px;line-height:1.5">${t}</div>`;
const firstSentences = (t, n = 2) => (String(plain(t || '')).match(/[^.!?]+[.!?]+/g) || [plain(t || '')]).slice(0, n).join(' ').trim();

/** Things in the data a rep should not take at face value. */
function dataFlags(rec) {
  const r = rec.research || {}; const E = r.errors || {}; const out = [];
  const ind = String(r.tde?.profile?.industry || '').toLowerCase();
  if (/bank/.test(ind) && r.company && r.company.isBankRegulated === false) out.push(`Our research lists ${target(rec).name}'s industry as ${r.tde.profile.industry}, but the bank-regulator lookup found no record, so its "not a regulated bank" flag looks wrong. The lookup probably missed the legal name.`);
  if (r.brief?.thin?.length) out.push(`These layers came back thin, so the pains lean on the company layer: ${r.brief.thin.join(', ')}. They keep building in the background, so the next request is richer.`);
  if (r.has_end_customer && !rec.domain) out.push(`No website was given for ${target(rec).name}, so only the partner and the product were researched. Ask for their site and rerun.`);
  if (r.subindustry_basis) out.push(r.subindustry_basis + '.');
  if (r.role_basis) out.push(`The role is a guess: ${r.role_basis}.`);
  for (const [k, v] of Object.entries(E)) if (!/^pain-points|subindustry-research|industry-research/.test(k)) out.push(`${k} did not complete: ${v}`);
  for (const a of r.answers || []) if (!a.answered) out.push(`We could not answer from ${a.product}'s own published material.`);
  return out;
}

function renderBrief({ rec, seller, ack, detailUrl }) {
  const f = rec.form; const r = rec.research || {}; const E = r.errors || {};
  const subject = oneLine(plain(`New request: ${f.name} at ${f.company}${rec.research?.has_end_customer ? ` for ${target(rec).name}` : ''}${f.product ? ` (${f.product})` : ''}`)).slice(0, 200);
  const t = rec.timings || {};
  const chips = (f.products?.length ? f.products : [f.product]).filter(Boolean).map((x) => `<span style="display:inline-block;background:rgba(255,255,255,.18);border-radius:999px;padding:2px 10px;margin:0 6px 4px 0;font-size:13px">${esc(x)}</span>`).join('');

  const answers = (r.answers || []).map((a) => a.answered
    ? card2(a.partial ? C.orange : C.green, esc(a.product) + (a.partial ? ` <span style="font-weight:400;font-size:12px;color:${C.orange}">partial: general product facts only, their exact question is not confirmed</span>` : ''), `<div style="margin:0 0 6px;line-height:1.55">${esc(a.text)}</div>${small(a.sources.map((x) => `<a href="${esc(x.url)}" style="color:${C.blue}">${esc(x.url.replace(/^https?:\/\//, '').slice(0, 60))}</a>`).join(' &middot; '))}`)
    : card2(C.orange, esc(a.product), small('We have nothing citable that answers this yet. Read the full brief before you speak to them.'))).join('');

  const pains = r.pains?.company?.findings || [];
  const painCards = pains.slice(0, 3).map((x) => {
    const d = x.data || {};
    const persona = d.persona_primary?.title ? `<div style="margin-top:4px"><span style="background:${C.wash};border-radius:4px;padding:1px 8px;font-size:12px;color:${C.ink}">${esc(d.persona_primary.title)}</span> ${d.persona_primary.urgency ? `<span style="font-size:12px;color:${C.orange}">urgency ${esc(d.persona_primary.urgency)}</span>` : ''}</div>` : '';
    return card2(C.purple, esc(plain(d.title || x.claim)), `<div style="line-height:1.5">${esc(firstSentences(d.description || x.claim))}</div>${persona}`);
  }).join('') || small(esc(E['pain-points company'] || 'No company pain points came back.'));
  const more = pains.length > 3 ? small(`${pains.length - 3} more in the full brief.`) : '';

  const products = (r.byProduct || []).map((bp) => {
    const c = bp.chosen;
    const strat = c ? card2(C.blue, esc(plain(c.title || c.id)), `${small(`${esc(c.target_persona || '')}${c.pain_anchor ? ` &middot; ${esc(c.pain_anchor)}` : ''}${c.confidence ? ` &middot; confidence ${esc(String(c.confidence))}` : ''}`)}<div style="margin:6px 0 0;line-height:1.5">${esc(firstSentences(c.explanation, 2))}</div>${c.first_step ? `<div style="margin:8px 0 0;background:${C.wash};border-radius:6px;padding:8px 10px;font-size:14px"><strong>First step:</strong> ${esc(plain(c.first_step))}</div>` : ''}`)
      : small(esc(E[`strategy ${bp.name}`] || 'No strategy came back.'));
    const qs = (bp.questions?.questions || []).slice(0, 3).map((q, i) => card2([C.green, C.orange, C.purple][i % 3], esc(String(plain(q.stage || `Question ${i + 1}`))), `<div style="line-height:1.55">${esc(plain(q.question || ''))}</div>`)).join('')
      || small(esc(E[`question-blocks ${bp.name}`] || 'No question blocks came back.'));
    const who = bp.questions?.whoIsThis ? `<div style="margin:0 0 10px;line-height:1.5">${esc(firstSentences(bp.questions.whoIsThis, 2))}</div>` : '';
    return `${h(C.blue, `The angle${(r.byProduct || []).length > 1 ? `: ${bp.name}` : ''}`)}${strat}${h(C.green, `Three questions to ask${(r.byProduct || []).length > 1 ? `: ${bp.name}` : ''}`)}${who}${qs}`;
  }).join('');

  const flags = dataFlags(rec);
  const flagBox = flags.length ? `${h(C.red, 'Check before you rely on it')}<div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:8px 14px"><ul style="margin:4px 0;padding-left:18px">${flags.map((x) => `<li style="margin:0 0 6px;line-height:1.45;font-size:14px">${esc(plain(x))}</li>`).join('')}</ul></div>` : '';

  const ackStatus = rec.ack?.sent ? 'sent to the customer' : `not sent (${rec.ack?.error || 'off'})`;
  const html = `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;font-size:15px;color:${C.ink};max-width:620px;margin:0 auto">
<div style="background:linear-gradient(135deg,#1e3a8a,#7c3aed);color:#fff;border-radius:12px 12px 0 0;padding:18px 20px">
<div style="font-size:12px;opacity:.8;letter-spacing:.08em;text-transform:uppercase">New request for ${esc(seller.name)}</div>
<div style="font-size:22px;font-weight:700;margin:4px 0 4px">${esc(f.name)} at ${esc(f.company)}</div>${r.has_end_customer ? `<div style="font-size:15px;margin:0 0 8px">for their customer <strong>${esc(target(rec).name)}</strong>${rec.domain ? ` (${esc(rec.domain)})` : ''}</div>` : ''}${chips}
<div style="font-size:13px;opacity:.9">${esc(f.email)}${rec.partner_domain ? ` &middot; ${esc(rec.partner_domain)}` : ''}</div></div>
<div style="border:1px solid #e2e8f0;border-top:0;border-radius:0 0 12px 12px;padding:6px 20px 20px">
${f.notes ? `${h(C.dim, 'What they asked')}<div style="background:${C.wash};border-radius:8px;padding:10px 14px;line-height:1.55">${esc(f.notes)}</div>` : ''}
${r.partner ? `${h(C.blue, 'The partner')}${card2(C.blue, esc(f.company) + ` <span style="font-weight:400;font-size:12px;color:${C.dim}">${esc(r.partner.domain)}</span>`, `<div style="line-height:1.5">${esc(firstSentences(partnerFacts(r.partner).description || 'No description is on file for them yet.', 2))}</div>${small([partnerFacts(r.partner).industry, partnerFacts(r.partner).employees ? partnerFacts(r.partner).employees + ' people' : '', partnerFacts(r.partner).location].filter(Boolean).map(esc).join(' &middot; '))}`)}` : ''}${h(C.green, 'What our research found')}${answers}
${h(C.purple, 'Their top pains')}${painCards}${more}
${products}
${flagBox}
<div style="text-align:center;margin:24px 0 8px"><a href="${esc(detailUrl || '#')}" style="display:inline-block;background:${C.blue};color:#fff;text-decoration:none;font-weight:700;border-radius:8px;padding:11px 22px">Open the full brief</a></div>
${small(`Company profile, every pain layer, all strategies, full question blocks with responses and pivots. Built in ${secs(t.total_ms)}; the acknowledgement was ready in ${secs(t.ack_ready_ms)}. No paid contact lookups were used.`)}
<hr style="border:none;border-top:1px solid #e2e8f0;margin:18px 0 10px">
${small(`<strong>Acknowledgement to the customer</strong> (${esc(ackStatus)})<br>Subject: ${esc(ack.subject)}`)}
</div></div>`;
  const text = `${subject}\n\n${f.name} <${f.email}>, ${f.company}\nProducts: ${f.product}\nNotes: ${f.notes}\n\nFull brief: ${detailUrl}\n\nAcknowledgement (${ackStatus}):\nSubject: ${ack.subject}\n\n${ack.text}`;
  return { subject, html, text };
}

module.exports = { renderAck, renderBrief, renderDetail, dataFlags };
