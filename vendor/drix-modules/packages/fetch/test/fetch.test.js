const test = require('node:test'); const assert = require('node:assert/strict');
test('exports the fetch functions the modules inject', () => { const f = require('..'); assert.equal(typeof f.fetchAndStrip, 'function'); assert.equal(typeof f.firecrawlScrape, 'function'); });
