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

const section = (title, inner) => (inner ? `<p style="margin:16px 0 4px"><strong>${esc(title)}</strong></p>${inner}` : '');
const failNote = (s) => `<p style="margin:0 0 8px;color:#6b7280">${esc(s)}</p>`;

/** The brief for the seller's team. `ack` is the exact email the customer got (or would have got). */
function renderBrief({ rec, seller, ack }) {
  const f = rec.form;
  const r = rec.research || {};
  const row = (k, v) => (v ? `<tr><td style="padding:2px 14px 2px 0;color:#6b7280">${esc(k)}</td><td>${esc(v)}</td></tr>` : '');
  const subject = oneLine(plain(`New request: ${f.name} at ${f.company}${f.product ? ` (${f.product})` : ''}`)).slice(0, 200);

  const co = r.company;
  const companyHtml = co
    ? `${co.accountSummary ? `<p ${P}>${esc(plain(co.accountSummary))}</p>` : ''}${(co.dealSignals || []).length ? `<ul style="margin:0 0 12px;padding-left:20px">${co.dealSignals.slice(0, 6).map((s) => `<li>${esc(plain(typeof s === 'string' ? s : s.signal || s.claim || s.title || JSON.stringify(s)))}</li>`).join('')}</ul>` : ''}`
    : failNote(r.errors?.company ? `Company research did not complete: ${r.errors.company}` : (rec.domain ? 'Company research returned nothing.' : 'No company research: the email is a personal address, and we do not guess a domain from the company name.'));

  const pains = (r.pains || []);
  const painsHtml = pains.length
    ? `<ul style="margin:0 0 12px;padding-left:20px">${pains.map((p) => `<li><strong>${esc(plain(p.data?.title || p.claim))}</strong>${p.data?.description ? `: ${esc(plain(p.data.description))}` : ''}${p.data?.evidence ? ` <span style="color:#6b7280">${esc(plain(p.data.evidence))}</span>` : ''}</li>`).join('')}</ul>`
    : failNote(r.errors?.pains ? `Pain points did not complete: ${r.errors.pains}` : 'No cited pain points yet: TDE has too little on this company.');

  const qs = (r.questions || []);
  const qHtml = qs.length
    ? `<ol style="margin:0 0 12px;padding-left:20px">${qs.map((q) => `<li><strong>${esc(plain(q.question))}</strong>${q.purpose ? `<br><span style="color:#6b7280">${esc(plain(q.purpose))}</span>` : ''}</li>`).join('')}</ol>`
    : failNote(r.errors?.questions ? `Questions did not complete: ${r.errors.questions}` : 'No questions generated.');

  const ackStatus = rec.ack?.sent ? 'sent to the customer' : `NOT sent (${rec.ack?.error || 'off'})`;
  const html = `<div ${WRAP}>
<p style="margin:0 0 4px;color:#6b7280;font-size:13px">DRiX Form</p>
<h2 style="margin:0 0 12px;font-size:20px">${esc(f.name)} at ${esc(f.company)}</h2>
<table style="border-collapse:collapse;margin:0 0 12px">${row('Email', f.email)}${row('Company', f.company)}${row('Domain', rec.domain || 'unknown, personal email')}${row('Product / solution', f.product)}${row('Notes', f.notes)}${row('Received', rec.created_at)}</table>
${section('The company', companyHtml)}
${section('Pain points', painsHtml)}
${section('Questions to ask', qHtml)}
<hr style="border:none;border-top:1px solid #e5e7eb;margin:20px 0">
<p style="margin:0 0 6px"><strong>Acknowledgement email</strong> <span style="color:#6b7280">(${esc(ackStatus)})</span></p>
<div style="border:1px solid #e5e7eb;border-radius:8px;padding:12px 16px">
<p style="margin:0 0 10px;color:#6b7280;font-size:13px">To: ${esc(f.email)}<br>Subject: ${esc(ack.subject)}</p>${ack.html}</div>
<p style="margin:16px 0 0;color:#6b7280;font-size:13px">Built in ${Math.round((rec.timings?.total || 0) / 1000)}s. Research ran through the DRiX modules. No paid contact lookups were used.</p></div>`;
  const text = `${subject}\n\n${f.name} <${f.email}>, ${f.company}\nProduct: ${f.product}\nNotes: ${f.notes}\n\nAcknowledgement (${ackStatus}):\nSubject: ${ack.subject}\n\n${ack.text}`;
  return { subject, html, text };
}

module.exports = { renderAck, renderBrief };
