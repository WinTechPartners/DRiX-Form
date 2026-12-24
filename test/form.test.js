'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeApp, loadForms } = require('../src/app');
const { makeStore } = require('../src/store');
const { makePipeline } = require('../src/pipeline');
const { makeClient } = require('../src/modules');
const { companyDomain } = require('../src/util');
const { validate } = require('../src/validate');

const good = { name: 'Dana Lee', email: 'dana@acme-msp.com', company: 'Acme MSP', products: ['Proofpoint'], notes: 'Do you do DMARC enforcement for small clients?' };

function harness({ modules = {}, sendImpl, env = {}, engageImpl } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'form-'));
  const calls = [], sent = [];
  const callModule = async (name, input) => {
    calls.push({ name, input });
    if (!(name in modules)) throw new Error(`no stub for ${name}`);
    const r = modules[name];
    if (r instanceof Error) throw r;
    return typeof r === 'function' ? r(input) : r;
  };
  const send = sendImpl || (async (m) => { sent.push(m); return { ok: true }; });
  const forms = loadForms({ FORM_NOTIFY_RAIN: 'rain-team@example.com' });
  const store = makeStore(dir);
  const warmed = [];
  const profiled = [];
  const tde = { warmAndWait: async (host) => { warmed.push(host); return { built: false, atoms: 30 }; }, companyProfile: async (host) => { profiled.push(host); return ({ profile: { industry: 'banking', subindustry: 'community banks', employee_estimate: 80, description: 'A bank.', leadership: [] }, atoms: [{ id: 'a1', text: 'x' }], warm: null }); } };
  const handoffs = [];
  const engage = engageImpl || {
    handoff: async (d) => { handoffs.push(d); return { account_id: `terr_1:${d.domain}`, job_id: `job_${handoffs.length}`, url: `https://engage.test/lead/terr_1%3A${d.domain}` }; },
    status: async () => ({ state: 'done' }),
    result: async () => LEAD,
  };
  const pipeline = makePipeline({ store, callModule, send, forms, tde, env, engage, sleep: async () => {}, log: () => {} });
  const server = makeApp({ forms, store, pipeline, env: { FORM_ALLOWED_ORIGINS: 'https://rainnetworks.com', ...env }, log: () => {} });
  return { server, store, calls, sent, warmed, profiled, handoffs };
}
async function post(server, body, headers = {}) {
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  const res = await fetch(`http://127.0.0.1:${port}/api/submit/rain`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const out = { status: res.status, body: await res.json() };
  await server.drain();
  server.close();
  return out;
}

// What Engage's /api/engage/handoff/result returns (the same lead payload its page reads), reduced to what the email uses.
const LEAD = {
  account: { company_name: 'Acme Bank', domain: 'acme.com', employee_count: 120 },
  profile: { description: 'Acme is a community bank serving local businesses. It runs commercial lending and trust services.', industry: 'Banking', city: 'Boise', state: 'ID' },
  pain: [{ tier: 'company', title: 'Term deposit funding pressure', detail: 'Promoting long CDs suggests a need for stable funding. It may be pricing against peers.', owner: 'CFO/Finance', urgency: 'high' }, { tier: 'industry', title: 'Exam pressure', detail: 'Examiners ask for evidence.' }],
  strategies: [{ id: 's1', title: 'Close the DMARC gap', target_persona: 'CISO', pain_anchor: 'Spoofable domain', confidence: 60, explanation: 'Their domain can be spoofed. A scan would show it.', first_step: 'Offer a no-cost scan of one tenant.' }],
  chosen_strategy_id: 's1',
};
const OK_MODULES = {
  sma: { answered: true, answer: 'DMARC enforcement means p=reject.\n\nStart with monitoring.', sources: [{ url: 'https://vendor.example/dmarc', quote: 'q', atom_id: 'a1' }] },
};

test('validation: missing fields, bad email, honeypot', () => {
  assert.equal(validate({}).ok, false);
  assert.ok(validate({ ...good, email: 'nope' }).errors.email);
  assert.ok(validate({ ...good, products: [], notes: '' }, [{ name: 'Guardz' }]).errors.product, 'a product must be chosen');
  assert.ok(validate({ ...good, products: ['Nope'] }, [{ name: 'Guardz' }]).errors.product, 'only listed vendors');
  assert.deepEqual(validate({ ...good, products: ['guardz', 'ESET'] }, [{ name: 'Guardz' }, { name: 'ESET' }]).value.products, ['Guardz', 'ESET']);
  assert.equal(validate({ ...good, website_url: 'http://spam' }).spam, true);
  assert.equal(validate({ ...good, name: 'A\r\nBcc: x@y.com' }).value.name, 'A Bcc: x@y.com');
});

test('domain comes from the work email only, never from the company name', () => {
  assert.equal(companyDomain('a@acme-msp.com'), 'acme-msp.com');
  assert.equal(companyDomain('a@gmail.com'), null);
});

test('happy path: the lead goes to Engage, the ack is built from sma, the rep gets a short email', async () => {
  const h = harness({ modules: OK_MODULES });
  const r = await post(h.server, { ...good, page: 'https://rainnetworks.com/vendors/proofpoint' });
  assert.equal(r.status, 202);
  assert.ok(h.calls.some((c) => c.name === 'sma'));
  assert.ok(!h.calls.some((c) => c.name !== 'sma'), 'no research of our own: Engage builds the campaign');
  assert.equal(h.handoffs.length, 1);
  const d = h.handoffs[0];
  assert.equal(d.source, 'customer');
  assert.equal(d.domain, 'acme-msp.com');
  assert.equal(d.solution_url, 'https://proofpoint.com', 'the vendor site, so the solution layer is not empty');
  assert.equal(d.rep_email, 'rain-team@example.com');
  assert.match(d.lead_source.detail, /rainnetworks\.com\/vendors\/proofpoint/, 'where they were on the site');
  assert.match(d.lead_source.detail, /DMARC enforcement/);
  assert.equal(d.deliverables, undefined, 'the whole kit, not a trimmed one');
  assert.equal(h.sent.length, 2);
  const ack = h.sent.find((m) => [].concat(m.to)[0] === good.email);
  const brief = h.sent.find((m) => [].concat(m.to)[0] === 'rain-team@example.com');
  assert.match(ack.html, /In the meantime/);
  assert.match(ack.html, /p=reject/);
  assert.match(brief.html, /Acme is a community bank/, 'who the company is');
  assert.match(brief.html, /rainnetworks\.com\/vendors\/proofpoint/, 'where they were');
  assert.match(brief.html, /Term deposit funding pressure/, 'why it matters');
  assert.match(brief.html, /Close the DMARC gap/, 'the strategy');
  assert.match(brief.html, /engage\.test\/lead/, 'link to the campaign in Engage');
  assert.ok(!/Three questions|OPENING|drip/i.test(brief.html), 'the email carries no questions or outreach copy');
  assert.ok(!/[–—]/.test(ack.html + brief.html), 'no em or en dashes');
  assert.equal(h.store.get(r.body.id).state, 'done');
  assert.deepEqual(h.warmed, ['proofpoint.com']);
  await new Promise((rs) => h.server.listen(0, rs));
  const res = await fetch(`http://127.0.0.1:${h.server.address().port}/r/${r.body.id}`, { redirect: 'manual' });
  h.server.close();
  assert.equal(res.status, 302);
  assert.match(res.headers.get('location'), /engage\.test\/lead/);
});

test('Engage says no: both emails still go out and the error is on the team email', async () => {
  const h = harness({ modules: OK_MODULES, engageImpl: { handoff: async () => { throw new Error('Engage 401: Invalid X-Engage-Key.'); }, status: async () => ({}), result: async () => null } });
  await post(h.server, good);
  assert.equal(h.sent.length, 2);
  const brief = h.sent.find((m) => [].concat(m.to)[0] === 'rain-team@example.com');
  assert.match(brief.html, /Invalid X-Engage-Key/);
});

test('paid lookups never run', async () => {
  const h = harness({ modules: OK_MODULES });
  await post(h.server, good);
  assert.ok(!h.calls.some((c) => /individual|treg/.test(c.name)));
  await assert.rejects(makeClient({ env: { MODULE_URL_TEMPLATE: 'http://x/{name}' } })('individual-research', {}), /paid lookup/);
});

test('sma cannot answer: honest fallback, no invented guidance, brief still goes out', async () => {
  const h = harness({ modules: { ...OK_MODULES, sma: { answered: false, reason: 'no atoms' } } });
  await post(h.server, good);
  const ack = h.sent.find((m) => [].concat(m.to)[0] === good.email);
  assert.match(ack.html, /real answer than a generic one/);
  assert.ok(!/Where this comes from/.test(ack.html));
});

test('every step failing still sends both emails, with the errors visible to the team', async () => {
  const h = harness({ modules: {}, engageImpl: { handoff: async () => { throw new Error('did not complete'); } } });
  const r = await post(h.server, good);
  assert.equal(h.sent.length, 2);
  const brief = h.sent.find((m) => [].concat(m.to)[0] === 'rain-team@example.com');
  assert.match(brief.html, /did not complete/);
  assert.equal(h.store.get(r.body.id).state, 'done');
});

test('personal email: no company research, no guessed domain', async () => {
  const h = harness({ modules: OK_MODULES });
  await post(h.server, { ...good, email: 'dana@gmail.com' });
  assert.equal(h.handoffs.length, 0);
  const brief = h.sent.find((m) => [].concat(m.to)[0] === 'rain-team@example.com');
  assert.match(brief.html, /never guessed/);
});

test('HTML in the form is escaped in both emails', async () => {
  const h = harness({ modules: OK_MODULES });
  await post(h.server, { ...good, name: '<script>alert(1)</script>', notes: '<img src=x onerror=alert(1)>' });
  for (const m of h.sent) assert.ok(!/<script>|<img src=x/.test(m.html));
});

test('CUSTOMER_EMAIL=off builds the ack but only the team email is sent', async () => {
  const h = harness({ modules: OK_MODULES, env: { CUSTOMER_EMAIL: 'off' } });
  await post(h.server, good);
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].html, /not sent/);
});

test('customer email failing does not block the team brief', async () => {
  const sent = [];
  const h = harness({ modules: OK_MODULES, sendImpl: async (m) => { sent.push(m); return [].concat(m.to)[0] === good.email ? { ok: false, error: 'boom' } : { ok: true }; } });
  await post(h.server, good);
  assert.equal(sent.length, 2);
  assert.match(sent[1].html || sent[0].html, /not sent \(boom\)/);
});

test('abuse limits: same inbox twice a day max, honeypot silent, bad input 400', async () => {
  const h = harness({ modules: OK_MODULES });
  await post(h.server, good); await post(h.server, good);
  const before = h.sent.length;
  await post(h.server, good);
  assert.equal(h.sent.length, before, 'third from the same inbox sends nothing');
  const h2 = harness({ modules: OK_MODULES });
  assert.equal((await post(h2.server, { ...good, website_url: 'x' })).status, 202);
  assert.equal(h2.sent.length, 0);
  const h3 = harness();
  assert.equal((await post(h3.server, { name: '' })).status, 400);
});

test('chat route is reserved for v2', async () => {
  const h = harness();
  await new Promise((r) => h.server.listen(0, r));
  const res = await fetch(`http://127.0.0.1:${h.server.address().port}/api/chat/frm_abc`, { method: 'POST' });
  assert.equal(res.status, 501);
  h.server.close();
});

test('each chosen vendor is looked up by its own site; several can be chosen; free text is not accepted', async () => {
  const h = harness({ modules: OK_MODULES });
  await post(h.server, { ...good, email: 'v1@acme-msp.com', products: ['Guardz', 'ESET'] });
  const smas = h.calls.filter((c) => c.name === 'sma');
  assert.deepEqual(smas.map((c) => c.input.entity).sort(), ['https://eset.com', 'https://guardz.com']);
  assert.ok(smas.every((c) => c.input.scope === 'vendor'));
  assert.deepEqual(h.warmed.sort(), ['eset.com', 'guardz.com']);
  assert.deepEqual(h.handoffs.map((c) => c.solution_url).sort(), ['https://eset.com', 'https://guardz.com'], 'one campaign per product, each against its own site');
  const h2 = harness({ modules: OK_MODULES });
  const bad = await post(h2.server, { ...good, email: 'v2@acme-msp.com', products: [], product: 'Some Tool' });
  assert.equal(bad.status, 400);
  assert.ok(bad.body.errors.product);
});

test('TDE has the vendor but not the answer: a cited partial answer that says what is unconfirmed', async () => {
  let n = 0;
  const h = harness({ modules: { ...OK_MODULES, sma: (i) => { n++; return /What does/.test(i.question) ? { answered: true, answer: 'Guardz is a security platform for MSPs.', sources: [{ url: 'https://guardz.com', quote: 'q', atom_id: 'a1' }] } : { answered: false, sources: [], reason: 'the cited material does not answer that' }; } } });
  await post(h.server, { ...good, products: ['Guardz'], email: 'p1@acme-msp.com' });
  const ack = h.sent.find((m) => [].concat(m.to)[0] === 'p1@acme-msp.com');
  assert.match(ack.html, /security platform for MSPs/);
  assert.match(ack.html, /could not yet confirm/);
  assert.match(ack.html, /guardz\.com/);
  assert.equal(n, 2);
});

test('a partner asks for an end customer: the customer is researched, the partner is described, nobody sees "TDE"', async () => {
  const h = harness({ modules: OK_MODULES });
  const r = await post(h.server, { ...good, email: 'sam@msp-partner.com', company: 'MSP Partner', end_customer_name: 'NDBT', end_customer_site: 'https://www.NDBT.com/about' });
  assert.equal(r.status, 202);
  const co = h.handoffs[0];
  assert.equal(co.domain, 'ndbt.com');
  assert.equal(co.company_name, 'NDBT');
  assert.deepEqual(co.contacts, [], 'the submitter is the partner, not a contact at the customer');
  assert.deepEqual(h.profiled.sort(), ['msp-partner.com']);
  const brief = h.sent.find((m) => [].concat(m.to)[0] === 'rain-team@example.com');
  assert.match(brief.html, /The partner/);
  assert.match(brief.html, /for their customer/);
  assert.match(brief.subject, /for NDBT/);
  for (const m of h.sent) assert.ok(!/\bTDE\b/.test(m.html + m.text), 'no TDE in emails');
});

test('end customer named without a website: not researched, never guessed; a bad site is a form error', async () => {
  const h = harness({ modules: OK_MODULES });
  await post(h.server, { ...good, email: 'sam@msp-partner.com', end_customer_name: 'NDBT' });
  assert.equal(h.handoffs.length, 0);
  const brief = h.sent.find((m) => [].concat(m.to)[0] === 'rain-team@example.com');
  assert.match(brief.html, /No website was given for NDBT/);
  const h2 = harness({ modules: OK_MODULES });
  const bad = await post(h2.server, { ...good, end_customer_site: 'not a site' });
  assert.equal(bad.status, 400);
  assert.ok(bad.body.errors.end_customer_site);
});
