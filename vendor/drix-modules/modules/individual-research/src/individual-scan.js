// individual-scan.js — DRiX Individual Intelligence v2
// Multi-stage pipeline: treg profile lookup → Brave deep research → LLM psychographic inference
//
// REPLACES: the old "ask the LLM to remember things" approach.
// NOW: enriches with REAL data from APIs, then asks the LLM to ANALYZE real facts.
//
// Environment variables used:
//   TREG_TOKEN           — treg.to LinkedIn profile lookup (or KeyProxy via KEYPROXY_URL + KEYPROXY_TOKEN)
//   BRAVE_API_KEY        — Brave Search for deep web research (podcasts, talks, news, etc.)
//   OPENROUTER_API_KEY   — LLM for psychographic inference + brief generation
//   OPENROUTER_MODEL_ID  — Model to use (default: anthropic/claude-sonnet-4.5)

const { runOsintEnrichment } = require('./osint-enrichment');
const treg = require('./treg');

const orEp = () => require('@drix/keys').endpoint('openrouter', '/v1/chat/completions');
const OPENROUTER_MODEL_ID = process.env.OPENROUTER_MODEL_ID || 'anthropic/claude-sonnet-4.5';
const braveEp = (p = '/res/v1/web/search') => require('@drix/keys').endpoint('brave', p);
const CULTURESYNC_API_URL = process.env.CULTURESYNC_API_URL || 'https://theculturalsync.com';

// =============================================================================
// THECULTURALSYNC — CULTURAL INTELLIGENCE
// =============================================================================

/**
 * Fetch a cultural sales brief from TheCultureSync API.
 * Tries email-based country detection first; falls back to a country from the profile when there is one.
 * Returns null gracefully if the API is unreachable or the country can't be resolved.
 */
async function fetchCulturalBrief(email, profileCountry, sellerCountry = 'United States') {
  try {
    let country = null;

    // Step 1: Try email-based country detection
    if (email) {
      const emailRes = await fetch(`${CULTURESYNC_API_URL}/api/resolve/email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, fallback_country: profileCountry || null }),
        signal: AbortSignal.timeout(10000),
      });
      if (emailRes.ok) {
        const emailData = await emailRes.json();
        if (emailData.resolved) {
          country = emailData.country;
          console.log(`  ✓ CultureSync: resolved country from email → ${country} (${emailData.detection_method})`);
        }
      }
    }

    // Step 2: Fall back to a country from the profile
    if (!country && profileCountry) {
      country = profileCountry;
      console.log(`  ✓ CultureSync: using profile country → ${country}`);
    }

    if (!country) {
      console.log('  ✗ CultureSync: no country detected — skipping cultural brief');
      return null;
    }

    // Step 3: Fetch the sales brief
    const briefRes = await fetch(
      `${CULTURESYNC_API_URL}/api/sales-brief/${encodeURIComponent(country)}?seller_country=${encodeURIComponent(sellerCountry)}`,
      { signal: AbortSignal.timeout(10000) }
    );
    if (!briefRes.ok) {
      console.log(`  ✗ CultureSync: sales-brief ${briefRes.status} for ${country}`);
      return null;
    }

    const brief = await briefRes.json();
    console.log(`  ✓ CultureSync: sales brief for ${country} (${brief.baseline} baseline, ${brief.region} region)`);
    return brief;

  } catch (err) {
    console.log(`  ✗ CultureSync: ${err.message} (non-fatal — skipping cultural intel)`);
    return null;
  }
}

// =============================================================================
// PERSON VERIFICATION — verify name+title at company before researching
// =============================================================================

/**
 * Verify that a named person is who the caller says, using treg's LinkedIn search by NAME and company
 * NAME (a domain finds nobody there). The company name is the one passed in, or a guess from the domain;
 * a miss on a guessed name is "could not verify", not a mismatch.
 * Returns { verified, actual_name, actual_title, mismatch_details, confidence }
 */
async function verifyPerson({ name, title, company_url, company = null }) {
  if (!treg.configured() || !name || (!company && !company_url)) {
    return { verified: null, reason: 'Insufficient data for verification (need name + company + treg access)' };
  }
  const domain = (company_url || '').replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/.*$/, '').trim();
  const guessed = !company;
  const companyName = company || (domain ? domainToCompanyName(domain) : '');
  if (!companyName) return { verified: null, reason: 'Could not work out a company name' };

  try {
    const found = await treg.search({ name, company: companyName });
    if (found.reason === 'no_name_or_company') return { verified: null, reason: 'Need a first and last name' };
    if (found.reason === 'no_match') {
      if (guessed) return { verified: null, reason: `No LinkedIn match for "${name}" at "${companyName}" (company name was guessed from the domain)` };
      return {
        verified: false,
        mismatch: 'not_found',
        mismatch_details: `No profile for "${name}" at ${companyName}. The person may have left, or the name may be wrong.`,
        confidence: 60,
        suggestions: [],
      };
    }
    if (found.reason === 'ambiguous') {
      return { verified: null, reason: `${found.candidates.length} profiles match "${name}" at ${companyName}; not guessing`, suggestions: found.candidates };
    }
    const hit = found.candidates[0];
    const actualTitle = hit.position || '';
    const want = title ? title.toLowerCase().split(/[,\/]/)[0].trim() : '';
    if (!want || actualTitle.toLowerCase().includes(want)) {
      return { verified: true, actual_name: hit.name, actual_title: actualTitle, actual_email: null, actual_linkedin: hit.linkedin_url, confidence: 85 };
    }
    return {
      verified: false,
      mismatch: 'title_differs',
      mismatch_details: `"${hit.name}" is listed as "${actualTitle}", not "${title}".`,
      actual_name: hit.name, actual_title: actualTitle, actual_linkedin: hit.linkedin_url,
      confidence: 75,
    };
  } catch (err) {
    console.error('[verify-person] Verification failed:', err.message);
    return { verified: null, reason: `Verification error: ${err.message}` };
  }
}

/**
 * A title with no name cannot be resolved: treg looks people up by name. Say so instead of guessing.
 * Returns { found: false, reason }
 */
async function resolvePersonByTitle({ title, company_url } = {}) {
  try {
    const domain = domainFromUrl(company_url);
    const r = await treg.searchByTitle({ title, domain });
    if (!r.found) return { found: false, reason: `No match for "${title}" at ${domain || company_url} (${r.reason}).` };
    const [top, ...rest] = r.candidates;
    // One match is a resolution; several is a guess, so say so in the confidence and list the others.
    return { found: true, name: top.name, title: top.title || title, linkedin_url: top.linkedin_url, email: top.email,
      confidence: rest.length ? 55 : 80, alternatives: rest, cost_usd: r.cost_usd };
  } catch (err) {
    return { found: false, reason: `Title lookup failed: ${err.message}` };
  }
}

/**
 * Run complete individual intelligence pipeline.
 *
 * @param {Object} opts
 * @param {string} opts.linkedin_url - LinkedIn URL
 * @param {string} opts.email - Email address
 * @param {string} opts.title - Job title (hint)
 * @param {string} opts.name - Name (hint)
 * @param {string} opts.company_url - Company website URL (e.g. ndbt.com)
 * @param {string} opts.company - Company NAME as LinkedIn knows it (better than guessing it from the URL)
 * @param {number} opts.tier - 1=full, 2=quick (reserved for future)
 * @param {string} opts.solution_url - Solution being sold (for closing intel)
 */
async function scanIndividual({ linkedin_url, email, title, name, company_url, company = null, tier = 1, supplementalDocs = null, solution_url = null }) {
  const startTime = Date.now();

  // ─── STAGE 0: PERSON VERIFICATION ──────────────────────────────────────────
  // Before any research, verify the person is who the user says they are.
  let verification = null;
  const hasName = name && name.trim().length > 0;
  const hasTitle = title && title.trim().length > 0;
  const hasCompanyUrl = company_url && company_url.trim().length > 0;

  if (hasName && hasCompanyUrl) {
    // ── Named person: verify name+title at company ──
    console.log(`\n[0/6] VERIFICATION: Confirming "${name}" is "${title || 'unknown title'}" at ${company_url}...`);
    verification = await verifyPerson({ name, title, company_url, company });
    if (verification.verified === true) {
      console.log(`  ✓ VERIFIED: ${verification.actual_name}, ${verification.actual_title}`);
      // Use verified data going forward
      if (verification.actual_name) name = verification.actual_name;
      if (verification.actual_title) title = verification.actual_title;
      if (verification.actual_email && !email) email = verification.actual_email;
      if (verification.actual_linkedin && !linkedin_url) linkedin_url = verification.actual_linkedin;
    } else if (verification.verified === false) {
      console.log(`  ⚠ MISMATCH: ${verification.mismatch_details}`);
      // Don't stop — flag it and continue with best available data
    } else {
      console.log(`  ? Could not verify: ${verification.reason}`);
    }
  } else if (!hasName && hasTitle && hasCompanyUrl) {
    // ── Title only (no name): try to find the real person ──
    console.log(`\n[0/6] TITLE RESOLUTION: Finding the "${title}" at ${company_url}...`);
    const resolution = await resolvePersonByTitle({ title, company_url });
    if (resolution.found) {
      console.log(`  ✓ RESOLVED: ${resolution.name} (${resolution.title}) — ${resolution.confidence}% confidence`);
      name = resolution.name;
      title = resolution.title;
      if (resolution.email && !email) email = resolution.email;
      if (resolution.linkedin_url && !linkedin_url) linkedin_url = resolution.linkedin_url;
      verification = {
        verified: true,
        resolved_from_title: true,
        actual_name: resolution.name,
        actual_title: resolution.title,
        confidence: resolution.confidence,
        alternatives: resolution.alternatives || [],
      };
    } else {
      console.log(`  ✗ Could not resolve: ${resolution.reason}`);
      verification = {
        verified: null,
        resolved_from_title: false,
        reason: resolution.reason,
      };
    }
  }
  const linkedinSlug = linkedin_url ? (linkedin_url.match(/\/in\/([^\/\?]+)/)?.[1] || null) : null;

  // Extract domain from company_url if provided (strip protocol, www, trailing paths)
  let inputCompanyDomain = '';
  if (company_url) {
    inputCompanyDomain = company_url.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/.*$/, '').trim();
  }

  console.log(`\n${'═'.repeat(60)}`);
  console.log(`[individual-scan] STARTING PIPELINE`);
  console.log(`  LinkedIn: ${linkedin_url || 'N/A'}`);
  console.log(`  Email: ${email || 'N/A'}`);
  console.log(`  Name hint: ${name || 'N/A'}`);
  console.log(`  Title hint: ${title || 'N/A'}`);
  console.log(`  Company URL: ${company_url || 'N/A'} (domain: ${inputCompanyDomain || 'N/A'})`);
  console.log(`${'═'.repeat(60)}`);

  // ─── STAGE 1: PROFILE LOOKUP (treg) ────────────────────────────────────────
  console.log('\n[1/5] LinkedIn profile lookup (treg)...');
  let person = null;
  try {
    person = await treg.lookup({ name, company: company || (inputCompanyDomain ? domainToCompanyName(inputCompanyDomain) : ''), linkedin_url });
  } catch (err) {
    console.error('[individual-scan] treg lookup failed (non-fatal):', err.message);
  }

  let personName = name;
  let personTitle = title;
  let personCompany = '';
  const companyDomain = inputCompanyDomain;

  if (person) {
    personName = person.name || name || nameFromSlug(linkedinSlug);
    personTitle = person.title || title;
    personCompany = person.organization?.name || company || '';
    if (!linkedin_url && person.linkedin_url) linkedin_url = person.linkedin_url;
    console.log(`  ✓ Found: ${personName}, ${personTitle} @ ${personCompany}`);
  } else {
    personName = name || nameFromSlug(linkedinSlug);
    if (company) {
      personCompany = company;
    } else if (inputCompanyDomain) {
      personCompany = domainToCompanyName(inputCompanyDomain);
    } else {
      personCompany = companyFromEmail(email) || '';
    }
    console.log(`  ✗ No profile data — using hints: ${personName}, ${personCompany}`);
  }

  // ─── STAGE 1b: WORK EMAIL (treg, email only) ───────────────────────────────
  // Only when the caller gave none. A miss is free; a hit is capped by TREG_EMAIL_MAX_COST.
  let emailLookup = null;
  if (!email && (linkedin_url || (personName && companyDomain))) {
    try {
      emailLookup = await treg.findEmail({ linkedin_url, name: personName, domain: companyDomain });
      if (emailLookup.found) { email = emailLookup.email; console.log(`  ✓ Email: ${email} (${emailLookup.provider || 'treg'}, $${emailLookup.cost_usd ?? '?'})`); }
      else console.log(`  ✗ No email found (${emailLookup.reason})`);
    } catch (err) {
      console.error('[individual-scan] treg email lookup failed (non-fatal):', err.message);
    }
  }

  // ─── STAGE 2: DEEP WEB RESEARCH + OSINT + CULTURAL INTEL (PARALLEL) ────────
  // Run all four in parallel: web research, company research, OSINT, and cultural brief
  console.log('\n[2/6] Deep Research + OSINT + Cultural Intelligence (parallel)...');
  console.log('       → Individual web research (podcasts, talks, news, content)');
  console.log('       → Company research (filings, PR, earnings, strategy)');
  console.log('       → OSINT enrichment (username discovery + email intelligence)');
  console.log('       → TheCultureSync cultural sales brief');

  // treg gives no country; the cultural brief falls back to the email's country
  const profileCountry = null;

  const [webResearch, companyResearch, osintResults, culturalBrief] = await Promise.all([
    deepResearch(personName, personCompany, personTitle, companyDomain),
    deepCompanyResearch(personCompany, companyDomain),
    runOsintEnrichment({ name: personName, linkedinUrl: linkedin_url, email }).catch(err => {
      console.error('[individual-scan] OSINT enrichment failed (non-fatal):', err.message);
      return null;
    }),
    fetchCulturalBrief(email, profileCountry).catch(err => {
      console.error('[individual-scan] Cultural brief failed (non-fatal):', err.message);
      return null;
    }),
  ]);

  if (osintResults) {
    console.log(`  ✓ OSINT: ${osintResults.digitalFootprint?.accountsFound || 0} accounts, ${osintResults.emailIntelligence?.registeredOn?.length || 0} email services`);
  }

  // ─── STAGE 3: BUILD ENRICHMENT PACKAGE FOR LLM ────────────────────────────
  console.log('\n[3/6] Assembling enrichment data...');

  const enrichmentPackage = buildEnrichmentPackage({
    person,
    webResearch,
    companyResearch,
    osintResults,
    culturalBrief,
    personName,
    personTitle,
    personCompany,
    linkedin_url,
    email,
    supplementalDocs,
  });

  // ─── STAGE 4: LLM PSYCHOGRAPHIC ANALYSIS ──────────────────────────────────
  console.log('\n[4/6] LLM Psychographic Analysis...');

  if (!orEp().configured) {
    console.log('  ✗ No OPENROUTER_API_KEY — returning raw enrichment only');
    return {
      scan: { total_found: 0, accounts: [], web_results: Object.values(webResearch).reduce((s, a) => s + a.length, 0) },
      atoms: [],
      individual: { name: personName, title: personTitle, company: personCompany, linkedin_url, email },
      summary: 'LLM not configured — returning raw enrichment data.',
      pitch_angles: [],
      enrichment: enrichmentPackage,
      web_research: webResearch,
      verification: verification || null,
      pipeline_time_ms: Date.now() - startTime,
    };
  }

  try {
    const response = await fetch(orEp().url, {
      method: 'POST',
      headers: {
        ...orEp().headers,
        'Content-Type': 'application/json',
        'HTTP-Referer': process.env.APP_URL || 'http://localhost:3100',
        'X-Title': 'DRiX Individual Intelligence v2',
      },
      body: JSON.stringify({
        model: OPENROUTER_MODEL_ID,
        messages: [
          { role: 'system', content: PSYCHOGRAPHIC_PROMPT },
          { role: 'user', content: `Analyze this individual and produce a CONFIDENCE-SCORED psychographic intelligence profile. Every claim must have a confidence percentage and basis.\n\nENRICHED DATA:\n\n${JSON.stringify(enrichmentPackage, null, 2)}\n\nINSTRUCTIONS:\n1. Start with VERIFIED FACTS from the LinkedIn profile and web data. These are your foundation (85-100% confidence).\n2. Build STRONG INFERENCES from verified facts + your knowledge of the person/company/industry (70-84%).\n3. Add MODERATE INFERENCES where role + industry patterns suggest likely behaviors (50-69%).\n4. Be HONEST about SPECULATIVE claims — label them clearly (25-49%).\n5. If OSINT data is present, note the _WARNING field. Username matches are UNVERIFIED. Do not treat them as confirmed identity.\n6. Use your own knowledge FREELY but label it. If you know this company is a community bank in Texas, say so and use it.\n7. The reliability_summary at the end is MANDATORY — tell the rep what's solid and what's a guess.\n8. NEVER present an inference as a fact. A rep who walks in calibrated beats one who walks in overconfident.${enrichmentPackage.cultural_intelligence ? `\n9. CULTURAL INTELLIGENCE is available from TheCultureSync. The prospect is in ${enrichmentPackage.cultural_intelligence.target_country} (${enrichmentPackage.cultural_intelligence.cultural_baseline} baseline, ${enrichmentPackage.cultural_intelligence.region} region). Factor cultural norms into your sales_strategy: adapt pitch_angles for their communication style, adjust conversation_starters for cultural appropriateness, note phrases_to_use/avoid that respect their cultural context, and tailor meeting/negotiation advice. Include a "cultural_sales_guidance" section in your output with: country, baseline, key_adaptations (3-5 specific things to do differently), email_approach, meeting_approach, and trust_building_strategy. ${enrichmentPackage.cultural_intelligence.cross_culture_warning ? 'WARNING: ' + enrichmentPackage.cultural_intelligence.cross_culture_warning : ''}` : ''}` },
        ],
        response_format: { type: 'json_object' },
        temperature: 0.3,
        max_tokens: 32000,
      }),
      signal: AbortSignal.timeout(180000), // 3 min — large psychographic output, no rush
    });

    if (!response.ok) {
      const err = await response.text();
      throw new Error(`LLM ${response.status}: ${err.slice(0, 300)}`);
    }

    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content;
    if (!content) throw new Error('Empty LLM response');

    const cleaned = content.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    const parsed = JSON.parse(cleaned);

    const elapsed = Date.now() - startTime;
    console.log(`\n${'═'.repeat(60)}`);
    console.log(`[individual-scan] PIPELINE COMPLETE in ${(elapsed / 1000).toFixed(1)}s`);
    console.log(`  Overall confidence: ${parsed.overall_confidence || 'unknown'}`);
    console.log(`  Archetype: ${parsed.psychographic?.archetype?.toUpperCase() || 'unknown'} (${parsed.psychographic?.archetype_confidence || '?'})`);
    console.log(`  Decision style: ${parsed.psychographic?.decision_style || 'unknown'}`);
    console.log(`  Verified facts: ${(parsed.verified_facts || []).length}`);
    console.log(`  Atoms: ${(parsed.atoms || []).length}`);
    console.log(`${'═'.repeat(60)}\n`);

    return {
      scan: {
        total_found: Object.values(webResearch).reduce((s, a) => s + a.length, 0),
        accounts: [],
        web_results: Object.values(webResearch).reduce((s, a) => s + a.length, 0),
        recognized: parsed.recognized ?? true,
        confidence: parsed.overall_confidence || 'medium',
      },
      atoms: parsed.atoms || [],
      individual: parsed.individual || { name: personName, title: personTitle, company: personCompany, linkedin_url, email },
      psychographic: parsed.psychographic || null,
      summary: parsed.summary || '',
      // Confidence-scored intelligence tiers
      verified_facts: parsed.verified_facts || [],
      strong_inferences: parsed.strong_inferences || [],
      moderate_inferences: parsed.moderate_inferences || [],
      speculative: parsed.speculative || [],
      // Sales strategy (replaces flat pitch_angles/conversation_starters)
      sales_strategy: parsed.sales_strategy || null,
      key_insight: parsed.individual?.key_insight || null,
      key_insight_confidence: parsed.individual?.key_insight_confidence || null,
      opening_hook: parsed.sales_strategy?.opening_hook || null,
      conversation_starters: parsed.sales_strategy?.conversation_starters || [],
      pitch_angles: parsed.sales_strategy?.pitch_angles || [],
      phrases_to_use: parsed.sales_strategy?.phrases_to_use || [],
      phrases_to_avoid: parsed.sales_strategy?.phrases_to_avoid || [],
      objections: parsed.sales_strategy?.objections || [],
      // Company & technology
      company_situation: parsed.company_situation || null,
      technology_interests: parsed.technology_interests || [],
      digital_presence: parsed.digital_presence || null,
      // Reliability meta
      reliability_summary: parsed.reliability_summary || null,
      // Cultural intelligence from TheCultureSync
      cultural_brief: culturalBrief || null,
      cultural_sales_guidance: parsed.cultural_sales_guidance || null,
      // Raw data (for debugging / display)
      enrichment: enrichmentPackage,
      web_research: webResearch,
      company_research: companyResearch,
      osint_results: osintResults || null,
      company_url: company_url || null,
      company_domain: companyDomain || null,
      verification: verification || null,
      pipeline_time_ms: elapsed,
    };

  } catch (err) {
    console.error(`[individual-scan] LLM analysis failed:`, err.message);
    // Still return what we have from enrichment
    return {
      scan: { total_found: 0, accounts: [], web_results: Object.values(webResearch).reduce((s, a) => s + a.length, 0) },
      atoms: [],
      individual: { name: personName, title: personTitle, company: personCompany, linkedin_url, email },
      summary: `LLM analysis failed (${err.message}) — raw enrichment data available.`,
      pitch_angles: [],
      enrichment: enrichmentPackage,
      web_research: webResearch,
      osint_results: osintResults || null,
      verification: verification || null,
      pipeline_time_ms: Date.now() - startTime,
    };
  }
}

// =============================================================================
// ENRICHMENT PACKAGE BUILDER
// =============================================================================

function buildEnrichmentPackage({ person, webResearch, companyResearch, osintResults, culturalBrief, personName, personTitle, personCompany, linkedin_url, email, supplementalDocs }) {
  const pkg = {
    person: {
      name: personName,
      title: personTitle,
      company: personCompany,
      email: email || null,
      phone: null,
      linkedin_url,
      location: person?.location || null,
      headline: person?.headline || null,
      about: person?.about || null,
      photo_url: null,
    },
    certifications: person?.certifications || [],
    employment_history: [],
    education: [],
    skills: [],
    company_context: null,
    company_intelligence: null,
    web_research: {
      discovery: (webResearch.discovery || []).slice(0, 15),
      profile_pages: (webResearch.profile_pages || []).slice(0, 10),
      certifications: (webResearch.certifications || []).slice(0, 10),
      podcasts: webResearch.podcasts.slice(0, 8),
      conference_talks: webResearch.talks.slice(0, 8),
      videos: webResearch.videos.slice(0, 8),
      news_mentions: webResearch.news.slice(0, 10),
      pr_announcements: webResearch.pr.slice(0, 8),
      published_content: webResearch.content.slice(0, 8),
      awards: webResearch.awards.slice(0, 8),
      volunteer_board: webResearch.volunteer.slice(0, 8),
    },
  };

  // Employment history from the LinkedIn profile (already structured, no text parsing)
  if (person?.employment_history) {
    pkg.employment_history = person.employment_history.map(job => ({
      title: job.title || '',
      company: job.organization_name || '',
      start_date: job.start_date || '',
      end_date: job.end_date || '',
      is_current: job.current || !job.end_date,
      description: job.description || '',
    }));
  }

  // Education from the LinkedIn profile
  if (person?.education) {
    pkg.education = person.education.map(edu => ({
      school: edu.school_name || edu.school || '',
      degree: edu.degree || '',
      field: edu.field_of_study || edu.major || '',
      start_year: edu.start_date || '',
      end_year: edu.end_date || '',
    }));
  }

  // Skills
  pkg.skills = person?.skills || [];

  // Company context: the name and domain are all treg knows. Industry, size and revenue come from the
  // company research (filings, press), not from a people provider.
  if (personCompany || person?.organization) {
    pkg.company_context = { name: personCompany, website: companyDomain || '' };
  }

  // Company intelligence (LIVE research — filings, PR, earnings, strategy)
  if (companyResearch) {
    const hasData = Object.values(companyResearch).some(arr => arr.length > 0);
    if (hasData) {
      pkg.company_intelligence = {
        about_pages: (companyResearch.about || []).slice(0, 8),
        investor_relations: (companyResearch.investor_relations || []).slice(0, 5),
        sec_filings: companyResearch.sec_filings.slice(0, 8),
        recent_press_releases: companyResearch.press_releases.slice(0, 10),
        recent_news: companyResearch.news.slice(0, 10),
        earnings_financials: companyResearch.earnings.slice(0, 8),
        leadership_changes: companyResearch.leadership.slice(0, 8),
        partnerships_acquisitions: companyResearch.partnerships.slice(0, 8),
        product_launches: companyResearch.product_launches.slice(0, 8),
        hiring_signals: companyResearch.hiring_signals.slice(0, 8),
      };
    }
  }

  // OSINT digital footprint (username discovery + email intelligence)
  // ⚠️ IMPORTANT: These are UNVERIFIED username matches. A 200 HTTP response at a URL
  // like pypi.org/user/shaneharkins does NOT confirm this is the same person.
  // The LLM prompt instructs the model to treat these as low-confidence signals.
  if (osintResults?.digitalFootprint) {
    const df = osintResults.digitalFootprint;
    pkg.osint_digital_footprint = {
      _WARNING: "UNVERIFIED USERNAME MATCHES. These accounts matched a derived username but have NOT been confirmed to belong to this person. A different person with the same or similar name may own these accounts. Do NOT build core profile conclusions on this data alone.",
      accounts_found: df.accountsFound || 0,
      platforms: df.platforms || [],
      tech_presence: df.techPresence || [],
      social_presence: df.socialPresence || [],
      content_presence: df.contentPresence || [],
      business_presence: df.businessPresence || [],
      email_registrations: df.emailRegistrations || [],
      is_work_email: df.isWorkEmail,
      breach_exposure: df.breachExposure,
      github_url: df.githubUrl || null,
    };
  }
  if (osintResults?.emailIntelligence) {
    const ei = osintResults.emailIntelligence;
    pkg.osint_email_intelligence = {
      _WARNING: "Email service checks indicate this email address may be registered on these platforms, but registration alone does not confirm active use or identity.",
      registered_on: ei.registeredOn || [],
      not_found_on: ei.notFoundOn || [],
      errors: ei.errors || [],
    };
  }

  // Cultural intelligence from TheCultureSync API
  if (culturalBrief) {
    pkg.cultural_intelligence = {
      source: 'TheCultureSync API (theculturalsync.com)',
      target_country: culturalBrief.target_country,
      seller_country: culturalBrief.seller_country,
      cultural_baseline: culturalBrief.baseline,
      region: culturalBrief.region,
      dimension_guidance: culturalBrief.dimension_guidance || {},
      digital_communication: culturalBrief.digital_communication || null,
      offline_behavioral: culturalBrief.offline_behavioral || null,
      cross_culture_warning: culturalBrief.cross_culture_warning || null,
    };
  }

  // Uploaded documents (first-party intel from the sales rep)
  if (supplementalDocs && supplementalDocs.length > 0) {
    pkg.uploaded_documents = supplementalDocs.map(doc => ({
      filename: doc.filename,
      content: doc.text.slice(0, 30000), // Cap each doc at 30k chars to stay in context
      source: 'uploaded_doc',
    }));
  }

  return pkg;
}

// =============================================================================
// HELPERS
// =============================================================================

function nameFromSlug(slug) {
  if (!slug) return null;
  const cleaned = slug.replace(/-[a-f0-9]{6,}$/i, '').replace(/\d+$/, '');
  return cleaned.split(/[-_]/).filter(p => p.length > 1).map(p => p.charAt(0).toUpperCase() + p.slice(1)).join(' ');
}

function companyFromEmail(email) {
  if (!email) return null;
  const domain = email.split('@')[1];
  if (!domain) return null;
  return domainToCompanyName(domain);
}

/** Convert a domain like "ndbt.com" to a rough company name like "Ndbt" */
function domainFromUrl(u) {
  return String(u || '').replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/[\/?#].*$/, '').trim().toLowerCase();
}

function domainToCompanyName(domain) {
  if (!domain) return '';
  return domain
    .replace(/^www\./i, '')
    .replace(/\.(com|io|co|net|org|edu|gov|bank|finance|tech)$/i, '')
    .replace(/\./g, ' ')
    .split(' ')
    .map(p => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');
}

// =============================================================================
// EXPORTS
// =============================================================================

module.exports = { scanIndividual };
