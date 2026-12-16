// Cheap company observations, owned by DRiX-Brain. No Apollo or LLM calls.
// Promoted from DRiX-SDR; public function shapes are preserved for consumers.

'use strict';

const dns = require('dns').promises;


// Known email security providers identifiable from MX hostnames
const EMAIL_PROVIDERS = [
  { pattern: /protection\.outlook\.com/i,   name: 'Microsoft 365 / EOP',    secure: 'basic',    vendor: 'microsoft' },
  { pattern: /google\.com/i,                name: 'Google Workspace',        secure: 'basic',    vendor: 'google' },
  { pattern: /mimecast\.com/i,              name: 'Mimecast',                secure: 'advanced', vendor: 'mimecast' },
  { pattern: /proofpoint\.com/i,            name: 'Proofpoint',              secure: 'advanced', vendor: 'proofpoint' },
  { pattern: /barracuda\.com/i,             name: 'Barracuda',               secure: 'advanced', vendor: 'barracuda' },
  { pattern: /trustifi/i,                   name: 'Trustifi',                secure: 'advanced', vendor: 'trustifi' },
  { pattern: /mxlogic/i,                    name: 'McAfee MXLogic',          secure: 'advanced', vendor: 'mcafee' },
  { pattern: /ppe\.hostedemail\.com/i,      name: 'Proofpoint Essentials',   secure: 'advanced', vendor: 'proofpoint' },
  { pattern: /messagelabs\.com/i,           name: 'Symantec Email Security', secure: 'advanced', vendor: 'broadcom' },
  { pattern: /trendmicro\.com/i,            name: 'Trend Micro',             secure: 'advanced', vendor: 'trendmicro' },
  { pattern: /sophos\.com/i,               name: 'Sophos Email',            secure: 'advanced', vendor: 'sophos' },
  { pattern: /cisco\.com/i,                name: 'Cisco Email Security',    secure: 'advanced', vendor: 'cisco' },
  { pattern: /spamtitan/i,                  name: 'SpamTitan',               secure: 'advanced', vendor: 'titanhq' },
  { pattern: /forcepoint\.com/i,            name: 'Forcepoint Email',        secure: 'advanced', vendor: 'forcepoint' },
  { pattern: /mailchannels\.net/i,          name: 'MailChannels',            secure: 'basic',    vendor: 'mailchannels' },
  { pattern: /sendgrid\.net/i,              name: 'SendGrid (outbound only)', secure: 'none',    vendor: 'sendgrid' },
];

const DMARC_POLICY_LABELS = {
  none:        { label: 'MONITORING ONLY — not enforcing', risk: 'critical', color: 'red' },
  quarantine:  { label: 'Quarantine — partial enforcement', risk: 'medium',   color: 'yellow' },
  reject:      { label: 'Reject — fully enforced',          risk: 'low',      color: 'green' },
  missing:     { label: 'NO DMARC RECORD',                  risk: 'critical', color: 'red' },
};


// ─── LAYER 1: EMAIL SECURITY POSTURE ─────────────────────────────────────────

/**
 * Resolve MX records and identify email security provider.
 * Uses Node's built-in dns module — no external dependencies.
 */
async function lookupMX(domain) {
  try {
    const records = await dns.resolveMx(domain);
    records.sort((a, b) => a.priority - b.priority);
    return records.map(r => ({ priority: r.priority, exchange: r.exchange }));
  } catch (err) {
    console.log(`[signals] MX lookup failed for ${domain}: ${err.message}`);
    return [];
  }
}

async function lookupTXT(domain) {
  try {
    const records = await dns.resolveTxt(domain);
    return records.map(r => r.join('')); // TXT records can be split into chunks
  } catch {
    return [];
  }
}

async function lookupDMARC(domain) {
  try {
    const records = await dns.resolveTxt(`_dmarc.${domain}`);
    return records.map(r => r.join(''))[0] || null;
  } catch {
    return null;
  }
}

async function lookupAutodiscover(domain) {
  try {
    const cname = await dns.resolveCname(`autodiscover.${domain}`);
    return cname[0] || null;
  } catch {
    return null;
  }
}

/**
 * Full email security fingerprint for a domain.
 * Returns structured intel about email vendor, DMARC posture, and attack surface.
 */
async function getEmailSecurityPosture(domain) {
  console.log(`[signals] Email security fingerprint: ${domain}`);

  const [mxRecords, txtRecords, dmarcRaw, autodiscover] = await Promise.all([
    lookupMX(domain),
    lookupTXT(domain),
    lookupDMARC(domain),
    lookupAutodiscover(domain),
  ]);

  // Identify primary email provider from MX
  let provider = { name: 'Unknown', secure: 'unknown', vendor: 'unknown' };
  const primaryMX = mxRecords[0]?.exchange || '';
  for (const ep of EMAIL_PROVIDERS) {
    if (ep.pattern.test(primaryMX)) {
      provider = ep;
      break;
    }
  }

  // Parse DMARC policy
  let dmarcPolicy = 'missing';
  let dmarcAlertEmail = null;
  if (dmarcRaw) {
    const policyMatch = dmarcRaw.match(/p=(\w+)/i);
    if (policyMatch) dmarcPolicy = policyMatch[1].toLowerCase();
    const ruaMatch = dmarcRaw.match(/rua=mailto:([^\s;]+)/i);
    if (ruaMatch) dmarcAlertEmail = ruaMatch[1];
  }

  // Parse SPF
  const spfRecord = txtRecords.find(r => r.startsWith('v=spf1')) || null;
  const spfStrict = spfRecord ? (spfRecord.includes('-all') ? 'strict' : spfRecord.includes('~all') ? 'softfail' : 'permissive') : 'missing';

  // M365 confirmation
  const isM365 = /outlook\.com/i.test(primaryMX) || /outlook\.com/i.test(autodiscover || '');

  // Security gap assessment
  const hasAdvancedSecurity = provider.secure === 'advanced';
  const dmarcInfo = DMARC_POLICY_LABELS[dmarcPolicy] || DMARC_POLICY_LABELS.missing;
  const isVulnerable = dmarcPolicy === 'none' || dmarcPolicy === 'missing' || !hasAdvancedSecurity;

  // Competitive context for solution pitching
  const incumbentVendor = hasAdvancedSecurity ? provider.vendor : null;
  const isGreenfield = !hasAdvancedSecurity; // No advanced security to displace

  console.log(`[signals] Email: provider=${provider.name}, dmarc=${dmarcPolicy}, greenfield=${isGreenfield}`);

  return {
    domain,
    mx: mxRecords,
    primaryMX,
    provider: provider.name,
    providerVendor: provider.vendor,
    securityLevel: provider.secure,
    dmarc: dmarcRaw,
    dmarcPolicy,
    dmarcRisk: dmarcInfo.risk,
    dmarcLabel: dmarcInfo.label,
    dmarcAlertEmail,
    spf: spfRecord,
    spfStrict,
    autodiscover,
    isM365,
    isGreenfield,
    incumbentVendor,
    isVulnerable,
    findings: buildEmailFindings(provider, dmarcPolicy, dmarcInfo, isM365, spfStrict),
  };
}

function buildEmailFindings(provider, dmarcPolicy, dmarcInfo, isM365, spfStrict) {
  const findings = [];

  if (dmarcPolicy === 'missing') {
    findings.push({ severity: 'CRITICAL', label: 'No DMARC Record', detail: 'Domain has zero DMARC protection. Anyone can spoof this domain with no detection mechanism in place.' });
  } else if (dmarcPolicy === 'none') {
    findings.push({ severity: 'CRITICAL', label: `DMARC p=none — ${dmarcInfo.label}`, detail: 'DMARC is monitoring only. Spoofed emails impersonating this domain are NOT quarantined or rejected. Direct BEC/phishing vulnerability.' });
  } else if (dmarcPolicy === 'quarantine') {
    findings.push({ severity: 'MEDIUM', label: 'DMARC p=quarantine — partial enforcement', detail: 'DMARC sends suspicious emails to spam. Not all mail clients enforce this. Full reject is best practice.' });
  }

  if (provider.secure === 'basic' || provider.secure === 'none') {
    findings.push({ severity: 'HIGH', label: `${provider.name} — Basic Protection Only`, detail: `MX points only to ${provider.name}. No dedicated advanced email security layer detected. Sophisticated BEC and encrypted malware bypass basic filters.` });
  }

  if (isM365 && provider.secure === 'basic') {
    findings.push({ severity: 'HIGH', label: 'M365 Greenfield — No Overlay Security', detail: 'Microsoft 365 confirmed via DNS. M365 is the #1 targeted platform for BEC attacks. EOP alone is insufficient for regulated industries.' });
  }

  if (spfStrict === 'permissive' || spfStrict === 'missing') {
    findings.push({ severity: 'MEDIUM', label: `SPF ${spfStrict === 'missing' ? 'Missing' : 'Permissive (+all)'}`, detail: 'SPF record does not strictly limit authorized senders, increasing spoofing risk.' });
  }

  return findings;
}

// ─── LAYER 3: TECH STACK SIGNALS ─────────────────────────────────────────────

/**
 * Lightweight tech stack detection from HTTP headers and DNS patterns.
 * Complements Firecrawl-based content scraping without requiring another API key.
 */
async function getTechStackSignals(domain) {
  const signals = [];

  try {
    // Fetch homepage headers
    const res = await fetch(`https://${domain}`, {
      method: 'HEAD',
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; DRiX/1.0)' },
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
    });

    const headers = Object.fromEntries(res.headers.entries());

    // Server technology
    if (headers['x-powered-by']) signals.push({ name: headers['x-powered-by'], category: 'server', source: 'header' });
    if (headers['server']) signals.push({ name: headers['server'], category: 'server', source: 'header' });

    // Cloud providers from headers
    if (headers['cf-ray']) signals.push({ name: 'Cloudflare CDN', category: 'infrastructure', source: 'header' });
    if (headers['x-amz-cf-id'] || headers['x-amz-request-id']) signals.push({ name: 'AWS', category: 'infrastructure', source: 'header' });
    if (headers['x-azure-ref'] || headers['x-ms-request-id']) signals.push({ name: 'Microsoft Azure', category: 'infrastructure', source: 'header' });
    if (headers['x-goog-backend-server-latency'] || headers['x-guploader-uploadid']) signals.push({ name: 'Google Cloud', category: 'infrastructure', source: 'header' });
    if (headers['x-vercel-id']) signals.push({ name: 'Vercel', category: 'infrastructure', source: 'header' });
    if (headers['x-netlify-id'] || headers['server']?.includes('Netlify')) signals.push({ name: 'Netlify', category: 'infrastructure', source: 'header' });
    if (headers['x-shopify-stage'] || headers['x-sorting-hat-shopid']) signals.push({ name: 'Shopify', category: 'ecommerce', source: 'header' });

    // CMS
    if (headers['x-wp-total'] || headers['x-wp-totalpages']) signals.push({ name: 'WordPress', category: 'cms', source: 'header' });
    if (headers['x-drupal-cache'] || headers['x-generator']?.includes('Drupal')) signals.push({ name: 'Drupal', category: 'cms', source: 'header' });
    if (headers['x-ghost-cache-status']) signals.push({ name: 'Ghost CMS', category: 'cms', source: 'header' });

    // Security headers (absence is a signal too)
    const hasHSTS = !!headers['strict-transport-security'];
    const hasCSP = !!headers['content-security-policy'];
    const hasXFrame = !!headers['x-frame-options'];
    if (!hasHSTS) signals.push({ name: 'Missing HSTS', category: 'security_gap', source: 'header' });
    if (!hasCSP) signals.push({ name: 'Missing CSP', category: 'security_gap', source: 'header' });

    console.log(`[signals] Tech stack signals: ${signals.length} detected from headers`);
  } catch (err) {
    console.log(`[signals] Header inspection failed for ${domain}: ${err.message}`);
  }

  // DNS-based stack signals
  try {
    // Check for common SaaS DNS patterns
    const checks = [
      { subdomain: 'mail', hint: 'Email server exists' },
      { subdomain: 'mail.protection.outlook', hint: 'Microsoft 365 confirmed' },
      { subdomain: 'em', hint: 'Possible SendGrid/marketing email' },
      { subdomain: 'go', hint: 'Possible marketing automation (Marketo/Pardot pattern)' },
    ];

    for (const check of checks) {
      try {
        await dns.resolve(`${check.subdomain}.${domain}`);
        signals.push({ name: check.hint, category: 'dns_signal', source: 'dns' });
      } catch { /* not found = no signal */ }
    }
  } catch { /* ignore DNS errors */ }

  return signals;
}

// ─── LAYER 4: ORG SIGNALS ────────────────────────────────────────────────────

/**
 * Search for job postings, recent hires, and org-level signals using Brave.
 * Job postings reveal: tech stack they need, roles they're filling (gaps),
 * investment direction, and budget signals.
 */
// opts.lean — run only the two searches that actually produce trigger events
// (jobs + news) instead of all four. Used by pulseCompany(), which sweeps a whole
// territory on a schedule and cannot afford 4 Brave calls per account per cycle.
async function getOrgSignals(companyName, domain, braveApiKey, opts = {}) {
  const lean = !!opts.lean;
  // When DRiX Research supplies news from free feeds, Brave is needed only for
  // job postings — halving the dominant per-account cost in the system.
  const jobsOnly = !!opts.jobsOnly;
  const braveEp = require('@drix/keys').endpoint('brave', '/res/v1/web/search', { override: braveApiKey });
  if (!braveEp.configured) {
    console.log('[signals] No BRAVE_API_KEY — skipping org signals');
    return { openRoles: [], hireSignals: [], newsSignals: [], jobPostings: [] };
  }

  const braveSearch = async (query) => {
    try {
      const params = new URLSearchParams({ q: query, count: '8', mkt: 'en-US', safesearch: 'off' });
      const res = await fetch(`${braveEp.url}?${params}`, {
        headers: { ...braveEp.headers, 'Accept': 'application/json' },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) return [];
      const data = await res.json();
      return (data.web?.results || []).map(r => ({ title: r.title, url: r.url, description: r.description || '' }));
    } catch { return []; }
  };

  console.log(`[signals] Org signals research: ${companyName}`);

  const [jobResults, hireResults, newsResults, financeResults] = await Promise.all([
    braveSearch(`"${companyName}" job openings hiring 2025 2026 security technology`),
    lean ? Promise.resolve([]) : braveSearch(`"${companyName}" announces hires appoints new 2025 2026`),
    jobsOnly ? Promise.resolve([]) : braveSearch(`"${companyName}" news announcement 2025 2026`),
    lean ? Promise.resolve([]) : braveSearch(`"${companyName}" earnings revenue financial results 2025`),
  ]);

  // Parse job signals
  const jobPostings = jobResults
    .filter(r => /indeed|glassdoor|linkedin|career|job|hire/i.test(r.url))
    .slice(0, 5)
    .map(r => ({
      title: r.title.replace(/\s*[-|]\s*.*$/, '').trim(),
      url: r.url,
      snippet: r.description.slice(0, 150),
    }));

  // Extract role signals from job titles
  const openRoles = jobPostings.map(j => {
    const title = j.title;
    const dept = inferDepartment(title);
    const signal = inferJobSignal(title);
    return { title, dept, signal, url: j.url };
  }).filter(r => r.signal);

  // Recent hire signals
  const hireSignals = hireResults
    .filter(r => /hires|appoints|joins|welcomes|promoted/i.test(r.title))
    .slice(0, 4)
    .map(r => ({ headline: r.title, url: r.url, snippet: r.description.slice(0, 120) }));

  // News signals
  const newsSignals = newsResults
    .slice(0, 5)
    .map(r => ({ headline: r.title, url: r.url, snippet: r.description.slice(0, 120) }));

  // Finance signals
  const financeSignals = financeResults
    .slice(0, 3)
    .map(r => ({ headline: r.title, url: r.url, snippet: r.description.slice(0, 150) }));

  console.log(`[signals] Org signals: ${openRoles.length} role signals, ${hireSignals.length} hire signals, ${newsSignals.length} news items`);

  return { openRoles, hireSignals, newsSignals, financeSignals, jobPostings };
}

function inferDepartment(title) {
  const t = title.toLowerCase();
  if (/security|ciso|infosec|cyber|soc/i.test(t)) return 'Security';
  if (/it|infrastructure|network|sysadmin|cloud|devops|architect/i.test(t)) return 'IT';
  if (/cio|cto|vp.*tech|chief.*tech/i.test(t)) return 'Technology Leadership';
  if (/compliance|audit|risk|bsa|aml/i.test(t)) return 'Compliance';
  if (/finance|cfo|accounting|treasury/i.test(t)) return 'Finance';
  if (/marketing|content|brand/i.test(t)) return 'Marketing';
  if (/sales|business dev|account/i.test(t)) return 'Sales';
  if (/operations|ops|manager/i.test(t)) return 'Operations';
  return 'General';
}

function inferJobSignal(title) {
  const t = title.toLowerCase();
  if (/information security officer|iso$/i.test(t)) return 'Building dedicated security function — security buying authority being created';
  if (/ciso|chief.*security/i.test(t)) return 'Elevating security to C-suite — major security investment cycle incoming';
  if (/security analyst|security engineer/i.test(t)) return 'Growing security team — budget allocated for security tooling';
  if (/cloud architect|cloud engineer/i.test(t)) return 'Cloud migration in progress — new attack surface being created';
  if (/compliance officer|risk officer/i.test(t)) return 'Compliance investment — regulatory pressure driving spend';
  if (/cio|chief information/i.test(t)) return 'CIO role open or transitioning — security priorities may be reshaping';
  if (/it.*manager|infrastructure manager/i.test(t)) return 'IT leadership gap — potential evaluation cycle for tools and vendors';
  if (/helpdesk|it support/i.test(t)) return 'IT team growing — expanding user base and email footprint';
  return null;
}

// ─── UTIL ────────────────────────────────────────────────────────────────────

function extractDomain(url) {
  try {
    if (!url.startsWith('http')) url = 'https://' + url;
    const u = new URL(url);
    return u.hostname.replace(/^www\./, '');
  } catch {
    // Fallback: strip common prefixes
    return url.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split('/')[0];
  }
}

module.exports = {
  getEmailSecurityPosture,
  getTechStackSignals,
  getOrgSignals,
  extractDomain,
  inferDepartment,
  inferJobSignal,
};
