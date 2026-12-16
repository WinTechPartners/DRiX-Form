// @drix/fetch: URL -> clean text (Firecrawl with plain fallback) and an SSRF-safe public page read.
'use strict';
module.exports = { ...require('./fetchAndStrip'), ...require('./page') };
