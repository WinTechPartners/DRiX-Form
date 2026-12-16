'use strict';
// Shows module output exactly as the module returned it: every field, nothing cut, nothing
// reworded. Only presentation: keys become labels, severity items get a label, URLs link.
const { esc, plain } = require('./util');

const human = (k) => String(k).replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
const EMPTY = (v) => v == null || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length);
const isUrl = (s) => /^https?:\/\/[^\s]+$/.test(s);
const SEV = { CRITICAL: '#b91c1c', HIGH: '#c2410c', MEDIUM: '#a16207', LOW: '#4b5563' };

function show(v, depth = 0) {
  if (EMPTY(v)) return '';
  if (typeof v === 'boolean' || typeof v === 'number') return esc(String(v));
  if (typeof v === 'string') return isUrl(v) ? `<a href="${esc(v)}">${esc(v)}</a>` : esc(plain(v)).replace(/\n/g, '<br>');
  if (Array.isArray(v)) {
    const items = v.filter((x) => !EMPTY(x));
    if (!items.length) return '';
    return `<ul style="margin:2px 0 8px;padding-left:20px">${items.map((x) => `<li style="margin:0 0 6px">${show(x, depth + 1)}</li>`).join('')}</ul>`;
  }
  // a severity item: { type, label, detail }
  if (v.type && v.label && /^(CRITICAL|HIGH|MEDIUM|LOW)$/i.test(String(v.type))) {
    const t = String(v.type).toUpperCase();
    const rest = Object.fromEntries(Object.entries(v).filter(([k]) => !['type', 'label', 'detail'].includes(k)));
    return `<span style="font-weight:700;color:${SEV[t]}">[${t}]</span> <strong>${esc(plain(v.label))}</strong>${v.detail ? `: ${esc(plain(v.detail))}` : ''}${EMPTY(rest) ? '' : show(rest, depth + 1)}`;
  }
  const rows = Object.entries(v).filter(([, x]) => !EMPTY(x));
  return `<div style="margin:2px 0 6px${depth ? ';padding-left:10px;border-left:2px solid #e5e7eb' : ''}">${rows.map(([k, x]) => {
    const inner = show(x, depth + 1);
    const block = typeof x === 'object';
    return `<div style="margin:0 0 4px"><span style="color:#6b7280">${esc(human(k))}:</span> ${block ? '' : inner}${block ? inner : ''}</div>`;
  }).join('')}</div>`;
}

const sec = (title, body, note) => `<h3 style="margin:22px 0 6px;font-size:16px;border-bottom:1px solid #e5e7eb;padding-bottom:3px">${esc(title)}${note ? ` <span style="color:#6b7280;font-weight:400;font-size:13px">${esc(note)}</span>` : ''}</h3>${body}`;
const fail = (s) => `<p style="margin:0 0 8px;color:#b45309">${esc(s)}</p>`;

/** A research or pain card: status, then every finding with its sources. */
function card(c) {
  if (!c) return '';
  const head = `<p style="margin:0 0 6px;color:#6b7280">Status: ${esc(c.status || 'unknown')}${c.expected ? `, ${c.findings?.length || 0} of ${c.expected} expected` : ''}</p>`;
  const items = (c.findings || []).map((f) => `<li style="margin:0 0 10px"><strong>${esc(plain(f.claim))}</strong>${f.data ? show(f.data, 1) : ''}${(f.sources || []).length ? `<div style="color:#6b7280;font-size:13px">Sources: ${f.sources.map((s) => `<a href="${esc(s.url)}">${esc(s.url)}</a>`).join(', ')}</div>` : ''}</li>`).join('');
  const rest = Object.fromEntries(Object.entries(c).filter(([k]) => !['status', 'findings', 'expected', 'agent', 'level', 'entity'].includes(k)));
  return head + (items ? `<ol style="margin:0 0 8px;padding-left:22px">${items}</ol>` : '') + (EMPTY(rest) ? '' : show(rest));
}

module.exports = { show, card, sec, fail, human };
