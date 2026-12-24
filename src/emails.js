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
<p ${P}>Thank you for your request${ask ? ` about <strong>${esc(ask)}</strong>` : ''}. Someone from ${esc(seller.name)} will be with you in a little while.</p>
${meantime}
<p ${P}>Just reply to this email if anything changes.</p>
<p style="margin:16px 0 0">${esc(seller.name)}</p></div>`;
  const text = `Hi ${first},\n\nThank you for your request${ask ? ` about ${ask}` : ''}. Someone from ${seller.name} will be with you in a little while.\n${meantimeText}\nJust reply to this email if anything changes.\n\n${seller.name}\n`;
  return { subject, html, text };
}

const { show, card, sec, fail } = require('./render');

const target = (rec) => rec.research?.target || { name: rec.form.company, domain: rec.domain };
const partnerFacts = (pt) => { const p = pt?.profile || {}; return { description: p.description || p.summary || p.one_liner, industry: p.industry, employees: p.employee_estimate || p.employee_range, location: [p.city, p.state, p.country].filter(Boolean).join(', '), products_services: p.products_services, target_customers: p.target_customers }; };
const secs = (ms) => (ms == null ? 'n/a' : `${(ms / 1000).toFixed(1)}s`);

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
  if (r.has_end_customer && !rec.domain) out.push(`No website was given for ${target(rec).name}, so only the partner and the product were researched. Ask for their site and rerun.`);
  for (const bp of r.byProduct || []) {
    if (bp.error) out.push(`The research run for ${bp.name} did not complete: ${bp.error}`);
    else if (bp.lead && !bp.ok) out.push(`The research run for ${bp.name} came back incomplete. Read the full brief with care.`);
  }
  for (const [k, v] of Object.entries(E)) if (!/^engage build /.test(k)) out.push(`${k} did not complete: ${v}`);
  for (const a of r.answers || []) if (!a.answered) out.push(`We could not answer from ${a.product}'s own published material.`);
  return out;
}

function renderBrief({ rec, seller, ack, detailUrl }) {
  const f = rec.form; const r = rec.research || {}; const E = r.errors || {};
  const who = f.name || f.email;
  const subject = oneLine(plain(`New request: ${who}${f.title ? `, ${f.title},` : ''}${f.company ? ` at ${f.company}` : ''}${rec.research?.has_end_customer ? ` for ${target(rec).name}` : ''}${f.product ? ` (${f.product})` : ''}`)).slice(0, 200);
  const t = rec.timings || {};
  const chips = (f.products?.length ? f.products : [f.product]).filter(Boolean).map((x) => `<span style="display:inline-block;background:rgba(255,255,255,.18);border-radius:999px;padding:2px 10px;margin:0 6px 4px 0;font-size:13px">${esc(x)}</span>`).join('');

  const answers = (r.answers || []).map((a) => a.answered
    ? card2(a.partial ? C.orange : C.green, esc(a.product) + (a.partial ? ` <span style="font-weight:400;font-size:12px;color:${C.orange}">partial: general product facts only, their exact question is not confirmed</span>` : ''), `<div style="margin:0 0 6px;line-height:1.55">${esc(a.text)}</div>${small(a.sources.map((x) => `<a href="${esc(x.url)}" style="color:${C.blue}">${esc(x.url.replace(/^https?:\/\//, '').slice(0, 60))}</a>`).join(' &middot; '))}`)
    : card2(C.orange, esc(a.product), small('We have nothing citable that answers this yet. Read the full brief before you speak to them.'))).join('');

  const lead0 = (r.byProduct || []).map((bp) => bp.lead).find(Boolean);
  const allPains = lead0?.pain || [];
  const pains = allPains.filter((x) => x.tier === 'company').length ? allPains.filter((x) => x.tier === 'company') : allPains;
  const painCards = pains.slice(0, 3).map((d) => {
    const persona = d.owner ? `<div style="margin-top:4px"><span style="background:${C.wash};border-radius:4px;padding:1px 8px;font-size:12px;color:${C.ink}">${esc(d.owner)}</span> ${d.urgency ? `<span style="font-size:12px;color:${C.dim}">urgency ${esc(d.urgency)}</span>` : ''}</div>` : '';
    return card2(C.purple, esc(plain(d.title)), `<div style="line-height:1.5">${esc(firstSentences(d.detail || d.background))}</div>${persona}`);
  }).join('') || small('No company pain points came back.');
  const more = pains.length > 3 ? small(`${pains.length - 3} more in the full brief.`) : '';

  const prof = lead0?.profile || {};
  const bits = [lead0?.account?.employee_count ? `${lead0.account.employee_count} employees` : (prof.employee_range || ''), prof.industry || '', [prof.city, prof.state].filter(Boolean).join(', ')].filter(Boolean);
  const companyCard = lead0 ? `${h(C.blue, r.has_end_customer ? 'Who the customer is' : 'Who the company is')}${card2(C.blue, esc(lead0.account?.company_name || target(rec).name) + ` <span style="font-weight:400;font-size:12px;color:${C.dim}">${esc(lead0.account?.domain || '')}</span>`, `<div style="line-height:1.5">${esc(firstSentences(prof.description || prof.summary || lead0.brief?.background || ''))}</div>${bits.length ? small(esc(bits.join(' · '))) : ''}`)}` : '';
  const many = (r.byProduct || []).length > 1;
  const products = (r.byProduct || []).map((bp, i) => {
    const l = bp.lead; if (!l) return '';
    const c = (l.strategies || []).find((x) => x.id === l.chosen_strategy_id) || (l.strategies || [])[0];
    const strat = c ? card2(C.blue, esc(plain(c.title || c.id)), `${small(`${esc(c.target_persona || '')}${c.pain_anchor ? ` &middot; ${esc(c.pain_anchor)}` : ''}${c.confidence ? ` &middot; confidence ${esc(String(c.confidence))}` : ''}`)}<div style="line-height:1.5;margin-top:6px">${esc(firstSentences(c.explanation || c.customer_pain))}</div>${c.first_step ? `<div style="margin-top:8px;background:${C.wash};border-radius:6px;padding:8px 10px;font-size:14px"><strong>First step:</strong> ${esc(plain(c.first_step))}</div>` : ''}`)
      : small('No strategy came back.');
    const open = `<div style="margin:8px 0 0">${small(`<a href="${esc(bp.url || detailUrl || '#')}" style="color:${C.blue}">Open the full ${esc(bp.name)} brief</a>`)}</div>`;
    return `${h(C.blue, `The angle${many ? `: ${bp.name}` : ''}`)}${strat}${many ? open : ''}`;
  }).join('');

  const flags = dataFlags(rec);
  const flagBox = flags.length ? `${h(C.red, 'Check before you rely on it')}<div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:8px 14px"><ul style="margin:4px 0;padding-left:18px">${flags.map((x) => `<li style="margin:0 0 6px;line-height:1.45;font-size:14px">${esc(plain(x))}</li>`).join('')}</ul></div>` : '';

  const ackStatus = rec.ack?.sent ? 'sent to the customer' : `not sent (${rec.ack?.error || 'off'})`;
  const html = `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;font-size:15px;color:${C.ink};max-width:620px;margin:0 auto">
<div style="background:linear-gradient(135deg,#1e3a8a,#7c3aed);color:#fff;border-radius:12px 12px 0 0;padding:18px 20px">
<div style="font-size:12px;opacity:.8;letter-spacing:.08em;text-transform:uppercase">New request for ${esc(seller.name)}</div>
<div style="font-size:22px;font-weight:700;margin:4px 0 4px">${esc(who)}${f.title ? `, ${esc(f.title)}` : ''}${f.company ? ` at ${esc(f.company)}` : ''}</div>${r.has_end_customer ? `<div style="font-size:15px;margin:0 0 8px">for their customer <strong>${esc(target(rec).name)}</strong>${rec.domain ? ` (${esc(rec.domain)})` : ''}</div>` : ''}${chips}
<div style="font-size:13px;opacity:.9">${esc(f.email)}${rec.partner_domain ? ` &middot; ${esc(rec.partner_domain)}` : ''}</div></div>
<div style="border:1px solid #e2e8f0;border-top:0;border-radius:0 0 12px 12px;padding:6px 20px 20px">
${f.page ? `${h(C.dim, 'Where they were')}${small(esc(f.page))}` : ''}
${f.notes ? `${h(C.dim, 'What they asked')}<div style="background:${C.wash};border-radius:8px;padding:10px 14px;line-height:1.55">${esc(f.notes)}</div>` : ''}
${r.partner ? `${h(C.blue, 'The partner')}${card2(C.blue, esc(f.company) + ` <span style="font-weight:400;font-size:12px;color:${C.dim}">${esc(r.partner.domain)}</span>`, `<div style="line-height:1.5">${esc(firstSentences(partnerFacts(r.partner).description || 'No description is on file for them yet.', 2))}</div>${small([partnerFacts(r.partner).industry, partnerFacts(r.partner).employees ? partnerFacts(r.partner).employees + ' people' : '', partnerFacts(r.partner).location].filter(Boolean).map(esc).join(' &middot; '))}`)}` : ''}${h(C.green, 'What our research found')}${answers}
${companyCard}
${h(C.purple, 'Why it matters to them')}${painCards}${more}
${products}
${flagBox}
<div style="text-align:center;margin:24px 0 8px"><a href="${esc(detailUrl || '#')}" style="display:inline-block;background:${C.blue};color:#fff;text-decoration:none;font-weight:700;border-radius:8px;padding:11px 22px">Open the campaign in Engage</a></div>
${small(`The whole campaign is in Engage: every pain, all strategies, questions, call script, emails, LinkedIn messages and the landing page. Built in ${secs(t.total_ms)}; the acknowledgement was ready in ${secs(t.ack_ready_ms)}. No paid contact lookups were used.`)}
<hr style="border:none;border-top:1px solid #e2e8f0;margin:18px 0 10px">
${small(`<strong>Acknowledgement to the customer</strong> (${esc(ackStatus)})<br>Subject: ${esc(ack.subject)}`)}
</div></div>`;
  const text = `${subject}\n\n${f.name ? `${f.name} <${f.email}>` : f.email}${f.title ? `, ${f.title}` : ''}${f.company ? `, ${f.company}` : ''}\nProducts: ${f.product}\nNotes: ${f.notes}\n\nFull brief: ${detailUrl}\n\nAcknowledgement (${ackStatus}):\nSubject: ${ack.subject}\n\n${ack.text}`;
  return { subject, html, text };
}

module.exports = { renderAck, renderBrief, dataFlags };
