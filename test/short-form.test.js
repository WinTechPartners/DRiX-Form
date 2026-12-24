'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeApp, loadForms } = require('../src/app');
const { makeStore } = require('../src/store');
const { validate } = require('../src/validate');
const { formPage } = require('../src/page');
const { renderAck } = require('../src/emails');

const forms = loadForms({});

test('a short form needs only a valid email and a job title', () => {
  const ok = validate({ email: 'Dana@Acme-MSP.com', title: 'CTO' }, [], ['email', 'title']);
  assert.equal(ok.ok, true);
  assert.equal(ok.value.title, 'CTO');
  assert.equal(ok.value.company, 'acme-msp.com');
  const bad = validate({ email: 'nope' }, [], ['email', 'title']);
  assert.deepEqual(Object.keys(bad.errors).sort(), ['email', 'title']);
  assert.equal(validate({ email: 'a@b.com', title: 'x', website_url: 'spam' }, [], ['email', 'title']).spam, true);
});

test('a form without a fields list still asks for everything', () => {
  assert.equal(validate({ email: 'dana@acme.com', title: 'CTO' }, [], null).ok, false);
});

test('the WinTech page shows only email and job title; Rain is unchanged', () => {
  const ids = (h) => [...h.matchAll(/<input id="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids(formPage('wintech', forms.wintech)), ['email', 'title']);
  assert.ok(ids(formPage('rain', forms.rain)).includes('company'));
});

test('the acknowledgement reads well with no name or topic', () => {
  const a = renderAck({ form: { name: '', email: 'd@acme.com', title: 'CTO', company: 'acme.com', product: '', notes: '' }, seller: forms.wintech.seller, inMeantime: { answered: false, items: [] } });
  assert.match(a.text, /^Hi there,/);
  assert.match(a.text, /Thank you for your request\. Someone/);
});

test('POST /api/submit/wintech accepts email and title alone', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'short-'));
  const ran = [];
  const pipeline = { newId: () => 'frm_' + 'a'.repeat(16), run: async (id) => { ran.push(id); } };
  const server = makeApp({ forms, store: makeStore(dir), pipeline, env: { FORM_ALLOWED_ORIGINS: '*.wintechpartners.com' }, log: () => {} });
  await new Promise((r) => server.listen(0, r));
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/submit/wintech`;
    const post = (body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://www.wintechpartners.com' }, body: JSON.stringify(body) });
    const r = await post({ email: 'dana@acme-msp.com', title: 'VP Sales' });
    assert.equal(r.status, 202);
    assert.equal(r.headers.get('access-control-allow-origin'), 'https://www.wintechpartners.com');
    assert.equal(ran.length, 1);
    const r2 = await post({ email: 'dana2@acme-msp.com' });
    assert.equal(r2.status, 400);
    assert.ok((await r2.json()).errors.title);
  } finally { server.close(); }
});

test('a work-email-only form refuses personal addresses', () => {
  const opts = { workEmail: true };
  for (const e of ['dana@gmail.com', 'dana@yahoo.co.uk', 'dana@hotmail.fr', 'dana@icloud.com', 'dana@proton.me']) {
    assert.equal(validate({ email: e, title: 'CTO' }, [], ['email', 'title'], opts).errors?.email, 'Please use your work email address.', e);
  }
  assert.equal(validate({ email: 'dana@acme-msp.com', title: 'CTO' }, [], ['email', 'title'], opts).ok, true);
  assert.equal(validate({ email: 'dana@gmail.com', title: 'CTO' }, [], ['email', 'title']).ok, true);
  assert.equal(forms.wintech.work_email, true);
  assert.ok(!forms.rain.work_email);
});
