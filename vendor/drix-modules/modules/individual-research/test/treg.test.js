const test = require('node:test'); const assert = require('node:assert/strict');
const treg = require('../src/treg');

// Shapes copied from Engage's test/person.js, which copied them from live treg answers.
const SEARCH_ONE = { elements: [{ id: 'A', name: 'Pat Example', position: 'EVP, Chief Information Officer', linkedinUrl: 'https://www.linkedin.com/in/pat-example-1' }], status: 200 };
const PROFILE = { output: { found: true, data: {
  about: 'Infrastructure leader.', certifications: [{ title: 'CISSP' }],
  currentPosition: [{ companyName: 'Example Bank', position: 'Chief Information Officer' }],
  education: [{ degree: 'BS', fieldOfStudy: 'IT', school: 'Example University', startDate: '2015', endDate: '2018' }],
  experience: [
    { companyName: 'Example Bank', position: 'Chief Information Officer', startDate: 'Mar 2022', endDate: 'Present', duration: '4 yrs', description: 'All IT.' },
    { companyName: 'Home Loan Bank', position: 'VP Cloud', startDate: 'Mar 2009', endDate: 'Mar 2022' },
  ],
  firstName: 'Pat', lastName: 'Example', headline: 'EVP, CIO', location: 'Dallas', url: 'https://www.linkedin.com/in/pat-example-1' } } };

function withEnv(env, fn) {
  const saved = { ...process.env }; Object.assign(process.env, env);
  return Promise.resolve(fn()).finally(() => { for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved); });
}
const stub = (answers) => { const asked = []; return { asked, fetchImpl: async (url, o) => { asked.push([String(url), o]); return { ok: true, status: 200, json: async () => answers[asked.length - 1] }; } }; };

test('not configured: nothing is called and nobody is found', () => withEnv({ KEYPROXY_URL: '', KEYPROXY_TOKEN: '', TREG_TOKEN: '', TREG_API_KEY: '' }, async () => {
  assert.equal(treg.configured(), false);
  assert.equal((await treg.search({ name: 'Pat Example', company: 'X' })).reason, 'not_configured');
  assert.equal(await treg.profile('https://www.linkedin.com/in/x'), null);
}));

test('name + company finds one profile, which maps to the shape the scan reads', () => withEnv({ TREG_API_KEY: 'k', TREG_PAID_LOOKUPS: 'on' }, async () => {
  const s = stub([SEARCH_ONE, PROFILE]);
  const p = await treg.lookup({ name: 'Pat Example, CISSP', company: 'Example Bank' }, { fetchImpl: s.fetchImpl });
  assert.equal(s.asked[0][1].headers['X-Treg-Token'], 'k');
  assert.match(s.asked[0][0], /keywordsCompany=Example\+Bank/);
  assert.equal(p.name, 'Pat Example');
  assert.equal(p.title, 'Chief Information Officer');
  assert.equal(p.organization.name, 'Example Bank');
  assert.equal(p.employment_history[0].current, true);
  assert.equal(p.employment_history[0].end_date, '');
  assert.equal(p.employment_history[1].organization_name, 'Home Loan Bank');
  assert.deepEqual(p.certifications, ['CISSP']);
}));

test('a LinkedIn URL skips the search; through KeyProxy the app token is used', () => withEnv({ KEYPROXY_URL: 'https://kp.example', KEYPROXY_TOKEN: 'pk_1', TREG_API_KEY: '', TREG_PAID_LOOKUPS: 'on' }, async () => {
  const s = stub([PROFILE]);
  const p = await treg.lookup({ linkedin_url: 'https://www.linkedin.com/in/pat-example-1' }, { fetchImpl: s.fetchImpl });
  assert.equal(s.asked.length, 1);
  assert.equal(s.asked[0][0], 'https://kp.example/treg/call/anyapi.linkedin.user.profile.full');
  assert.equal(s.asked[0][1].headers['X-Proxy-Token'], 'pk_1');
  assert.equal(p.headline, 'EVP, CIO');
}));

test('two matches is ambiguous and nothing is fetched', () => withEnv({ TREG_API_KEY: 'k', TREG_PAID_LOOKUPS: 'on' }, async () => {
  const two = { elements: [SEARCH_ONE.elements[0], { ...SEARCH_ONE.elements[0], linkedinUrl: 'https://www.linkedin.com/in/pat-example-2' }] };
  const s = stub([two]);
  assert.equal(await treg.lookup({ name: 'Pat Example', company: 'Example Bank' }, { fetchImpl: s.fetchImpl }), null);
  assert.equal(s.asked.length, 1);
}));

const stubH = (json, headers = {}) => { const asked = []; return { asked, fetchImpl: async (url, o) => { asked.push([String(url), o]); return { ok: true, status: 200, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => json }; } }; };

test('findEmail: routed call, cost cap sent, cost read from X-Treg-Cost-Micro', () => withEnv({ TREG_API_KEY: 'k', TREG_PAID_LOOKUPS: 'on' }, async () => {
  const s = stubH({ output: { email: 'pat@example.com' }, _treg: { domain_match: true } }, { 'x-treg-cost-micro': '950', 'x-treg-served-by': 'crawl4ai' });
  const r = await treg.findEmail({ linkedin_url: 'https://www.linkedin.com/in/pat-example-1', domain: 'example.com' }, { fetchImpl: s.fetchImpl });
  assert.match(s.asked[0][0], /\/call\/treg\.people\.email\.find$/);
  assert.equal(s.asked[0][1].headers['X-Treg-Route-Max-Cost'], '0.05');
  assert.deepEqual(JSON.parse(s.asked[0][1].body), { linkedin_url: 'https://www.linkedin.com/in/pat-example-1', domain: 'example.com' });
  assert.equal(r.email, 'pat@example.com'); assert.equal(r.cost_usd, 0.00095); assert.equal(r.provider, 'crawl4ai');
}));

test('findEmail: a miss is not found; no identity makes no call', () => withEnv({ TREG_API_KEY: 'k', TREG_PAID_LOOKUPS: 'on' }, async () => {
  const s = stubH({ output: { email: null } }, { 'x-treg-result-state': 'empty', 'x-treg-cost-micro': '0' });
  assert.equal((await treg.findEmail({ linkedin_url: 'https://www.linkedin.com/in/x' }, { fetchImpl: s.fetchImpl })).found, false);
  const t = stubH({});
  assert.equal((await treg.findEmail({ name: 'Pat' }, { fetchImpl: t.fetchImpl })).reason, 'no_identity');
  assert.equal(t.asked.length, 0);
}));

test('findEmail: off by default, makes no call even when treg is configured', () => withEnv({ TREG_API_KEY: 'k', TREG_PAID_LOOKUPS: '', TREG_EMAIL_LOOKUP: '' }, async () => {
  const s = stubH({});
  const r = await treg.findEmail({ linkedin_url: 'https://www.linkedin.com/in/x', domain: 'example.com' }, { fetchImpl: s.fetchImpl });
  assert.equal(r.reason, 'disabled'); assert.equal(r.found, false); assert.equal(s.asked.length, 0);
}));

test('searchByTitle: off by default, makes no call', () => withEnv({ TREG_API_KEY: 'k', TREG_PAID_LOOKUPS: '', TREG_EMAIL_LOOKUP: '' }, async () => {
  const s = stubH({});
  assert.equal((await treg.searchByTitle({ title: 'CIO', domain: 'example.com' }, { fetchImpl: s.fetchImpl })).reason, 'disabled');
  assert.equal(s.asked.length, 0);
}));

test('searchByTitle: domain + title, maps rows', () => withEnv({ TREG_API_KEY: 'k', TREG_PAID_LOOKUPS: 'on' }, async () => {
  const s = stubH({ output: { people: [{ name: 'Pat Example', job_title: 'CIO', linkedin_url: 'https://www.linkedin.com/in/p' }] } }, { 'x-treg-cost-micro': '950' });
  const r = await treg.searchByTitle({ title: 'CIO', domain: 'example.com' }, { fetchImpl: s.fetchImpl });
  assert.deepEqual(JSON.parse(s.asked[0][1].body).where, { company: { domain: 'example.com' }, person: { title: 'CIO' } });
  assert.equal(r.candidates[0].title, 'CIO');
}));

test('switch off: profile and name search make no call either', () => withEnv({ TREG_API_KEY: 'k', TREG_PAID_LOOKUPS: '', TREG_EMAIL_LOOKUP: '' }, async () => {
  const s = stub([SEARCH_ONE, PROFILE]);
  assert.equal(treg.configured(), false);
  assert.equal(await treg.lookup({ name: 'Pat Example', company: 'X' }, { fetchImpl: s.fetchImpl }), null);
  assert.equal(await treg.profile('https://www.linkedin.com/in/x', { fetchImpl: s.fetchImpl }), null);
  assert.equal(s.asked.length, 0);
}));
