'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { originMatcher, frameAncestors } = require('../src/app');

const list = ['*.wintechpartners.com', '*.getthedrix.com', 'https://partner.example.org'];

test('wildcard allows the apex and any subdomain over https', () => {
  const ok = originMatcher(list);
  assert.ok(ok('https://wintechpartners.com'));
  assert.ok(ok('https://www.wintechpartners.com'));
  assert.ok(ok('https://forms.getthedrix.com'));
  assert.ok(ok('https://a.b.getthedrix.com'));
});

test('lookalikes, other schemes and unlisted hosts are refused', () => {
  const ok = originMatcher(list);
  assert.ok(!ok('https://evilwintechpartners.com'));
  assert.ok(!ok('https://wintechpartners.com.evil.io'));
  assert.ok(!ok('http://www.wintechpartners.com'));
  assert.ok(!ok('https://example.org'));
  assert.ok(!ok('null'));
  assert.ok(!ok(undefined));
});

test('exact entries still match exactly', () => {
  const ok = originMatcher(list);
  assert.ok(ok('https://partner.example.org'));
  assert.ok(!ok('https://x.partner.example.org'));
});

test('frame-ancestors lists apex and wildcard', () => {
  assert.strictEqual(frameAncestors(['*.acme.com', 'https://b.io']), 'https://acme.com https://*.acme.com https://b.io');
});
