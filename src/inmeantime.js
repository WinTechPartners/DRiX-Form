'use strict';
// The "In the meantime..." section: guidance on the question they asked, drawn ONLY from TDE
// through the sma module (it answers from retrieved atoms with sources, and says so when it
// cannot). When it cannot, we say that honestly instead of padding with generic advice.
//
// One answer per product they chose. Each product is looked up by its own vendor site (Guardz is
// https://guardz.com), taken from our list, never from the browser and never guessed from a name.
const { plain } = require('./util');

function questionFor(form, product) {
  const what = product || form.product;
  const ask = form.notes || `What should I know about ${what}?`;
  return what && form.notes ? `${what}: ${form.notes}` : ask;
}

/** -> { product, answered, text, sources:[{url,quote}], reason? }. Never throws. */
async function answerFor(form, product, callModule, log, wait = (ms) => new Promise((r) => setTimeout(r, ms))) {
  try {
    let r = await callModule('sma', { question: questionFor(form, product.name), scope: 'vendor', entity: product.url || `https://${product.domain}` }, { timeoutMs: 60000 });
    // A vendor TDE has only just been given may still be indexing: ask once more before saying it knows nothing.
    if (r && !r.answered && /nothing in the knowledge base/i.test(r.reason || '')) {
      await wait(Number(process.env.SMA_RETRY_MS || 20000));
      r = await callModule('sma', { question: questionFor(form, product.name), scope: 'vendor', entity: product.url || `https://${product.domain}` }, { timeoutMs: 60000 });
    }
    if (r && r.answered && r.answer && Array.isArray(r.sources) && r.sources.length) {
      return {
        product: product.name, answered: true, text: plain(r.answer).trim(),
        sources: r.sources.filter((s, i, a) => /^https?:\/\//.test(s.url || '') && a.findIndex((y) => y.url === s.url) === i).slice(0, 3).map((s) => ({ url: s.url, quote: plain(s.quote || '') })),
      };
    }
    // Nothing in TDE speaks to their exact question, but TDE may hold the vendor's general material. Say what is
    // known, cited, and say plainly what the person following up will confirm. Never fill the gap with guesses.
    if (r && !r.answered && /does not answer/i.test(r.reason || '')) {
      const g = await callModule('sma', { question: `What does ${product.name} do and who is it for?`, scope: 'vendor', entity: product.url || `https://${product.domain}` }, { timeoutMs: 60000 });
      if (g && g.answered && g.answer && Array.isArray(g.sources) && g.sources.length) {
        return {
          product: product.name, answered: true, partial: true,
          text: `${plain(g.answer).trim()}\n\nWhat we could not yet confirm from ${product.name}'s published material is the answer to your specific question, so the person following up will confirm that with you.`,
          sources: g.sources.filter((x, i, a) => /^https?:\/\//.test(x.url || '') && a.findIndex((y) => y.url === x.url) === i).slice(0, 3).map((x) => ({ url: x.url, quote: plain(x.quote || '') })),
        };
      }
    }
    return { product: product.name, answered: false, reason: r?.reason || 'no cited answer in TDE' };
  } catch (e) {
    log(`in-the-meantime ${product.name}: ${e.message}`);
    return { product: product.name, answered: false, reason: e.message };
  }
}

/** -> { answered, items:[...] } over the products they chose. `ready(product)` resolves once that vendor is in TDE. */
async function buildInMeantime(form, callModule, log = () => {}, products = [], ready = async () => {}) {
  const chosen = products.filter((x) => (form.products || []).includes(x.name));
  const list = chosen.length ? chosen : [{ name: form.product || 'this', url: null, domain: null }].filter((x) => x.url);
  const items = await Promise.all(list.map(async (x) => { await ready(x); return answerFor(form, x, callModule, log); }));
  return { answered: items.some((i) => i.answered), items };
}

module.exports = { buildInMeantime, questionFor };
