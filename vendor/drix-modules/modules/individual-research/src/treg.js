'use strict';
// People lookups through treg (treg.to), the one source for who a person is.
// Two relayed provider calls on one prepaid balance (about half a cent for both):
//   GET  /call/harvestapi.linkedin.profile.search   name + company -> profile URL
//   POST /call/anyapi.linkedin.user.profile.full    profile URL    -> experience, education
//   POST /call/treg.people.email.find   LinkedIn URL or name + domain -> work email (email only, no phone)
//   POST /call/crawl4ai.people.search   company domain + title -> who holds it
// Goes through KeyProxy when KEYPROXY_URL and KEYPROXY_TOKEN are set, direct with TREG_TOKEN otherwise.
// A transport failure THROWS. "Looked and found nobody" is a normal answer: { found: false, reason }.

const keys = require('@drix/keys');
const TIMEOUT = Number(process.env.TREG_TIMEOUT_MS || 30000);

// false when the paid switch is off, so search, profile and lookup make no call (callers treat that as 'not configured').
const configured = () => emailLookupEnabled() && keys.configured('treg');


// Like call() but also returns what the call cost, from treg's X-Treg-Cost-Micro header (millionths of a dollar).
async function callMetered(method, endpoint, { query = null, body = null, headers = {}, fetchImpl = fetch } = {}) {
  const qs = query ? `?${new URLSearchParams(query).toString()}` : '';
  const ep = keys.endpoint('treg', `/call/${endpoint}${qs}`);
  const res = await fetchImpl(ep.url, {
    method,
    headers: { ...ep.headers, ...headers, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) throw new Error(`treg ${endpoint} answered ${res.status}`);
  const micro = Number(res.headers?.get?.('x-treg-cost-micro'));
  return { json: await res.json(), cost_usd: Number.isFinite(micro) ? micro / 1e6 : null, state: res.headers?.get?.('x-treg-result-state') || null, served_by: res.headers?.get?.('x-treg-served-by') || null };
}

async function call(method, endpoint, opts = {}) { return (await callMetered(method, endpoint, opts)).json; }

// Cap on what one email lookup may cost. The routed tool tries providers cheapest first and a miss is free:
// listed range is $0.00095 to $0.2178 per hit, so 0.05 keeps the expensive tail out. Override with TREG_EMAIL_MAX_COST.
const EMAIL_MAX_COST = () => process.env.TREG_EMAIL_MAX_COST || '0.05';

// Every treg call is paid, so all of them are OFF unless a WinTech admin sets TREG_PAID_LOOKUPS=on on the service
// (TREG_EMAIL_LOOKUP=on is accepted as the same switch). Env only, on purpose: nothing in a request body, header or
// customer setting can turn it on, so customers never decide to spend our money. Free sources are unaffected.
const emailLookupEnabled = () => ['TREG_PAID_LOOKUPS', 'TREG_EMAIL_LOOKUP'].some((k) => String(process.env[k] || '').trim().toLowerCase() === 'on');

/**
 * Work email only, never a phone. Routed treg.people.email.find: send what we know (LinkedIn URL, or name + company
 * domain), treg picks the cheapest provider that has a hit, a miss costs nothing.
 * Returns { email, found, cost_usd, provider, domain_match, reason }. A transport failure throws.
 */
async function findEmail({ linkedin_url, name, domain }, opts = {}) {
  if (!emailLookupEnabled()) return { found: false, email: null, reason: 'disabled', cost_usd: 0 };
  if (!configured()) return { found: false, email: null, reason: 'not_configured', cost_usd: 0 };
  const body = {};
  if (linkedin_url) body.linkedin_url = linkedin_url;
  const who = splitName(name);
  if (domain && who) { body.domain = domain; body.first_name = who.first; body.last_name = who.last; }
  else if (domain && !linkedin_url) return { found: false, email: null, reason: 'no_identity', cost_usd: 0 };
  if (!body.linkedin_url && !body.domain) return { found: false, email: null, reason: 'no_identity', cost_usd: 0 };
  if (domain && body.linkedin_url && !body.domain) body.domain = domain; // lets treg flag a former employer's address
  const r = await callMetered('POST', 'treg.people.email.find', {
    body,
    headers: { 'X-Treg-Route-Max-Cost': EMAIL_MAX_COST(), ...(body.domain ? { 'X-Treg-Route-Domain-Match': 'strict' } : {}) },
    ...opts,
  });
  const email = r.json?.output?.email || null;
  const dm = r.json?._treg?.domain_match;
  const offDomain = dm === false || dm === 'mismatch' || dm === 'off_domain';
  if (!email || offDomain || r.state === 'empty') {
    return { found: false, email: null, reason: email && offDomain ? 'off_domain' : 'no_match', cost_usd: r.cost_usd, provider: r.served_by };
  }
  return { found: true, email, cost_usd: r.cost_usd, provider: r.served_by, domain_match: dm ?? null, reason: null };
}

/** People at a company domain whose title matches. Priced per person returned (about $0.001 each), empty is free. */
async function searchByTitle({ title, domain, limit = 3 }, opts = {}) {
  if (!emailLookupEnabled()) return { found: false, reason: 'disabled', candidates: [], cost_usd: 0 };
  if (!configured()) return { found: false, reason: 'not_configured', candidates: [], cost_usd: 0 };
  if (!title || !domain) return { found: false, reason: 'no_title_or_domain', candidates: [], cost_usd: 0 };
  const r = await callMetered('POST', 'crawl4ai.people.search', {
    body: { where: { company: { domain }, person: { title } }, limit },
    headers: { 'X-Treg-Route-Max-Cost': '0.02' },
    ...opts,
  });
  const rows = r.json?.output?.people || r.json?.people || r.json?.output || r.json?.results || [];
  const candidates = (Array.isArray(rows) ? rows : []).map((p) => ({
    name: p.name || p.full_name || null,
    title: p.job_title || p.title || null,
    linkedin_url: p.linkedin_url || p.linkedin || p.linkedinUrl || null,
    email: p.email || p.work_email || null,
  })).filter((c) => c.name);
  return { found: candidates.length > 0, reason: candidates.length ? null : 'no_match', candidates, cost_usd: r.cost_usd };
}

// "Shane Harkins, CISSP" -> { first: 'Shane', last: 'Harkins' }. Anything after a comma is a credential.
function splitName(name) {
  const parts = String(name || '').split(',')[0].trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return null;
  return { first: parts[0], last: parts[parts.length - 1] };
}

/** Profiles matching a name at a company NAME (a domain finds nobody). */
async function search({ name, company }, opts) {
  if (!configured()) return { found: false, reason: 'not_configured', candidates: [] };
  const who = splitName(name);
  if (!who || !company) return { found: false, reason: 'no_name_or_company', candidates: [] };
  const out = await call('GET', 'harvestapi.linkedin.profile.search', {
    query: { firstName: who.first, lastName: who.last, keywordsCompany: company, page: '1' }, ...opts,
  });
  const last = who.last.toLowerCase();
  const candidates = (out?.elements || [])
    .filter((e) => e.linkedinUrl && String(e.name || '').toLowerCase().includes(last))
    .map((e) => ({ name: e.name || null, position: e.position || null, linkedin_url: e.linkedinUrl }));
  return { found: candidates.length === 1, reason: candidates.length === 1 ? null : candidates.length ? 'ambiguous' : 'no_match', candidates };
}

/** The full profile behind a LinkedIn URL, in the shape the scan reads. null when treg has nothing. */
async function profile(url, opts) {
  if (!configured() || !url) return null;
  const out = await call('POST', 'anyapi.linkedin.user.profile.full', { body: { url }, ...opts });
  const d = out?.output?.data;
  if (!out?.output?.found || !d) return null;
  return toPerson(d, url);
}

function toPerson(d, url) {
  const exp = d.experience || [];
  const current = (d.currentPosition || [])[0] || exp.find((e) => e.endDate === 'Present') || exp[0] || {};
  const name = [d.firstName, d.lastName].filter(Boolean).join(' ') || null;
  return {
    name,
    title: current.position || d.headline || null,
    headline: d.headline || null,
    about: d.about || null,
    location: d.location || null,
    linkedin_url: d.url || url || null,
    organization: current.companyName ? { name: current.companyName } : null,
    employment_history: exp.map((e) => ({
      title: e.position || '',
      organization_name: e.companyName || '',
      start_date: e.startDate || '',
      end_date: e.endDate === 'Present' ? '' : (e.endDate || ''),
      current: e.endDate === 'Present',
      description: e.description || '',
      duration: e.duration || '',
    })),
    education: (d.education || []).map((e) => ({
      school_name: e.school || '', degree: e.degree || '', field_of_study: e.fieldOfStudy || '',
      start_date: e.startDate || '', end_date: e.endDate || '',
    })),
    certifications: (d.certifications || []).map((c) => c.title).filter(Boolean),
    skills: [],
  };
}

/** Find by name + company name, then fetch the one match. Used when no LinkedIn URL was given. */
async function lookup({ name, company, linkedin_url }, opts) {
  if (linkedin_url) return profile(linkedin_url, opts);
  const s = await search({ name, company }, opts);
  return s.found ? profile(s.candidates[0].linkedin_url, opts) : null;
}

module.exports = { configured, emailLookupEnabled, search, profile, lookup, findEmail, searchByTitle, splitName, toPerson };
