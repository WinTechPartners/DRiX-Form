// research-client.js — DRiX Research.
//
// The third piece of the DRiX toolset wired into SDR. DRiX Research pulls ranked
// intelligence from FREE feeds: parameterised Google News RSS, the target's own
// SEC EDGAR filings via the free CIK directory, Hacker News, and institutional
// press feeds matched to industry — Federal Reserve, SEC, FTC, FDA, DOJ, OSHA,
// DOL. No paid APIs, no keys for the feeds themselves.
//
// WHY THIS MATTERS TO THE ECONOMICS
//
// Brave is the dominant per-account cost in this system (~$5/1,000 queries, and
// it is the line that takes gross margin from 74% to 28%). The pulse used to
// fire TWO Brave calls per account: one for jobs, one for news. Research covers
// news for free, so Brave drops to jobs only — the one thing RSS cannot find.
//
// It is also BETTER signal, not just cheaper. An SEC 8-K disclosing a cyber
// incident, or an FTC enforcement action, is more precisely dated and far more
// actionable than a general web-search hit. The `breaches` and `lawsuits` lenses
// surface things the old Brave news query could not reliably rank.
//
//   GET /api/brief?company=&domain=&industry=&days=&lenses=&key=
//     → { tiers: [{ key, label, items: [{ title, link, feed, layer, score, tier }] }],
//         errors, days, params }
//
// One throughput note that shapes how this is used: a full brief sweeps live
// feeds and takes 5-15 seconds. That is fine for a card build and far too slow
// to run across an entire territory nightly. Callers should scope it to accounts
// that earned it — see the fit-weighted cadence — and lean on the long TTL.
//
// Degrades to an empty result everywhere. Unreachable Research means a thinner
// card, never a broken one.

'use strict';

const RESEARCH_BASE_URL = (process.env.RESEARCH_BASE_URL || '').replace(/\/+$/, '');
const RESEARCH_KEY      = process.env.RESEARCH_KEY || '';
const RESEARCH_TIMEOUT  = Number(process.env.RESEARCH_TIMEOUT_MS || 45000);

// The lenses DRiX Research ships. `breaches` and `leadership` are the two that
// matter most for a security seller; `lawsuits` surfaces enforcement pressure
// that nothing else in this system detects.
const LENSES = ['breaches', 'lawsuits', 'layoffs', 'ma', 'funding', 'leadership', 'expansion'];

function isConfigured() {
  return Boolean(RESEARCH_BASE_URL);
}

/**
 * Pull a brief.
 *
 * @param params { company, domain, person, industry, solution, region,
 *                 competitors, days, lenses[] , custom_lens }
 * @returns { tiers, errors, days, params } or null
 */
async function brief(params = {}) {
  if (!isConfigured()) return null;

  const q = new URLSearchParams();
  for (const k of ['company', 'domain', 'person', 'industry', 'solution', 'region', 'competitors', 'custom_lens']) {
    if (params[k]) q.set(k, String(params[k]));
  }
  if (params.days) q.set('days', String(params.days));
  const lenses = (params.lenses || []).filter(l => LENSES.includes(l));
  if (lenses.length) q.set('lenses', lenses.join(','));
  if (RESEARCH_KEY) q.set('key', RESEARCH_KEY);

  if (!q.has('company') && !q.has('domain') && !lenses.length) return null;

  try {
    const res = await fetch(`${RESEARCH_BASE_URL}/api/brief?${q.toString()}`, {
      signal: AbortSignal.timeout(RESEARCH_TIMEOUT),
    });
    if (!res.ok) {
      console.log(`[research] ${res.status} for ${params.company || params.domain}`);
      return null;
    }
    const data = await res.json();
    if (data?.error) {
      console.log(`[research] ${data.error}`);
      return null;
    }
    return data;
  } catch (e) {
    console.log(`[research] failed for ${params.company || params.domain}: ${e.message}`);
    return null;
  }
}

// Flatten the tiered response into a plain ranked list. Tier order carries the
// importance ranking Research already computed, so it is preserved.
function flattenItems(data) {
  if (!data?.tiers) return [];
  const out = [];
  for (const t of data.tiers) {
    for (const it of (t.items || [])) {
      out.push({
        title: it.title || '',
        link: it.link || '',
        feed: it.feed || '',
        layer: it.layer || '',
        score: it.score || 0,
        tier: t.key,
      });
    }
  }
  return out;
}

// Feeds that are official filings or regulator press releases rather than news
// commentary. A hit here is a matter of public record with a firm date, which is
// exactly what a rep needs to reference something out loud without hedging.
const OFFICIAL_FEEDS = /\b(SEC|EDGAR|FTC|DOJ|Justice|OSHA|DOL|Federal Reserve|FDA)\b/i;

function isOfficial(item) {
  return OFFICIAL_FEEDS.test(item.feed || '');
}

/**
 * News and event signals for one account, replacing the Brave news query.
 *
 * Returns two distinct things, because they play very differently on a call:
 *
 *   news    — recent movement. A reason the account is in motion right now.
 *   breach  — DISCLOSED, dated incidents from public record. NOT a reveal: the
 *             prospect already knows. Its value is as a dated opening that lets
 *             the rep ask what it cost, which is a question they answer
 *             themselves. See plays.js for why this becomes questions, not claims.
 */
async function getAccountEvents(domain, companyName, opts = {}) {
  const { industry = '', days = 180, lenses = ['breaches', 'leadership', 'ma', 'lawsuits'] } = opts;

  const data = await brief({ company: companyName || domain, domain, industry, days, lenses });
  if (!data) return { news: [], breaches: [], cost: { researchCalls: 0 } };

  const items = flattenItems(data);

  // The breach lens plus anything from an official feed that reads like an
  // incident disclosure. Official sources are kept separate because they can be
  // cited by name on a live call.
  const breachish = /\b(breach|ransomware|incident|compromise|unauthorized access|data (theft|exposure|leak)|cyber(attack|security incident))\b/i;
  const breaches = items
    .filter(i => breachish.test(i.title))
    .map(i => ({ ...i, official: isOfficial(i) }))
    .slice(0, 6);

  const breachLinks = new Set(breaches.map(b => b.link));
  const news = items.filter(i => !breachLinks.has(i.link)).slice(0, 8);

  return {
    news,
    breaches,
    errors: data.errors || [],
    // Free feeds. Tracked so the pulse's cost summary stays honest about what a
    // Research call actually costs, which is nothing but wall-clock.
    cost: { researchCalls: 1, braveCalls: 0, apolloCalls: 0, llmCalls: 0 },
  };
}

module.exports = { isConfigured, brief, flattenItems, getAccountEvents, isOfficial, LENSES };
