'use strict';

// Presentation adapter only. Research and firmographic extraction belong to
// TDE. No network calls, scraping, or model prompts live in this module.
const clean = (v, max = 600) => {
  const s = typeof v === 'string' ? v.trim() : '';
  return !s || /^(unknown|n\/a|none|null|not (?:stated|specified|available))$/i.test(s) ? null : s.slice(0, max);
};
const texts = v => (Array.isArray(v) ? v : []).map(x => clean(x)).filter(Boolean).slice(0, 12);
function safeUrl(v) {
  try { const u = new URL(v); return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.href : null; }
  catch { return null; }
}

function normalizeProfile(value = {}) {
  const count = Number(value.employee_estimate);
  const p = {
    schema_version: value.schema_version || null,
    company_name: clean(value.company_name || value.name),
    website: safeUrl(value.website),
    description: clean(value.description || value.summary, 6000),
    summary: clean(value.description || value.summary, 6000) || '',
    one_liner: clean(value.one_liner) || '',
    industry: clean(value.industry), subindustry: clean(value.subindustry || value.sub_industry),
    city: clean(value.city), state: clean(value.state), country: clean(value.country),
    employee_estimate: Number.isSafeInteger(count) && count > 0 ? count : null,
    employee_range: clean(value.employee_range), founded: clean(value.founded),
    products_services: texts(value.products_services), target_customers: clean(value.target_customers, 1600),
    markets_served: texts(value.markets_served), partnerships: texts(value.partnerships),
    leadership: (Array.isArray(value.leadership) ? value.leadership : [])
      .filter(p => clean(p?.name) && clean(p?.title)).slice(0, 12)
      .map(p => ({ name: clean(p.name), title: clean(p.title) })),
    source: clean(value.source) || 'tde',
    sources: (Array.isArray(value.sources) ? value.sources : [])
      .filter(s => safeUrl(s?.url)).slice(0, 15)
      .map(s => ({ url: safeUrl(s.url), title: clean(s.title) || new URL(s.url).hostname })),
    researched_at: value.researched_at && Number.isFinite(Date.parse(value.researched_at)) ? value.researched_at : null,
    gaps: texts(value.gaps),
  };
  p.status = p.description ? (p.gaps.length ? 'partial' : 'complete') : 'unavailable';
  return p;
}

function profileContext(p) {
  return [p.description || p.summary || p.one_liner, JSON.stringify({
    headquarters: [p.city, p.state, p.country].filter(Boolean).join(', ') || null,
    industry: p.industry, subindustry: p.subindustry,
    employees: p.employee_estimate || p.employee_range || null,
    products_services: p.products_services, target_customers: p.target_customers,
    markets_served: p.markets_served, partnerships: p.partnerships, leadership: p.leadership,
    sources: p.sources, missing_information: p.gaps,
  })].filter(Boolean).join('\n\nCOMPANY FACTS FROM TDE (null means not established):\n');
}

module.exports = { normalizeProfile, profileContext, safeUrl };
