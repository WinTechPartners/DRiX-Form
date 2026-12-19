// packs.js — signal packs, ICP scoring, and hashing.
//
// A signal pack decides what counts as a trigger for a given kind of seller:
// which news matters, which roles matter, which incumbent vendors are worth
// naming, and what the ICP looks like. The `security` pack is Arctic Wolf's.
//
// The engine is vendor-neutral; the pack is where the vertical lives. Adding a
// second seller means adding a pack, not forking the engine.

'use strict';

const crypto = require('crypto');

function canonicalHash(value) {
  const canon = (v) => {
    if (Array.isArray(v)) return v.map(canon).sort();
    if (v && typeof v === 'object') {
      return Object.keys(v).sort().reduce((acc, k) => { acc[k] = canon(v[k]); return acc; }, {});
    }
    return v === undefined || v === null ? '' : String(v).trim().toLowerCase();
  };
  return crypto.createHash('sha1').update(JSON.stringify(canon(value))).digest('hex').slice(0, 16);
}

// Signal packs decide which news counts as a trigger, which roles matter, and
// which incumbent vendors are worth naming. Without the news filter, ordinary
// press churn would re-fire every account every cycle.
//
// `vendors` is the list scanned for in job-posting and news text. This is the
// only public way to learn which EDR/SIEM/MDR an account runs — endpoint agents
// are invisible from DNS and headers, but a job req that says "experience with
// CrowdStrike Falcon" says it out loud. It costs no extra API call because the
// text is already fetched.
const SIGNAL_PACKS = {
  generic: {
    news: /\b(acquir|merger|acquisition|funding|raises|layoff|expansion|opens|partnership|appoints|names new)\b/i,
    roles: /\b(director|vp|head of|chief|manager)\b/i,
    vendors: [],
  },
  security: {
    news: /\b(breach|ransomware|incident|attack|compromise|vulnerability|cyber|acquir|merger|funding|layoff|compliance|cmmc|hipaa|pci|nis2|soc 2|audit|insurance)\b/i,
    roles: /\b(security|soc|ciso|infosec|cyber|analyst|compliance|risk|it director|systems admin)\b/i,
    vendors: [
      'CrowdStrike', 'SentinelOne', 'Sophos', 'Huntress', 'Expel', 'Rapid7', 'Arctic Wolf',
      'eSentire', 'Blackpoint', 'Todyl', 'Splunk', 'Microsoft Sentinel', 'Microsoft Defender',
      'Palo Alto', 'Cortex XDR', 'Carbon Black', 'Cylance', 'Trend Micro', 'Datto',
      'ConnectWise', 'N-able', 'Proofpoint', 'Mimecast', 'Barracuda', 'KnowBe4',
      'Qualys', 'Tenable', 'Wiz', 'Okta', 'Duo Security', 'Fortinet', 'Check Point',
    ],
    // The ICP, encoded. Target: 100–10,000 employees (100–5,000 sweet spot) with
    // no full in-house SOC and a security team of ≤12 — big enough to know they
    // need help, too small to run 24/7 monitoring themselves. Alert fatigue is
    // the pain.
    icp: {
      employeeMin: 100,
      employeeMax: 10000,
      sweetSpotMin: 100,
      sweetSpotMax: 5000,
      maxSecurityHeadcount: 12,
      // Reqs that imply they are STANDING UP their own SOC — a weaker fit and
      // sometimes an active competitive threat, not a buying signal.
      buildingOwnSoc: /\b(soc manager|soc director|head of security operations|director of security operations|soc lead|security operations manager|build(ing)? (out )?(our|a) soc)\b/i,
      // Reqs that imply an overwhelmed small team — the sweet spot.
      overwhelmedTeam: /\b(security analyst|soc analyst|security engineer|it security|infosec analyst|security specialist)\b/i,
    },
  },
};

/**
 * ICP fit for the security pack, from whatever is known. Returns
 * { score: 0..1, reasons: [], disqualifiers: [] }.
 *
 * Deliberately evidence-bound: use the imported or TDE-researched size when it
 * exists, then refine the score with factual company context already in hand.
 * A truly empty account remains neutral rather than being scored from guesswork.
 */
function parseEmployeeRange(value) {
  if (value == null) return null;
  const text = String(value).trim().replace(/,/g, '');
  const numbers = (text.match(/\d+(?:\.\d+)?/g) || []).map(Number).filter(Number.isFinite);
  if (!numbers.length) return null;
  const low = numbers[0];
  const high = numbers.length > 1 ? numbers[1] : (/\+|over|more|above/i.test(text) ? Infinity : low);
  return { low: Math.min(low, high), high: Math.max(low, high), midpoint: Number.isFinite(high) ? (low + high) / 2 : low };
}

function scoreSize(employeeCount, employeeRange, icp, reasons, disqualifiers) {
  let count = Number(employeeCount);
  let range = null;
  if (!Number.isFinite(count) || count <= 0) {
    range = parseEmployeeRange(employeeRange);
    count = range?.midpoint;
  }
  if (!Number.isFinite(count) || count <= 0) return 0.5;

  // A range is evidence too. Classify it by its midpoint, but use the edges
  // to avoid calling a range that is entirely outside the ICP a good fit.
  const low = range?.low ?? count;
  const high = range?.high ?? count;
  const label = employeeCount != null ? `${employeeCount}` : `${employeeRange}`;
  if (high < icp.employeeMin) {
    disqualifiers.push(`${label} employees, below the ${icp.employeeMin} floor`);
    return 0.05;
  }
  if (low > icp.employeeMax) {
    disqualifiers.push(`${label} employees, above the ${icp.employeeMax} ceiling, likely has its own SOC`);
    return 0.1;
  }
  if (count >= icp.sweetSpotMin && count <= icp.sweetSpotMax) {
    reasons.push(`${label} employees, in the ${icp.sweetSpotMin}-${icp.sweetSpotMax} sweet spot`);
    return 0.85;
  }
  reasons.push(`${label} employees, in range but above the sweet spot`);
  return 0.65;
}

function scoreIcpFit({ employeeCount = null, employeeRange = null, openRoles = [], profile = null, signalPack = 'security' } = {}) {
  // A pack with no ICP (generic, or an unrecognised name) used to fall back to
  // a flat neutral 0.5 for every account it scored, which read on the page as
  // "Company fit: 50" for literally everyone and told a rep nothing. The
  // security ICP is the only one defined today, so score against it rather
  // than against nothing.
  const packIcp = (SIGNAL_PACKS[signalPack] || {}).icp;
  const icp = packIcp || SIGNAL_PACKS.security.icp;

  const reasons = [];
  const disqualifiers = [];
  if (!packIcp) reasons.push(`"${signalPack}" has no ICP of its own, scored against the security ICP instead`);
  let score = scoreSize(employeeCount, employeeRange, icp, reasons, disqualifiers);

  // TDE supplies factual company context. Use it to break the old 50/50 tie
  // when headcount is missing, while keeping the reasons visible to the rep.
  // This is qualification evidence, not a second research pass in SDR.
  const p = profile && typeof profile === 'object' ? profile : {};
  const profileText = [p.industry, p.subindustry, p.description, p.one_liner,
    ...(Array.isArray(p.products_services) ? p.products_services : []),
    p.target_customers, ...(Array.isArray(p.markets_served) ? p.markets_served : [])]
    .filter(Boolean).join(' ');
  const highExposure = /\b(?:financial|finance|bank(?:ing)?|credit union|insurance|health(?:care)?|medical|hospital|pharma(?:ceutical)?|government|public sector|defen[cs]e|aerospace|energy|utilities?|critical infrastructure|manufactur\w*|industrial|logistics|transport|education|university|telecom(?:munications)?)\b/i.test(profileText);
  const lowExposure = /\b(hospitality|hotel|restaurant|food service|real estate|property management|marketing agency|advertising agency|media|entertainment)\b/i.test(profileText);
  const securityProvider = /\b(mssp|managed security|managed detection|cybersecurity provider|cyber security provider|security operations center|\bsoc\s+as\s+a\s+service|penetration testing|security consulting)\b/i.test(profileText);
  const servesBusinesses = /\b(business(?:es)?|commercial|enterprise|industrial|manufacturer|organization|organisation|institution|government|public sector)\b/i.test(String(p.target_customers || '') + ' ' + profileText);
  const complexOffer = (Array.isArray(p.products_services) && p.products_services.length >= 3)
    || (Array.isArray(p.markets_served) && p.markets_served.length >= 2);

  if (highExposure) { score += 0.1; reasons.push('industry has elevated security exposure'); }
  else if (lowExposure) { score -= 0.06; reasons.push('industry has lower security exposure'); }
  if (servesBusinesses) { score += 0.04; reasons.push('serves businesses or institutions'); }
  if (complexOffer) { score += 0.04; reasons.push('multiple offerings or markets indicate operational complexity'); }
  if (securityProvider) {
    score -= 0.25;
    disqualifiers.push('company appears to sell security services or operate a security center');
  }

  const titles = (openRoles || []).map(r => (r.title || r)).filter(Boolean);
  const buildingSoc = titles.filter(t => icp.buildingOwnSoc.test(t));
  const overwhelmed = titles.filter(t => icp.overwhelmedTeam.test(t) && !icp.buildingOwnSoc.test(t));

  if (overwhelmed.length) {
    score = Math.min(1, score + 0.15 * Math.min(overwhelmed.length, 2));
    reasons.push(`hiring ${overwhelmed.slice(0, 2).join(', ')} — small team carrying the load`);
  }
  if (buildingSoc.length) {
    score = Math.max(0.1, score - 0.35);
    disqualifiers.push(`hiring ${buildingSoc[0]} — appears to be standing up an in-house SOC`);
  }

  return { score: Math.round(Math.max(0, Math.min(1, score)) * 100) / 100, reasons, disqualifiers };
}

// Scan already-fetched text for known incumbent vendors. Word-boundary matched
// so "Duo Security" doesn't fire on "duo".
function detectVendors(texts, vendorList) {
  if (!vendorList || !vendorList.length) return [];
  const haystack = texts.filter(Boolean).join(' \n ');
  const found = vendorList.filter(v => {
    const escaped = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${escaped}\\b`, 'i').test(haystack);
  });
  return [...new Set(found)].sort();
}

/**
 * Which pack a seller gets.
 *
 * The security pack reads a security hire as a buying signal, which is only
 * true when the seller sells security. So a seller we can see is a security
 * vendor gets it, a seller we can see is not one gets generic, and only a
 * seller we know nothing about falls back to what was stored.
 *
 * "Can see" means the seller's site is on the security vendor list, or is not.
 * An explicitly stored non-security pack is never overridden.
 */
function packForSeller(solutionUrl, stored = null) {
  const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  let host = '';
  try {
    const raw = String(solutionUrl || '').trim();
    host = raw ? new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname : '';
  } catch { host = ''; }
  if (!host) return stored || 'security';
  const isSecurity = SIGNAL_PACKS.security.vendors.some(v => squash(host).includes(squash(v)));
  if (isSecurity) return stored || 'security';
  return stored && stored !== 'security' ? stored : 'generic';
}

module.exports = { canonicalHash, detectVendors, scoreIcpFit, packForSeller, SIGNAL_PACKS };
