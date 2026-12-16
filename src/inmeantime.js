'use strict';
// The "In the meantime..." section: guidance on the question they asked, drawn ONLY from TDE
// through the sma module (it answers from retrieved atoms with sources, and says so when it
// cannot). When it cannot, we say that honestly instead of padding with generic advice.
const { plain } = require('./util');

function questionFor(form) {
  const ask = form.notes || `What should I know about ${form.product}?`;
  return form.product && form.notes ? `${form.product}: ${form.notes}` : ask;
}

/** -> { answered, text, sources:[{url,quote}], reason? }. Never throws. */
async function buildInMeantime(form, callModule, log = () => {}, products = []) {
  // A listed vendor is looked up by its own site, resolved here from our list, never from the browser.
  const known = products.find((x) => x.name.toLowerCase() === String(form.product || '').toLowerCase());
  const scope = known ? 'vendor' : 'solution';
  const entity = known ? `https://${known.domain}` : (form.product || form.notes.slice(0, 80));
  try {
    const r = await callModule('sma', { question: questionFor(form), scope, entity }, { timeoutMs: 45000 });
    if (r && r.answered && r.answer && Array.isArray(r.sources) && r.sources.length) {
      return {
        answered: true,
        text: plain(r.answer).trim(),
        sources: r.sources.filter((s) => /^https?:\/\//.test(s.url || '')).slice(0, 3).map((s) => ({ url: s.url, quote: plain(s.quote || '') })),
      };
    }
    return { answered: false, reason: r?.reason || 'no cited answer in TDE' };
  } catch (e) {
    log(`in-the-meantime: ${e.message}`);
    return { answered: false, reason: e.message };
  }
}

module.exports = { buildInMeantime, questionFor };
