// firmographics.js, the handful of facts every rep expects to already know.
//
// WHY THIS EXISTS
//
// The Bank OZK page showed "Not established in the available sources" for
// Headquarters, Company size and Who they serve. Bank OZK is a publicly traded
// regional bank. Its headquarters and its headcount are in an annual report, a
// press release and on a dozen reference pages. Nothing about those facts is
// hard to find.
//
// TDE was not wrong. Its company profile prompt says headquarters must be
// explicitly stated and never inferred from markets served, and it returns null
// for anything the atoms do not establish. That rule is correct and it stays.
// The problem is the corpus it rules over: a TDE collection is built from the
// company's own site, and a bank's marketing pages talk about checking accounts,
// not about where the company is incorporated or how many people work there.
//
// So the fix is not to loosen the rule. It is to give the rule a source that
// actually states the fact. This module searches for the specific fact, and
// records it only when a result says it in words. Same discipline, better
// corpus.
//
// WHAT IT WILL NOT DO
//
// It will not infer headquarters from markets served, guess a headcount from
// revenue, or describe who a company serves from what it sells. A rep who
// repeats a fabricated headcount on a call has been actively harmed by this
// product. An empty field is recoverable. A confident wrong one is not.
//
// Every fact it returns carries the URL that stated it, so the page can show
// where it came from and a rep can check before they say it out loud.

'use strict';

const BRAVE_KEY = process.env.BRAVE_API_KEY || '';
const TIMEOUT = Number(process.env.FIRMOGRAPHICS_TIMEOUT_MS || 15000);

function isConfigured() { return Boolean(BRAVE_KEY); }

/**
 * The FDIC's own register, for a US bank.
 *
 * WHY THIS IS TRIED BEFORE SEARCHING
 *
 * For a bank, this is the regulator's record rather than a sentence someone
 * wrote on a page. It gives the headquarters, the asset size and the branch
 * count, and it is free, fast and unambiguous.
 *
 * It matters more than it looks because of a gap found earlier: Bank OZK has no
 * holding company, so it registers its securities with the FDIC and its only
 * SEC filings are 13F reports it makes as an investment manager. An EDGAR-only
 * lookup reports nothing for a $41 billion bank. The FDIC knows exactly who
 * they are.
 *
 * Returns null for anything that is not an FDIC-insured institution, which is
 * almost everything. Not a failure, just the wrong register.
 */
async function fdicInstitution(name) {
  if (!name) return null;
  try {
    const params = new URLSearchParams({
      filters: `NAME:"${String(name).replace(/"/g, '')}"`,
      fields: 'NAME,CERT,CITY,STALP,ASSET,OFFICES,ACTIVE,WEBADDR',
      limit: '3',
    });
    const res = await fetch(`https://api.fdic.gov/banks/institutions?${params}`, {
      headers: { Accept: 'application/json', 'User-Agent': 'DRiX-Engage (admin@wintechpartners.com)' },
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!res.ok) return null;
    const body = await res.json();
    const hit = (body?.data || []).map(r => r.data).find(r => r && r.NAME);
    if (!hit) return null;
    return {
      name: hit.NAME,
      cert: hit.CERT ?? null,
      city: hit.CITY || null,
      state: hit.STALP || null,
      // Thousands of dollars in the FDIC's schema.
      assets_usd: Number.isFinite(Number(hit.ASSET)) ? Number(hit.ASSET) * 1000 : null,
      offices: Number.isFinite(Number(hit.OFFICES)) ? Number(hit.OFFICES) : null,
      active: hit.ACTIVE === 1 || hit.ACTIVE === '1',
    };
  } catch (e) {
    console.warn(`[firmographics] FDIC lookup failed for ${name}: ${e.message}`);
    return null;
  }
}

async function search(query, count = 5) {
  if (!BRAVE_KEY) return [];
  try {
    const params = new URLSearchParams({ q: query, count: String(count) });
    const res = await fetch(`https://api.search.brave.com/res/v1/web/search?${params}`, {
      headers: { Accept: 'application/json', 'X-Subscription-Token': BRAVE_KEY },
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!res.ok) return [];
    const body = await res.json();
    return (body?.web?.results || []).map(r => ({
      title: r.title || '',
      url: r.url || '',
      text: String(r.description || '').replace(/<[^>]+>/g, ''),
    })).filter(r => r.url);
  } catch (e) {
    console.warn(`[firmographics] search failed: ${e.message}`);
    return [];
  }
}

const EXTRACT = `You are reading search results to establish a small number of firmographic facts about one company.

You return a fact ONLY when a supplied result states it in words. This is the entire job.

- Headquarters: the city and state or country where the company is headquartered. A result listing offices, markets served, or branch locations does NOT establish a headquarters. If no result says where the company is headquartered, return null.
- Employees: the approximate number of people the company employs, as a number, when a result states it. Never derive it from revenue, branch count, or company age. If a result gives a range rather than a number, return the range string instead and leave the number null.
- Who they serve: who the company's customers are, in one or two sentences, when a result describes them. What a company SELLS is not who it SERVES. If the results only describe products, return null.

For every fact you return, give the exact URL of the result that stated it, and quote the sentence or phrase that stated it.

A null is a correct answer and is expected to be common. Returning a plausible guess is the one failure that matters here, because a rep will say it out loud to the customer.

Return ONLY valid JSON, no markdown fences:
{
  "city": null,
  "state": null,
  "country": null,
  "employee_estimate": null,
  "employee_range": null,
  "target_customers": null,
  "evidence": [ {"fact": "city", "url": "...", "quote": "..."} ]
}`;

/**
 * Fill the firmographic fields TDE left null.
 *
 * @param profile   the normalized profile, as it came back from TDE
 * @param account   { company_name, domain }
 * @param callLLM
 * @returns {Promise<null | { patch, evidence, filled }>} null when nothing was
 *          missing, nothing was found, or search is not configured.
 */
async function fill({ profile = {}, account = {}, callLLM }) {
  const name = account.company_name || profile.company_name || account.domain;
  if (!name || typeof callLLM !== 'function' || !isConfigured()) return null;

  const needHq = !profile.city && !profile.state && !profile.country;
  const needSize = !profile.employee_estimate && !profile.employee_range;
  const needServe = !profile.target_customers;
  if (!needHq && !needSize && !needServe) return null;

  // The regulator's register first, for a bank. It is authoritative where a
  // search result is someone's sentence about them, and it costs one fast call.
  const fdic = await fdicInstitution(name);
  if (fdic) {
    console.log(`[firmographics] ${name}: FDIC cert ${fdic.cert}, ${fdic.city}, ${fdic.state}`);
  }

  const queries = [];
  if (needHq && !fdic) queries.push(`"${name}" headquarters city state headquartered`);
  if (needSize) queries.push(`"${name}" number of employees company size`);
  if (needServe) queries.push(`"${name}" customers who they serve clients`);

  const batches = await Promise.all(queries.map(q => search(q)));
  const results = batches.flat();
  // The FDIC alone can satisfy the headquarters, so an empty search is not an
  // empty answer any more.
  if (!results.length && !fdic) return null;

  // Nothing left to ask a model when the register answered it all.
  if (!results.length) {
    const patch = {};
    if (needHq && fdic) {
      if (fdic.city) patch.city = fdic.city;
      if (fdic.state) patch.state = fdic.state;
      patch.country = 'United States';
    }
    const filled = Object.keys(patch);
    if (!filled.length) return null;
    return {
      patch,
      evidence: [{
        fact: 'city',
        url: `https://banks.data.fdic.gov/bankfind-suite/bankfind?name=${encodeURIComponent(name)}`,
        quote: `FDIC certificate ${fdic.cert}: ${fdic.name}, ${fdic.city}, ${fdic.state}`
          + (fdic.offices ? `, ${fdic.offices} offices` : ''),
      }],
      filled,
    };
  }

  let out = null;
  try {
    out = await callLLM(EXTRACT, JSON.stringify({
      company: { name, website: account.domain ? `https://${account.domain}` : null },
      facts_needed: [needHq && 'headquarters', needSize && 'employees', needServe && 'who they serve'].filter(Boolean),
      search_results: results.slice(0, 20),
    }), { maxTokens: 2000, temperature: 0.1, retries: 1 });
  } catch (e) {
    console.warn(`[firmographics] extraction failed: ${e.message}`);
    return null;
  }
  if (!out) return null;

  const str = v => (typeof v === 'string' && v.trim() && !/^(unknown|n\/a|none|null)$/i.test(v.trim()) ? v.trim() : null);
  const patch = {};
  // Only fill what was actually missing. A fact TDE established from the
  // company's own words outranks one found in a search result.
  if (needHq) {
    // The register outranks anything a search result said, because one is the
    // regulator's record and the other is a sentence on a page.
    if (fdic?.city) patch.city = fdic.city;
    else if (str(out.city)) patch.city = str(out.city);
    if (fdic?.state) patch.state = fdic.state;
    else if (str(out.state)) patch.state = str(out.state);
    if (str(out.country)) patch.country = str(out.country);
  }
  if (needSize) {
    const n = Number(out.employee_estimate);
    if (Number.isSafeInteger(n) && n > 0) patch.employee_estimate = n;
    else if (str(out.employee_range)) patch.employee_range = str(out.employee_range);
  }
  if (needServe && str(out.target_customers)) patch.target_customers = str(out.target_customers).slice(0, 1600);

  const filled = Object.keys(patch);
  if (!filled.length) return null;

  const evidence = (Array.isArray(out.evidence) ? out.evidence : [])
    .filter(e => e && typeof e.url === 'string' && /^https?:\/\//.test(e.url))
    .map(e => ({ fact: String(e.fact || '').slice(0, 40), url: e.url, quote: String(e.quote || '').slice(0, 400) }))
    .slice(0, 8);

  console.log(`[firmographics] ${name}: filled ${filled.join(', ')} from search`);
  return { patch, evidence, filled };
}

module.exports = { fill, search, fdicInstitution, isConfigured, EXTRACT };
