// pulse.js — the cheap, diffable tier.
//
// THIS FILE PROTECTS THE ECONOMICS OF THE WHOLE PRODUCT.
//
// The full enrichment tier (six layers, Apollo name resolution, an LLM synthesis
// pass) lives in DRiX-Leads and is far too expensive to run continuously across
// 30+ reps' territories. pulseCompany() reuses only layers 1, 3 and 4 — DNS,
// response headers, and two Brave queries — with NO Apollo call and NO LLM call.
//
// It answers exactly one question: "did anything about this account change?"
// A non-empty diff is what earns an account the expensive card build.
//
// Every signal reduces to a stable hash over the fields that actually constitute
// a change, so churn in snippets, ordering, or result counts does not produce
// false triggers that would spam a rep with stale reasons to call.

'use strict';

const { getEmailSecurityPosture, getTechStackSignals, getOrgSignals } = require('./signals');
const { canonicalHash, detectVendors, SIGNAL_PACKS } = require('@drix/support/src/packs');
const research = require('./research-client');

/**
 * Cheap, diffable signal scan. Never throws — every layer degrades to empty.
 *
 * Returns { domain, companyName, signals: { <key>: {hash, label, payload} },
 *           cost: {braveCalls, apolloCalls, llmCalls}, elapsedMs }
 *
 * cost is asserted in tests: apolloCalls and llmCalls MUST be 0 here. That
 * assertion is what protects the economics of continuous territory coverage.
 */
// Research sweeps public feeds by topic, so a security-industry story about a
// DIFFERENT company comes back in the same list as this account's own filings.
// Stored unfiltered, a 23andMe breach settlement became "their" disclosed
// incident and the opener asked the prospect what it cost them. Anything that
// does not actually name this company is industry context, never their event.
function mentionsCompany(item, companyName, domain) {
  const hay = `${item.title || ''} ${item.link || ''} ${item.snippet || ''} ${item.headline || ''}`.toLowerCase();
  const base = String(domain || '').toLowerCase().replace(/^www\./, '').split('.')[0];
  const name = String(companyName || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').trim();
  if (base && base.length >= 4 && hay.includes(base)) return true;
  if (name && name.length >= 4 && hay.includes(name)) return true;
  return false;
}

async function pulseCompany(domain, companyName, opts = {}) {
  const startTime = Date.now();
  const { braveKey = '', signalPack = 'generic' } = opts;
  const pack = SIGNAL_PACKS[signalPack] || SIGNAL_PACKS.generic;
  const name = companyName || domain;

  // News comes from DRiX Research when configured — free feeds instead of a paid
  // Brave query, and better signal: SEC/FTC/DOJ filings are dated public record.
  // Brave then covers only job postings, the one thing RSS cannot find.
  const useResearch = research.isConfigured();

  const [emailSecurity, techStack, orgSignals, events] = await Promise.all([
    getEmailSecurityPosture(domain).catch(e => { console.log(`[pulse] email layer failed: ${e.message}`); return null; }),
    getTechStackSignals(domain).catch(e => { console.log(`[pulse] tech layer failed: ${e.message}`); return []; }),
    getOrgSignals(name, domain, braveKey, { lean: true, jobsOnly: useResearch })
      .catch(e => { console.log(`[pulse] org layer failed: ${e.message}`); return {}; }),
    useResearch
      ? research.getAccountEvents(domain, name, { industry: opts.industry, days: opts.researchDays || 180 })
          .catch(e => { console.log(`[pulse] research layer failed: ${e.message}`); return null; })
      : Promise.resolve(null),
  ]);

  const signals = {};

  // Layer 1 — a change here means they switched email security vendor or
  // tightened/loosened DMARC. Both are strong, rare, and highly actionable.
  if (emailSecurity) {
    const payload = {
      provider: emailSecurity.provider || null,
      vendor: emailSecurity.vendor || null,
      dmarcPolicy: emailSecurity.dmarcPolicy || null,
      isGreenfield: !!emailSecurity.isGreenfield,
    };
    signals.email_security = {
      hash: canonicalHash(payload),
      label: payload.provider ? `Email security: ${payload.provider} (DMARC ${payload.dmarcPolicy || 'none'})` : 'Email security: unknown',
      payload,
    };
  }

  // Layer 3 — split the header findings. Real platform vendors are one signal;
  // absent security headers are a different signal with a different sales use.
  // Lumping them together (both are "tech stack") produced labels like
  // "Tech stack: Missing CSP" that are useless on a call.
  const techRows = Array.isArray(techStack) ? techStack : [];
  const platform = techRows
    .filter(t => t && t.category !== 'security_gap')
    .map(t => t.name).filter(Boolean).map(String);
  if (platform.length) {
    const payload = { vendors: [...new Set(platform)].sort() };
    signals.tech_stack = {
      hash: canonicalHash(payload),
      label: `Platform: ${payload.vendors.slice(0, 4).join(', ')}`,
      payload,
    };
  }

  const gaps = techRows.filter(t => t && t.category === 'security_gap').map(t => t.name).filter(Boolean);
  if (gaps.length) {
    const payload = { gaps: [...new Set(gaps)].sort() };
    signals.security_gaps = {
      hash: canonicalHash(payload),
      label: `Security gaps: ${payload.gaps.join(', ')}`,
      payload,
    };
  }

  // Layer 4a — hiring. A new SOC/security req is the single best "why now" a
  // security vendor gets, and it is public.
  const roles = (orgSignals.openRoles || [])
    .filter(r => pack.roles.test(r.title || ''))
    .map(r => ({ title: r.title, dept: r.dept, signal: r.signal, url: r.url }));
  if (roles.length) {
    const payload = { roles: roles.map(r => r.title).sort(), detail: roles };
    signals.open_roles = {
      hash: canonicalHash({ roles: payload.roles }),
      label: `Hiring: ${roles.slice(0, 2).map(r => r.title).join('; ')}`,
      payload,
    };
  }

  // Layer 4b — news. From DRiX Research's free feeds when available, otherwise
  // the Brave fallback. Filtered by the pack so ordinary press churn is not a
  // trigger.
  const researchNews = (events?.news || []).map(n => ({ headline: n.title, url: n.link, snippet: n.feed }));
  const braveNews = (orgSignals.newsSignals || []);
  const news = (researchNews.length ? researchNews : braveNews)
    .filter(n => pack.news.test(`${n.headline || ''} ${n.snippet || ''}`))
    .filter(n => mentionsCompany(n, name, domain))
    .map(n => ({ headline: n.headline, url: n.url, snippet: n.snippet }));
  if (news.length) {
    const payload = { headlines: news.map(n => n.headline).sort(), detail: news };
    signals.news = {
      hash: canonicalHash({ headlines: payload.headlines }),
      label: `News: ${news[0].headline}`.slice(0, 140),
      payload,
    };
  }

  // Layer 4c — DISCLOSED breach history. This is NOT a reveal: if a company was
  // breached, they know. Its value on a call is as a dated, specific opening that
  // lets the rep ask what it cost — a question the prospect answers themselves.
  //
  // Sourced from public record (SEC filings, regulator press, news coverage), so
  // it can be cited out loud without hedging and carries no personal data.
  //
  // Note this signal does NOT decay the way news does. A breach from eighteen
  // months ago is still a live conversation; the cost conversation does not go
  // stale. That is why it is stored separately rather than folded into news.
  const allBreaches = events?.breaches || [];
  const breaches = allBreaches.filter(b => mentionsCompany(b, name, domain));
  const otherIncidents = allBreaches.filter(b => !mentionsCompany(b, name, domain));
  if (breaches.length) {
    const payload = {
      incidents: breaches.map(b => ({
        headline: b.title, url: b.link, source: b.feed, official: !!b.official,
      })),
      has_official_source: breaches.some(b => b.official),
    };
    signals.breach_history = {
      hash: canonicalHash({ headlines: breaches.map(b => b.title).sort() }),
      label: `Disclosed incident: ${breaches[0].title}`.slice(0, 140),
      payload,
    };
  }

  // Everything the feeds returned that is NOT about this company. Kept because
  // it is genuinely useful background for a security conversation, stored under
  // a key with no consequence frame so it is never spoken as their own event.
  const contextItems = [
    ...otherIncidents.map(b => ({ headline: b.title, url: b.link, source: b.feed, kind: 'incident elsewhere' })),
    ...(events?.news || [])
      .filter(n => !mentionsCompany(n, name, domain))
      .map(n => ({ headline: n.title, url: n.link, source: n.feed, kind: 'industry news' })),
  ].slice(0, 8);
  if (contextItems.length) {
    const payload = { label: 'Industry context (NOT this company)', items: contextItems };
    signals.industry_context = {
      hash: canonicalHash({ h: contextItems.map(i => i.headline).sort() }),
      label: `Industry context: ${contextItems.length} item(s) about other companies`,
      payload,
    };
  }

  // Incumbent vendors — the displacement play depends on this. Derived from text
  // already in hand (job reqs, news, and the detected email gateway), so it adds
  // no API call. Job postings are the highest-yield source: security reqs name
  // the tools the team runs.
  const vendorTexts = [
    ...(orgSignals.jobPostings || []).flatMap(j => [j.title, j.snippet]),
    ...(orgSignals.newsSignals || []).flatMap(n => [n.headline, n.snippet]),
    emailSecurity?.provider || '',
  ];
  const incumbents = detectVendors(vendorTexts, pack.vendors);
  if (incumbents.length) {
    const payload = { vendors: incumbents, evidence: 'job postings / news / mail gateway' };
    signals.incumbent_vendors = {
      hash: canonicalHash({ vendors: incumbents }),
      label: `Runs: ${incumbents.slice(0, 3).join(', ')}`,
      payload,
    };
  }

  // Cost accounting, and the whole point of the Research swap: when Research
  // supplies news, lean getOrgSignals fires ONE Brave call (jobs) instead of two.
  // That halves the dominant per-account cost in the system.
  const braveCalls = braveKey ? (useResearch ? 1 : 2) : 0;
  const researchCalls = events ? 1 : 0; // free — RSS and public filings
  const elapsed = Date.now() - startTime;
  console.log(`[pulse] ${domain} — ${Object.keys(signals).length} signals in ${(elapsed / 1000).toFixed(1)}s (brave:${braveCalls} research:${researchCalls} apollo:0 llm:0)`);

  return {
    domain,
    companyName: name,
    signals,
    cost: { braveCalls, researchCalls, apolloCalls: 0, llmCalls: 0 },
    elapsedMs: elapsed,
  };
}

module.exports = { pulseCompany };
