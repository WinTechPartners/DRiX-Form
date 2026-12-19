// tde-client.js — the Targeted Decomposition Engine.
//
// TDE is not a service DRiX Engage happens to call. It is the shared engine every
// DRiX product sits on — Leads, Recruit, Pitch and SDR are all applications on
// top of it. Using it is what makes a thing DRiX.
//
// This replaces the earlier leads-client.js, which reached the brain THROUGH
// DRiX-Leads. That made SDR depend on a sibling product; TDE is infrastructure,
// Leads is a peer. Going direct puts SDR alongside the others rather than behind
// one of them.
//
// Ported from DRiX-Leads (server.js:536-650) so the collection keys, headers and
// call shapes match exactly — the same collections, warmed by whichever product
// touched the entity first. That shared memory IS the flywheel.
//
//   GET  /collections/{id}   does the brain already know this entity?
//   POST /reconstruct/{id}   pull a rich digest of what it knows
//   POST /ingest             fire-and-forget warm, so the NEXT run hits
//
// Company lookup fails explicitly when research is unavailable. Existing saved leads remain readable.

'use strict';

const dns = require('dns').promises;
const { urlToCollectionId } = require('@drix/support/src/canonical');
const { canonicalUrl } = require('@drix/support/src/canonical');
const { normalizeProfile, profileContext } = require('./company-profile');

const TDE_BASE_URL = (process.env.TDE_BASE_URL || 'https://targeteddecomposition-production.up.railway.app').replace(/\/+$/, '');
const TDE_API_KEY  = process.env.TDE_API_KEY || '';
// Below this, a collection is too thin to be worth reconstructing — fall through
// and warm it instead. Matches Leads' TDE_MIN_ATOMS default.
const TDE_MIN_ATOMS = Number(process.env.TDE_MIN_ATOMS || 12);

function isConfigured() {
  return Boolean(TDE_API_KEY && TDE_BASE_URL);
}

async function tdeRequest(method, path, body, timeoutMs) {
  const res = await fetch(`${TDE_BASE_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-API-KEY': TDE_API_KEY },
    body: body ? JSON.stringify(body) : undefined,
    // Writes kick off decomposition work on TDE's side and can be slow.
    signal: AbortSignal.timeout(timeoutMs || (method === 'GET' ? 15000 : 90000)),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`TDE ${method} ${path} → ${res.status}: ${txt.slice(0, 200)}`);
  }
  return res.json();
}

// A typo'd domain is still a structurally valid URL, so `cathaybank.coom` and
// `arcticwolf..coom` sail through canonicalUrl and only die deep inside TDE,
// which answers 502. That reads like the engine is down when the real problem
// is one wrong character in the input. Resolve the host first and say so.
async function assertResolvable(hostname) {
  try {
    await dns.lookup(hostname);
  } catch (e) {
    const code = e && e.code;
    if (code === 'ENOTFOUND' || code === 'EAI_NONAME' || code === 'EAI_NODATA') {
      throw new Error(`"${hostname}" is not a real domain. Check the spelling of the company website and try again.`);
    }
    // Any other DNS failure (resolver timeout, no network) is our problem, not
    // a bad input. Stay out of the way and let TDE make the call.
  }
}

// Build a company's atoms and WAIT for them (bounded), so the research that asked
// for them can use them. Tried at most once per company per six hours, so a site
// that cannot be read is not hammered on every build. Never throws.
const warmTried = new Map();
async function warmAndWait(url, hintName) {
  const id = urlToCollectionId(url);
  const last = warmTried.get(id);
  if (last && Date.now() - last < 6 * 3600 * 1000) return false;
  warmTried.set(id, Date.now());
  try {
    // Atoms already built for this company (by an earlier run): nothing to ingest,
    // and ingesting again would only duplicate the source.
    const existing = await tdeRequest('GET', `/collections/${id}`).catch(() => null);
    if ((existing?.stats?.atomCount || 0) >= TDE_MIN_ATOMS) return true;
    await tdeRequest('POST', '/collections', { id, name: hintName || id, templateId: 'business' })
      .catch(e => console.log(`[tde] collection ensure for ${id}: ${e.message}`));
    await tdeRequest('POST', '/ingest', {
      collectionId: id, type: 'web', input: url, opts: hintName ? { title: hintName } : undefined,
    }, 90000);
    // The ingest is accepted in seconds but the atoms take minutes to be extracted,
    // and TDE keeps adding them well past the first dozen. Reading at 12 would hand
    // the research a thin picture of a customer a rep gets one shot at. So wait until
    // the count has stopped growing (four checks in a row, 40 seconds), up to 20
    // minutes. Speed is not the goal here, completeness is.
    //
    // Stop once there are SOME atoms and the count has stopped growing, whatever it is. Requiring
    // TDE_MIN_ATOMS here meant a small site (Arlington State Bank: 8 atoms, page unchanged so never
    // re-read) waited the full 20 minutes on every build. A thin site stays thin; waiting does not
    // help it. Capped at 3 minutes, near the 2.5 it was before.
    let last = -1, steady = 0;
    for (let i = 0; i < 18; i++) {
      const col = await tdeRequest('GET', `/collections/${id}`).catch(() => null);
      const n = col?.stats?.atomCount || 0;
      steady = n === last ? steady + 1 : 0;
      last = n;
      if (n > 0 && steady >= 4) break;
      await new Promise(r => setTimeout(r, 10000));
    }
    console.log(`[tde] built ${last} atoms for ${id} before research`);
    return true;
  } catch (e) {
    console.warn(`[tde] atom build FAILED for ${id}: ${e.message}`);
    return false;
  }
}

// This endpoint performs lookup-or-research INSIDE TDE and returns the same
// full profile on a cold run and a cache hit. SDR only consumes its contract.
const companyRequests = new Map();
// quick: someone is watching the screen, so a thin profile is taken as it is and
// the atoms are built behind it for the next run. Kept apart from the full request
// so a build never shares a quick answer.
async function getCompanyProfile(url, hintName, { quick = false } = {}) {
  if (!isConfigured()) throw new Error('TDE_API_KEY is not set — company research is unavailable');
  const target = canonicalUrl(url);
  if (!target) throw new Error('A valid company website is required');
  const host = new URL(target).hostname.replace(/^www\./, '').toLowerCase();
  const key = quick ? `quick:${host}` : host;
  if (companyRequests.has(key)) return companyRequests.get(key);
  const pending = (async () => {
    await assertResolvable(host);
    const ask = () => tdeRequest('POST', '/intel/research/company',
      { url: target, role: 'customer', ...(hintName ? { name: hintName } : {}) }, 180000);
    let out = await ask();
    // A profile with no atoms behind it is thin, and TDE keeps serving that same
    // cached profile for its whole 30 day life: nothing here ever built atoms for
    // the company, so a company asked about ten times still had none. Build them
    // now (bounded, once per company per few hours) and ask again.
    if ((Array.isArray(out.atoms) ? out.atoms.length : 0) < TDE_MIN_ATOMS) {
      if (quick) warmAsync(target, hintName);
      else if (await warmAndWait(target, hintName)) out = await ask();
    }
    const p = normalizeProfile(out.profile || {});
    if (!p.description) {
      throw new Error('The shared company research service returned no company description. Update TDE’s company profile contract and retry.');
    }
    return {
      ...p, profile: p, name: p.company_name || out.company_name || host,
      summary: profileContext(p), atoms: Array.isArray(out.atoms) ? out.atoms : [],
      research_source: out.source || 'tde',
    };
  })();
  companyRequests.set(key, pending);
  try { return await pending; } finally { companyRequests.delete(key); }
}

// Push a URL into TDE so the atoms exist next time. Uses /ingest (lightweight
// fetch + decompose), NOT /research — the research swarm is far too slow and
// expensive to sit in front of a rep. Fire-and-forget by design: a failed warm
// must never surface to the caller.
function warmAsync(url, hintName) {
  if (!isConfigured() || !url) return;
  const collectionId = urlToCollectionId(url);
  // TDE's contract is { collectionId, type, input }. This used to post
  // { url, collection_id, name }, which TDE rejects with
  // `400 collectionId(s), type, and input required` — and the .catch below
  // swallowed it, so every warm this file has ever fired was a silent no-op
  // and collections stayed under TDE_MIN_ATOMS forever. Shape copied from
  // DRiX-Leads/server.js, which posts it correctly.
  // Create the collection BEFORE ingesting. `sources` and `atoms` carry no
  // foreign key to `collections`, so ingesting into an id that has no
  // collections row happily stores atoms that GET /collections/{id} then 404s
  // on forever — reconstruct() would keep missing on an entity TDE has already
  // decomposed. DRiX-Leads has always done this create first; SDR never did.
  //
  // `id` is sent WITHOUT `url`: TDE canonicalises a domain-shaped identity to a
  // bare hostname, and passing the full URL would let it pick an id that
  // urlToCollectionId() never generates, so we would write one key and read
  // another.
  tdeRequest('POST', '/collections', {
    id: collectionId,
    name: hintName || collectionId,
    templateId: 'business',
  })
    // Already exists is the normal case, not a failure.
    .catch(e => console.log(`[tde] collection ensure for ${collectionId}: ${e.message}`))
    .then(() => tdeRequest('POST', '/ingest', {
      collectionId,
      type: 'web',
      input: url,
      opts: hintName ? { title: hintName } : undefined,
    }))
    .then(() => console.log(`[tde] warming ${collectionId}`))
    // warn, not log: a warm that fails is why the next card comes back thin.
    // tdeRequest puts the response body in the message, so a contract mismatch
    // is visible here rather than silent.
    .catch(e => console.warn(`[tde] warm FAILED for ${collectionId}: ${e.message}`));
}

/**
 * Reconstruct what the brain knows about an entity.
 *
 * @param url      the entity URL — the key, the same one every DRiX product uses
 * @param opts     { query, hintName, maxAtoms, maxWords, intent, filters }
 * @returns { collectionId, atomCount, digest, atomsUsed, confidence, gaps }
 *          or null on miss
 *
 * On a miss it warms the collection and returns null, so the next run hits.
 *
 * `atomsUsed` is the whole reason this returns an object rather than a string.
 * TDE's /reconstruct has always answered with the atom ids it actually drew on;
 * this client kept `out.output` and threw the rest away, which is why no
 * generated sentence in DRiX could ever be traced back to its evidence. Every
 * performance number the product intends to sell is computed from these ids.
 */
async function reconstruct(url, opts = {}) {
  if (!isConfigured() || !url) return null;
  const {
    query, hintName, filters,
    maxAtoms = 30, maxWords = 1500, intent = 'enrichment',
  } = opts;

  const collectionId = urlToCollectionId(url);

  let col = null;
  try {
    col = await tdeRequest('GET', `/collections/${collectionId}`);
  } catch {
    // 404 or unreachable — not in the brain yet.
    warmAsync(url, hintName);
    return null;
  }

  const atomCount = col?.stats?.atomCount || 0;
  if (atomCount < TDE_MIN_ATOMS) {
    console.log(`[tde] MISS ${collectionId}: ${atomCount} atoms (< ${TDE_MIN_ATOMS}) — warming`);
    warmAsync(url, hintName);
    return null;
  }

  let digest = '';
  let atomsUsed = [];
  let atomsText = [];
  let confidence = null;
  let gaps = [];
  try {
    const out = await tdeRequest('POST', `/reconstruct/${collectionId}`, {
      intent,
      query: query || `Complete profile of ${hintName || url}.`,
      format: 'text',
      max_atoms: maxAtoms,
      max_words: maxWords,
      ...(filters ? { filters } : {}),
    });
    digest = typeof out.output === 'string' ? out.output : JSON.stringify(out.output || {});
    // The attribution key. Normalised to plain ids: TDE has returned both bare
    // strings and {atomId, ...} objects depending on the intent, and the ledger
    // needs one shape it can index on.
    const used = Array.isArray(out.atoms_used) ? out.atoms_used : [];
    atomsUsed = used
      .map(a => (typeof a === 'string' ? a : (a && (a.atomId || a.atom_id || a.id)) || null))
      .filter(Boolean);
    // The atoms with their words, not just their ids. A claim can only be
    // traced to an atom if the writer is shown the atom's text under its id.
    atomsText = used
      .filter(a => a && typeof a === 'object' && a.text && (a.atomId || a.atom_id || a.id))
      .map(a => ({ id: a.atomId || a.atom_id || a.id, text: String(a.text), source: a.sourceUrl || null, type: a.atomType || null }));
    confidence = out.confidence ?? null;
    gaps = Array.isArray(out.gaps) ? out.gaps : [];
  } catch (e) {
    console.log(`[tde] reconstruct failed for ${collectionId}: ${e.message}`);
    return null;
  }

  if (!digest || digest.length < 200) {
    console.log(`[tde] reconstruct returned too little for ${collectionId} (${digest.length} chars)`);
    return null;
  }

  console.log(`[tde] HIT ${collectionId}: ${atomCount} atoms → ${digest.length} chars, `
    + `${atomsUsed.length} cited`);
  return { collectionId, atomCount, digest, atomsUsed, atomsText, confidence, gaps };
}

// ─── SOLUTION ────────────────────────────────────────────────────────────────

const SOLUTION_PROMPT = `You are extracting what a sales rep may TRUTHFULLY say about the solution they sell.

You are given a digest reconstructed from the DRiX engine about one solution or company.

Return ONLY valid JSON, no markdown fences, exactly this shape:
{
  "name": "<the solution or company name>",
  "summary": "<2 sentences: what it does, for whom>",
  "proof_points": ["<a specific, defensible capability or result — one per line, max 12>"],
  "competitors": ["<named competing vendor mentioned in the digest>"],
  "battlecards": [{"competitor": "<vendor>", "claim": "<a specific, TRUE differentiator against them>"}]
}

RULES:
- Every proof point must be supported by the digest. This list is the ONLY thing a
  rep is allowed to claim on a live call, and a separate agent verifies against it.
- No marketing adjectives. "24x7 SOC coverage" is a proof point; "best-in-class" is not.
- If the digest names no competitors, return empty arrays. Do not guess.`;

/**
 * The solution the rep sells, from the brain.
 *
 * @param solutionUrl  the URL — the key
 * @param callLLM      injected, per the convention used across this repo
 * @returns { name, summary, proof_points[], atoms[], competitors[], source } or {}
 */
async function getSolution(solutionUrl, callLLM) {
  if (!solutionUrl) return {};

  const r = await reconstruct(solutionUrl, {
    hintName: solutionUrl,
    query: 'What this solution does, who it is for, its differentiators, proof points, '
         + 'measurable outcomes, named competitors, and how it wins against each of them.',
    maxAtoms: 120,
    maxWords: 2000,
  });
  if (!r) return {};

  if (typeof callLLM !== 'function') {
    // Still useful without structuring — the digest can go straight into a prompt.
    return {
      name: '', summary: r.digest.slice(0, 400), proof_points: [], atoms: [],
      source: 'tde_digest', atoms_used: r.atomsUsed, fact_atoms: r.atomsText, collection: r.collectionId,
    };
  }

  let parsed;
  try {
    parsed = await callLLM(SOLUTION_PROMPT, JSON.stringify({
      collection: r.collectionId,
      atom_count: r.atomCount,
      digest: r.digest,
    }), { maxTokens: 2000, temperature: 0.2, retries: 1 });
  } catch (e) {
    console.warn(`[tde] solution structuring failed: ${e.message}`);
    return {
      name: '', summary: r.digest.slice(0, 400), proof_points: [], atoms: [],
      source: 'tde_digest', atoms_used: r.atomsUsed, fact_atoms: r.atomsText, collection: r.collectionId,
    };
  }

  const battlecards = Array.isArray(parsed?.battlecards) ? parsed.battlecards : [];
  return {
    name: parsed?.name || '',
    summary: parsed?.summary || '',
    proof_points: Array.isArray(parsed?.proof_points) ? parsed.proof_points.slice(0, 12) : [],
    competitors: Array.isArray(parsed?.competitors) ? parsed.competitors : [],
    // Shaped so plays.js's battlecard selector finds them unchanged.
    atoms: battlecards.map(b => ({ type: 'battlecard', competitor: b.competitor, claim: b.claim })),
    source: 'tde',
    collection: r.collectionId,
    atom_count: r.atomCount,
    // The atoms this solution profile was actually built from. Carried so the
    // ledger can score which evidence produces proof points reps land with.
    atoms_used: r.atomsUsed,
    // What the emails may cite: each atom's id with its own words.
    fact_atoms: r.atomsText,
  };
}

/**
 * Deeper knowledge about a prospect account, for a card build. Never called from
 * the pulse — a reconstruct costs an LLM call on TDE's side, and the pulse must
 * stay free. See pulse.js for why that invariant matters.
 */
async function getAccountDigest(domain, companyName) {
  const identity = await getCompanyProfile(domain, companyName);
  return { digest: identity.summary, profile: identity.profile, atoms: identity.atoms,
    atom_count: identity.atoms.length, collection: null };
}

/**
 * What this company has publicly said it will do, and what is dated and coming
 * for its industry.
 *
 * Two tiers, kept separate because a rep may do different things with them: the
 * company tier is quotable because they said it on the record, and the industry
 * tier is a pattern that must be asked about rather than asserted.
 *
 * Slow by design. It downloads and reads real filings, some of which are large,
 * so it runs once at build time and is stored with the rest of the card. It is
 * never on the page-load path.
 *
 * Degrades to an honest empty rather than throwing: a lead with no forward look
 * is thinner, a lead that failed to build is nothing.
 */
async function getDirection({ companyName, domain, industry, subindustry, country, region, sellerSells, sellerTopic } = {}) {
  if (!isConfigured()) return null;
  if (!companyName && !domain) return null;
  try {
    return await tdeRequest('POST', '/direction', {
      company_name: companyName || domain,
      domain: domain || null,
      industry: industry || null,
      subindustry: subindustry || null,
      country: country || null,
      region: region || null,
      // What we sell. Without it both tiers return statements useful to some
      // other seller: for a security vendor that meant tax-rate guidance and
      // branch signage rules.
      seller_sells: sellerSells || null,
      seller_topic: sellerTopic || null,
    // Reading a 10-K is minutes, not seconds.
    }, 240000);
  } catch (e) {
    console.warn(`[tde] direction lookup failed for ${domain || companyName}: ${e.message}`);
    return null;
  }
}

module.exports = {
  getDirection,
  isConfigured,
  getCompanyProfile,
  reconstruct,
  getSolution,
  getAccountDigest,
  warmAsync,
  warmAndWait,
  tdeRequest,
};
