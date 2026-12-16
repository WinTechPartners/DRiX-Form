const test = require('node:test'); const assert = require('node:assert/strict');
const { publicUrl, privateAddress } = require('@drix/fetch');
const m = require('..');
test('the SSRF guard refuses private and local targets; the module needs a public URL', async () => {
  for (const bad of ['http://localhost', 'http://10.0.0.1', 'https://user:pw@example.com', 'https://example.com:8080', 'http://[::1]']) assert.throws(() => publicUrl(bad), `${bad} must be refused`);
  assert.equal(publicUrl('Example.com/about?x=1#y'), 'https://example.com/about');
  assert.equal(privateAddress('192.168.1.5'), true); assert.equal(privateAddress('8.8.8.8'), false);
  assert.equal(typeof m.resolveVendor, 'function');
});
