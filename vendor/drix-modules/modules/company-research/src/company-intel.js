// company-intel.js — DRiX Company Intelligence Engine
//
// Enriches any customer entity AFTER basic URL ingest, BEFORE pain/strategy generation.
// Adds six intelligence layers that the basic website scrape cannot provide:
//
//   Layer 1: Email Security Posture  — DNS/MX/DMARC/SPF fingerprinting
//   Layer 2: Financial Intelligence  — FDIC (banks), SEC EDGAR (public cos), web fallback
//   Layer 3: Tech Stack Signals      — header/DNS-derived stack beyond BuiltWith
//   Layer 4: Org Signals             — job postings, recent hires, role gaps
//   Layer 5: Buying Committee        — 5 likely roles (unnamed)
//   Layer 6: Deal Signal Synthesis   — LLM synthesis of all layers into ranked signals
//
// Usage in server.js:
//   const { enrichCompany } = require('./company-intel');
//   const intel = await enrichCompany(domain, { solutionCategory, industry, braveKey, openRouterKey, modelId });
//   // intel.atoms → merge into customer atoms before pain/strategy generation
//   // intel.emailSecurity, intel.financial, etc. → available for UI display
//
// All functions are defensive — every layer gracefully degrades if an API key
// is missing or a lookup fails. The caller always gets a result; it just may
// be thinner. Never throws.

'use strict';

const dns = require('dns').promises;
// One copy of the free signals lives in @drix/company-signals (it is the superset: same behaviour plus lean/jobsOnly options that default off).
const { getEmailSecurityPosture, getTechStackSignals, getOrgSignals, extractDomain } = require('@drix/company-signals');

// ─── CONSTANTS ───────────────────────────────────────────────────────────────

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
    console.log(`[company-intel] MX lookup failed for ${domain}: ${err.message}`);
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


// ─── LAYER 2: FINANCIAL INTELLIGENCE ─────────────────────────────────────────

/**
 * Detect if the company is a bank and pull FDIC Call Report data.
 * Uses the free FDIC BankFind API — no key required.
 */
async function getFDICData(companyName) {
  try {
    // Search by name
    // FDIC BankFind API — use filters= with NAME contains search
    // Strip legal suffixes for better matching ("Bank and Trust" → "North Dallas Bank")
    const searchName = companyName
      .replace(/[^a-zA-Z0-9\s]/g, '')
      .replace(/\b(and Trust|Trust Co|Trust Company|National Association|NA|Corp|Inc|LLC|Co)\b/gi, '')
      .trim();
    const url = `https://banks.data.fdic.gov/api/institutions?filters=NAME%3A${encodeURIComponent(searchName)}&fields=NAME,CERT,ASSET,NETINC,REPDTE,CITY,STALP,ACTIVE,ESTYMD,EQ,DEP,INTINC,NONII,NONIX,EFFICIENCYRATE,ROA,NIM,LVRATIO&limit=3&sort_by=ASSET&sort_order=DESC&output=json`;
    
    const res = await fetch(url, {
      headers: { 'User-Agent': 'DRiX-CompanyIntel/1.0' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const institutions = data?.data || [];
    if (institutions.length === 0) return null;

    // Take the largest matching institution
    const inst = institutions[0]?.data;
    if (!inst) return null;

    console.log(`[company-intel] FDIC match: ${inst.NAME} | CERT: ${inst.CERT} | Assets: $${(inst.ASSET/1000).toFixed(1)}B`);

    return {
      source: 'fdic',
      isBank: true,
      name: inst.NAME,
      certNumber: inst.CERT,
      city: inst.CITY,
      state: inst.STALP,
      founded: inst.ESTYMD ? inst.ESTYMD.substring(0, 4) : null,
      totalAssets: inst.ASSET ? inst.ASSET * 1000 : null, // FDIC reports in thousands
      totalDeposits: inst.DEP ? inst.DEP * 1000 : null,
      equity: inst.EQ ? inst.EQ * 1000 : null,
      netIncome: inst.NETINC ? inst.NETINC * 1000 : null,
      interestIncome: inst.INTINC ? inst.INTINC * 1000 : null,
      nonInterestExpense: inst.NONIX ? inst.NONIX * 1000 : null,
      efficiencyRatio: inst.EFFICIENCYRATE || null,
      roa: inst.ROA || null,
      nim: inst.NIM || null,
      leverageRatio: inst.LVRATIO || null,
      reportDate: inst.REPDTE,
      regulatoryFlags: buildBankFlags(inst),
    };
  } catch (err) {
    console.log(`[company-intel] FDIC lookup failed: ${err.message}`);
    return null;
  }
}

function buildBankFlags(inst) {
  const flags = [];
  if (inst.EFFICIENCYRATE && inst.EFFICIENCYRATE > 75) {
    flags.push({ severity: 'major', label: `Efficiency Ratio ${inst.EFFICIENCYRATE.toFixed(1)}%`, detail: 'Above 75% threshold — cost pressure. Every vendor spend needs ROI justification or compliance mandate.' });
  }
  if (inst.ROA && inst.ROA < 0.5) {
    flags.push({ severity: 'major', label: `ROA ${inst.ROA.toFixed(2)}%`, detail: 'Below 0.5% floor — profitability under pressure. Frame solution as risk avoidance cost, not technology investment.' });
  }
  if (inst.NIM && inst.NIM < 2.5) {
    flags.push({ severity: 'minor', label: `NIM ${inst.NIM.toFixed(2)}%`, detail: 'Net interest margin compressed. Bank may be squeezing non-interest expenses.' });
  }
  return flags;
}

/**
 * Look up SEC EDGAR filings for a public company.
 * Works for any publicly-traded company — not just banks.
 */
async function getSECData(companyName) {
  try {
    // EDGAR full-text search
    const url = `https://efts.sec.gov/LATEST/search-index?q=%22${encodeURIComponent(companyName)}%22&dateRange=custom&startdt=${new Date().getFullYear() - 2}-01-01&forms=10-K,10-Q,8-K&hits.hits._source=period_of_report,file_date,form_type,display_names,biz_location`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'DRiX-CompanyIntel/1.0 contact@nyniimpact.com' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const hits = data?.hits?.hits || [];
    if (hits.length === 0) return null;

    // Extract key filing metadata
    const filings = hits.slice(0, 5).map(h => ({
      form: h._source?.form_type,
      date: h._source?.file_date,
      period: h._source?.period_of_report,
      company: h._source?.display_names?.[0],
    }));

    const latestAnnual = filings.find(f => f.form === '10-K');
    const latestQuarterly = filings.find(f => f.form === '10-Q');
    const recentEvents = filings.filter(f => f.form === '8-K');

    console.log(`[company-intel] SEC EDGAR: ${filings.length} filings found, latest 10-K: ${latestAnnual?.date || 'none'}`);

    return {
      source: 'sec',
      isPublic: true,
      latestAnnualReport: latestAnnual,
      latestQuarterlyReport: latestQuarterly,
      recentEvents: recentEvents.slice(0, 3),
      filings,
    };
  } catch (err) {
    console.log(`[company-intel] SEC EDGAR lookup failed: ${err.message}`);
    return null;
  }
}


// ─── LAYER 3: TECH STACK SIGNALS ─────────────────────────────────────────────



// ─── LAYER 4: ORG SIGNALS ────────────────────────────────────────────────────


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


// ─── LAYER 5: BUYING COMMITTEE ────────────────────────────────────────────────

/**
 * Generate the 5 most likely buying committee roles for a given
 * company type + solution category + industry vertical.
 * Uses LLM for role generation. Roles stay unnamed: the one people source is treg, which looks people
 * up by name, not by title at a company.
 */
async function getBuyingCommittee(companyName, domain, industry, solutionCategory, orgSignals, openRouterKey, modelId) {
  // ── Role Generation (LLM) ──
  let roles = [];
  if (openRouterKey || require('@drix/keys').configured('openrouter')) {
    try {
      const prompt = buildCommitteePrompt(companyName, industry, solutionCategory, orgSignals);
      const orEp = require('@drix/keys').endpoint('openrouter', '/v1/chat/completions', { override: openRouterKey });
      const res = await fetch(orEp.url, {
        method: 'POST',
        headers: {
          ...orEp.headers,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://drix.nyniimpact.com',
          'X-Title': 'DRiX Company Intel',
        },
        body: JSON.stringify({
          model: modelId || process.env.OPENROUTER_MODEL_ID || 'google/gemini-2.5-flash', // Fast model for structured committee generation
          messages: [
            { role: 'system', content: 'You generate structured buying committee intelligence. Return JSON only, no markdown.' },
            { role: 'user', content: prompt },
          ],
          response_format: { type: 'json_object' },
          temperature: 0.2,
          max_tokens: 1200,
        }),
        signal: AbortSignal.timeout(30000),
      });
      if (res.ok) {
        const data = await res.json();
        const content = data?.choices?.[0]?.message?.content;
        if (content) {
          const parsed = JSON.parse(content.replace(/^```json\n?|```$/g, '').trim());
          roles = parsed.committee || [];
          console.log(`[company-intel] Buying committee: ${roles.length} roles generated`);
        }
      }
    } catch (err) {
      console.log(`[company-intel] Committee LLM call failed: ${err.message}`);
    }
  }

  return { roles, identified: [] };
}

function buildCommitteePrompt(companyName, industry, solutionCategory, orgSignals) {
  const roleHints = orgSignals?.openRoles?.map(r => r.title).join(', ') || 'none detected';
  const hireHints = orgSignals?.hireSignals?.map(h => h.headline).slice(0, 3).join(' | ') || 'none detected';

  return `You are a B2B sales intelligence engine. Generate the 5 most likely BUYING COMMITTEE MEMBERS for the following situation.

COMPANY: ${companyName}
INDUSTRY: ${industry || 'Unknown'}
SOLUTION BEING SOLD: ${solutionCategory || 'Technology/Software'}
OPEN ROLES DETECTED: ${roleHints}
RECENT HIRES/SIGNALS: ${hireHints}

TASK: Identify the 5 roles most likely to be involved in an evaluation and purchase of "${solutionCategory}" at this type of company in the ${industry} industry. For each role:

1. Title — the specific job title (not generic)
2. Role in deal — Economic Buyer | Technical Evaluator | Champion | End User | Approver | Gatekeeper
3. Priority — 1 (first contact) to 5 (last/budget approval)
4. Hot button — the ONE thing this person cares most about regarding the solution (10 words max)
5. Likely objection — the most likely pushback from this role (10 words max)
6. Pitch angle — how to frame the solution for this specific role (1 sentence)
7. Email format guess — based on company domain ${companyName.split(' ')[0].toLowerCase()}

OUTPUT (JSON only):
{
  "committee": [
    {
      "priority": 1,
      "title": "<specific job title>",
      "role_in_deal": "<one of the role types above>",
      "hot_button": "<10 words max>",
      "likely_objection": "<10 words max>",
      "pitch_angle": "<1 sentence>",
      "email_guess": "<first.last@domain.com pattern>"
    }
  ]
}

RULES:
- Rank by who you should contact FIRST (priority 1) to last (priority 5)
- Base roles on the actual industry and solution — a bank buying email security has different roles than a manufacturer buying ERP
- If org signals suggest a specific role is open or recently hired, weight that role higher
- Never assign the same role twice
- Exactly 5 roles`;
}


// ─── LAYER 6: DEAL SIGNAL SYNTHESIS ──────────────────────────────────────────

/**
 * LLM synthesis pass — takes all raw intel and generates ranked deal signals,
 * regulatory compliance hooks, and a one-paragraph account summary.
 */
async function synthesizeDealSignals(companyName, emailSecurity, financial, techStack, orgSignals, solutionCategory, openRouterKey, modelId) {
  if (!openRouterKey && !require('@drix/keys').configured('openrouter')) {
    return { signals: [], complianceHooks: [], accountSummary: '', atoms: [] };
  }

  const prompt = buildSynthesisPrompt(companyName, emailSecurity, financial, techStack, orgSignals, solutionCategory);

  try {
    const orEp = require('@drix/keys').endpoint('openrouter', '/v1/chat/completions', { override: openRouterKey });
    const res = await fetch(orEp.url, {
      method: 'POST',
      headers: {
        ...orEp.headers,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://drix.nyniimpact.com',
        'X-Title': 'DRiX Company Intel',
      },
        body: JSON.stringify({
          model: modelId || process.env.OPENROUTER_MODEL_ID || 'google/gemini-2.5-flash',
          messages: [
            { role: 'system', content: 'You are a B2B sales intelligence synthesizer. Return JSON only.' },
            { role: 'user', content: prompt },
          ],
          response_format: { type: 'json_object' },
          temperature: 0.2,
          max_tokens: 2000,
      }),
      signal: AbortSignal.timeout(45000),
    });

    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content;
    if (!content) throw new Error('Empty response');

    const parsed = JSON.parse(content.replace(/^```json\n?|```$/g, '').trim());
    console.log(`[company-intel] Synthesis: ${parsed.signals?.length || 0} deal signals, ${parsed.atoms?.length || 0} atoms`);
    return parsed;
  } catch (err) {
    console.log(`[company-intel] Synthesis LLM failed: ${err.message}`);
    return { signals: [], complianceHooks: [], accountSummary: '', atoms: [] };
  }
}

function buildSynthesisPrompt(companyName, emailSecurity, financial, techStack, orgSignals, solutionCategory) {
  return `You are synthesizing B2B sales intelligence into actionable deal signals and TDE atoms.

COMPANY: ${companyName}
SOLUTION BEING SOLD: ${solutionCategory || 'Technology/Software'}

═══ EMAIL SECURITY POSTURE ═══
MX Provider: ${emailSecurity?.provider || 'Unknown'}
Security Level: ${emailSecurity?.securityLevel || 'unknown'}
DMARC Policy: ${emailSecurity?.dmarcPolicy || 'unknown'} — ${emailSecurity?.dmarcLabel || ''}
M365 Confirmed: ${emailSecurity?.isM365 || false}
Greenfield (no competing vendor): ${emailSecurity?.isGreenfield || false}
Critical Findings: ${emailSecurity?.findings?.map(f => f.label).join(' | ') || 'none'}

═══ FINANCIAL INTELLIGENCE ═══
${financial ? JSON.stringify(financial, null, 2) : 'Not available'}

═══ TECH STACK SIGNALS ═══
${techStack?.map(s => `${s.name} (${s.category})`).join(', ') || 'Not available'}

═══ ORG SIGNALS ═══
Open Roles: ${orgSignals?.openRoles?.map(r => r.title).join(', ') || 'none'}
Recent Hires: ${orgSignals?.hireSignals?.map(h => h.headline).join(' | ') || 'none'}
Recent News: ${orgSignals?.newsSignals?.map(n => n.headline).join(' | ') || 'none'}

═══ TASK ═══

Produce THREE outputs:

1. DEAL SIGNALS (6-10 ranked by urgency):
Each signal has: type (CRITICAL|HIGH|MEDIUM|LOW), label (5-8 words), detail (1 sentence explaining sales relevance), category (email_security|financial|technology|org|regulatory|competitive)

2. COMPLIANCE HOOKS (3-5):
Regulatory or compliance reasons why the solution purchase is non-discretionary spend.
Format: { law, requirement, pitch_angle }

3. ACCOUNT SUMMARY (2-3 sentences):
Crisp account brief a rep reads in 15 seconds before a call.

4. TDE ATOMS (10-20):
Convert the highest-value intel findings into TDE-format atoms. Each atom:
{
  "atom_id": "ci-<kebab>",
  "type": "buying_trigger|weakness|stack_signal|mission_gap|proof_point",
  "claim": "<one clear sentence>",
  "evidence": "<paraphrase of the raw intel, max 20 words>",
  "tags": ["<3-5 tags>"],
  "confidence": "high|medium|low",
  "d_persona": "<Executive/C-Suite|CFO/Finance|CISO/Security|CTO/IT|VP Sales|VP Marketing|Operations|Practitioner|End User|General>",
  "d_buying_stage": "<Awareness|Interest|Evaluation|Decision|Retention|Advocacy>",
  "d_emotional_driver": "<Fear/Risk|Aspiration/Growth|Validation/Proof|Curiosity|Trust/Credibility|Urgency|FOMO>",
  "d_evidence_type": "<Statistic/Data|Case Study|Analyst Report|Customer Quote|Framework/Model|Anecdote/Story|Expert Opinion|Product Demo|Comparison|Definition>",
  "d_credibility": 1-5,
  "d_recency": "<Current Quarter|This Year|Last 1-2 Years|Dated (3-5yr)|Evergreen>",
  "d_economic_driver": "<ROI|Cost-Out|Speed|Quality|Growth|Risk-Reduction|None>",
  "d_status_quo_pressure": "<Sunk Cost|Change Fatigue|Risk Aversion|Political Cost|Procedural Gravity|No Forcing Function|Counter-Inertia|None>",
  "d_industry": { "naics": "<sector>", "sic": "<division>" }
}

Focus atoms on BUYING TRIGGERS and WEAKNESSES — these are what drive the sales conversation.

OUTPUT (JSON only):
{
  "signals": [ { "type": "...", "label": "...", "detail": "...", "category": "..." } ],
  "complianceHooks": [ { "law": "...", "requirement": "...", "pitch_angle": "..." } ],
  "accountSummary": "...",
  "atoms": [ { atom } ]
}`;
}


// ─── MAIN EXPORT: enrichCompany ───────────────────────────────────────────────

/**
 * Full company intelligence enrichment pipeline.
 *
 * @param {string} domain - Company domain (e.g. 'ndbt.com')
 * @param {string} companyName - Company name (e.g. 'North Dallas Bank & Trust')
 * @param {Object} opts
 *   @param {string} opts.solutionCategory - What's being sold (e.g. 'email security')
 *   @param {string} opts.industry - Industry/vertical (e.g. 'Community Banking')
 *   @param {string} opts.braveKey - Brave Search API key (optional)
 *   @param {string} opts.openRouterKey - OpenRouter API key (required for LLM layers)
 *   @param {string} opts.modelId - LLM model ID (optional, defaults to claude-sonnet)
 * @returns {Object} Full intelligence package — never throws
 */
async function enrichCompany(domain, companyName, opts = {}) {
  const { solutionCategory, industry, braveKey, openRouterKey, modelId } = opts;
  const startTime = Date.now();

  console.log(`\n[company-intel] ═══ ENRICHMENT START: ${companyName} (${domain}) ═══`);
  console.log(`[company-intel] Solution: ${solutionCategory || 'unspecified'} | Industry: ${industry || 'unspecified'}`);

  // ── Run Layers 1-4 in Parallel ──────────────────────────────────────────
  const [emailSecurity, fdic, sec, techStack, orgSignals] = await Promise.all([
    getEmailSecurityPosture(domain).catch(e => { console.log(`[company-intel] Layer 1 failed: ${e.message}`); return null; }),
    getFDICData(companyName).catch(e => { console.log(`[company-intel] FDIC failed: ${e.message}`); return null; }),
    getSECData(companyName).catch(e => { console.log(`[company-intel] SEC failed: ${e.message}`); return null; }),
    getTechStackSignals(domain).catch(e => { console.log(`[company-intel] Layer 3 failed: ${e.message}`); return []; }),
    getOrgSignals(companyName, domain, braveKey).catch(e => { console.log(`[company-intel] Layer 4 failed: ${e.message}`); return {}; }),
  ]);

  // Merge financial data (FDIC takes precedence for banks, SEC for public cos)
  const financial = fdic || sec || null;

  // ── Layer 5: Buying Committee (sequential — needs org signals) ──────────
  const buyingCommittee = await getBuyingCommittee(
    companyName, domain, industry, solutionCategory,
    orgSignals, openRouterKey, modelId
  ).catch(e => { console.log(`[company-intel] Layer 5 failed: ${e.message}`); return { roles: [], identified: [] }; });

  // ── Layer 6: Synthesis (sequential — needs all previous layers) ─────────
  const synthesis = await synthesizeDealSignals(
    companyName, emailSecurity, financial, techStack, orgSignals,
    solutionCategory, openRouterKey, modelId
  ).catch(e => { console.log(`[company-intel] Layer 6 failed: ${e.message}`); return { signals: [], complianceHooks: [], accountSummary: '', atoms: [] }; });

  const elapsed = Date.now() - startTime;
  console.log(`[company-intel] ═══ ENRICHMENT COMPLETE in ${(elapsed / 1000).toFixed(1)}s ═══`);
  console.log(`[company-intel] Email: ${emailSecurity?.provider || 'unknown'} | DMARC: ${emailSecurity?.dmarcPolicy || 'unknown'} | Greenfield: ${emailSecurity?.isGreenfield}`);
  console.log(`[company-intel] Financial: ${financial?.source || 'none'} | Signals: ${synthesis?.signals?.length || 0} | Atoms: ${synthesis?.atoms?.length || 0}`);

  return {
    // Metadata
    domain,
    companyName,
    enrichedAt: new Date().toISOString(),
    elapsedMs: elapsed,

    // Layer 1
    emailSecurity,

    // Layer 2
    financial,

    // Layer 3
    techStack,

    // Layer 4
    orgSignals,

    // Layer 5
    buyingCommittee,

    // Layer 6
    dealSignals: synthesis?.signals || [],
    complianceHooks: synthesis?.complianceHooks || [],
    accountSummary: synthesis?.accountSummary || '',

    // TDE-ready atoms — merge these into the customer atoms before pain/strategy generation
    // These are 9D-tagged and ready to drop straight into the existing atom store
    intelAtoms: synthesis?.atoms || [],

    // Convenience flags for UI
    isGreenfield: emailSecurity?.isGreenfield ?? null,
    isBankRegulated: !!fdic,
    isPubliclyTraded: !!sec,
    hasAdvancedEmailSecurity: emailSecurity?.securityLevel === 'advanced',
    criticalFindings: [
      ...(emailSecurity?.findings?.filter(f => f.severity === 'CRITICAL') || []),
      ...(financial?.regulatoryFlags?.filter(f => f.severity === 'major') || []),
    ],
  };
}

// ─── UTILITY: Extract domain from URL ────────────────────────────────────────


// ─── EXPORTS ──────────────────────────────────────────────────────────────────

module.exports = {
  enrichCompany,
  extractDomain,
  // Layer exports for testing / partial use
  getEmailSecurityPosture,
  getFDICData,
  getSECData,
  getTechStackSignals,
  getOrgSignals,
  getBuyingCommittee,
  synthesizeDealSignals,
};
