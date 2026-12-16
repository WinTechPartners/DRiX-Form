// fit-research.js — research + cache for "where does AI fit" products (DRiX-AI).
//
// Products never research. They ask the brain what is known about a COMPANY or
// a SOLUTION, and the brain answers cache-first:
//
//   1. TDE's result cache (30-day TTL, shared by every product),
//   2. TDE: an existing collection that plainly belongs to the subject, read
//      with /reconstruct,
//   3. a fresh TDE /research run, which creates the collection and keeps
//      deep-filling in the background so the next ask knows more.
//
// Solutions also get one live web pass (OpenRouter :online) for what is
// current in AI around that product category, because TDE holds what the
// vendor says about itself, not what the market is doing this quarter.
//
// Everything fails open: a dead TDE or a failed web pass returns what the
// other source found, and { text: null } only when nothing came back at all.
// Callers say so honestly instead of pretending research happened.

'use strict';

const { callLLMText } = require('@drix/llm');
const { TDE, tde, tdeConfigured, cacheGet, cachePut } = require('@drix/tde');
const { page } = require('@drix/fetch');
const { evidenceFromAtoms } = require('./fit-evidence');

const MIN_TEXT = 200; // same floor as packages/tde results.js: thinner than this is not cached
const RESEARCH_VERSION='portfolio-evidence-v2';

const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const asText = (v) => (typeof v === 'string' ? v : JSON.stringify(v || ''));

// eset.com/us/business: one vendor can sell several products, so solution
// files are keyed by product page, not just domain.
function hostPath(url) {
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : 'https://' + url);
    return (u.hostname.toLowerCase().replace(/^www\./, '') + u.pathname.replace(/\/+$/, '')).toLowerCase();
  } catch { return ''; }
}

function domainOf(url) {
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : 'https://' + url);
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch { return ''; }
}

// "chasebank" from chasebank.com: whatever naming scheme created a collection
// for this subject, the domain root is almost certainly in its id or name.
function domainRoot(domain) {
  return squash(String(domain || '').split('.')[0]);
}

function collectionIdFor(prefix, domain) {
  return prefix + '-' + String(domain || '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
}

async function findCollection({ domain, name }) {
  // The canonical domain is the identity. Never match generic substrings such as "vendor".
  const direct=await tde('/collections/'+encodeURIComponent(domain),{timeoutMs:12000}).catch(()=>null);
  if(direct?.id&&direct.stats?.atomCount>0)return direct;
  const cols = await tde('/collections', { timeoutMs: 20000 });
  if (!Array.isArray(cols)) return null;
  const root = domainRoot(domain);
  const cname = squash(name);
  const scored = [];
  for (const c of cols) {
    const atoms = (c.stats && c.stats.atomCount) || 0;
    if (!atoms) continue; // an empty collection knows nothing
    const cid = squash(c.id);
    const cn = squash(c.name);
    if (root && (cid === 'company' + root || cid === 'solution' + root || cid === root || cn === root)) scored.push([3, c]);
    else if (domainOf(c.url||c.website||c.metadata?.url||'')===domain) scored.push([4,c]);
    else if (cid===squash(domain)||cn===squash(domain)) scored.push([4,c]);
    else if (cname && cname.length > 3 && (cid === cname || cn === cname)) scored.push([1, c]);
  }
  scored.sort((a, b) => (b[0] - a[0]) || (((b[1].stats || {}).atomCount || 0) - ((a[1].stats || {}).atomCount || 0)));
  return scored.length ? scored[0][1] : null;
}

async function reconstruct(collectionId, query, context) {
  const r = await tde(`/reconstruct/${encodeURIComponent(collectionId)}`, {
    method: 'POST',
    timeoutMs: 90000,
    body: { intent: 'custom', query, context, format: 'text', max_atoms: 20, max_words: 450 },
  });
  const text = asText(r.output);
  return text.length >= 40 ? { text, confidence: r.confidence || null } : null;
}

async function research(collectionId, url, name, timeoutMs) {
  const r = await tde(`/research/${encodeURIComponent(collectionId)}`, {
    method: 'POST',
    timeoutMs,
    body: { solutionUrl: url, solutionName: name || undefined },
  });
  const text = asText(r.enrichment || r.msip);
  return text.length >= 40 ? { text, confidence: r.confidence || null } : null;
}

// Existing collection first, fresh research second. Never throws.
async function tdeRead({ domain, url, name, prefix, query, context }) {
  if (!tdeConfigured()) return null;
  const started = Date.now();
  try {
    const found = await findCollection({ domain, name }).catch(() => null);
    if (found) {
      if(prefix==='company') {
        const [atoms,sources]=await Promise.all([tde('/atoms/'+encodeURIComponent(found.id),{timeoutMs:25000}),tde('/sources/'+encodeURIComponent(found.id),{timeoutMs:15000}).catch(()=>[])]);
        if(Array.isArray(atoms)) {
          const facts=evidenceFromAtoms(atoms,Array.isArray(sources)?sources:[]);
          if(facts.text.length>=40)return {...facts,collectionId:found.id,source:'tde-existing-atoms'};
        }
      }
      const hit = await reconstruct(found.id, query, context).catch(() => null);
      if (hit) return { ...hit, collectionId: found.id, source: 'tde-existing' };
    }
    const colId = collectionIdFor(prefix, domain);
    const left = TDE_BUDGET_MS - (Date.now() - started);
    if (left < 15000) return null;
    const fresh = await research(colId, url, name, left);
    if (fresh) return { ...fresh, collectionId: colId, source: 'tde-fresh' };
  } catch (e) {
    console.warn(`[fit-research] TDE read failed for ${domain}: ${e.message}`);
  }
  return null;
}

// ─── CACHE (lives in TDE) ───────────────────────────────────────────────────
// A miss or a TDE hiccup is just a miss: the caller researches instead.

const inflight = new Map();
function once(key, fn) {
  if (inflight.has(key)) return inflight.get(key);
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

function researchCompany(args) {
  const d = args.domain || domainOf(args.url || '');
  return once('company:' + d + (args.refresh ? ':r' : ''), () => researchCompanyNow(args));
}

function researchSolution(args) {
  const d = hostPath(args.url || '') || squash(args.name);
  return once('solution:' + d + (args.refresh ? ':r' : ''), () => researchSolutionNow(args));
}

async function researchCompanyNow({ url, domain, name, refresh = false }) {
  domain = domain || domainOf(url);
  if (!domain) throw new Error('url or domain required');
  const key = 'company:' + domain;
  if (!refresh) {
    const cached = await cacheGet('fit-company', key);
    if (cached?.researchVersion===RESEARCH_VERSION) return { ...cached, cached: true };
  }
  const hit = await tdeRead({
    domain, url: url || 'https://' + domain, name, prefix: 'company',
    query: COMPANY_QUERY,
    context: 'The reader is a channel partner planning AI services for this company. Concrete facts beat adjectives.',
  });
  const out = {
    subject: 'company', domain,
    text: hit ? hit.text : null,
    confidence: hit ? hit.confidence : null,
    collectionId: hit ? hit.collectionId : null,
    source: hit ? hit.source : 'none',
    researchVersion:RESEARCH_VERSION,evidence:hit?.evidence||[],sources:hit?.sources||[],coverage:hit?.coverage||null,
    researchedAt: new Date().toISOString(),
  };
  if (out.text && out.text.length >= MIN_TEXT) await cachePut('fit-company', key, out).catch(() => {});
  return { ...out, cached: false };
}

// ─── SOLUTION ───────────────────────────────────────────────────────────────

const SOLUTION_QUERY =
  'complete solution profile: what the product does, what it deploys and collects, what it produces, ' +
  'what it integrates with, what it hands back to humans to act on, and any AI features it already ships';

async function webPass({ name, category, url }) {
  const model = process.env.OPENROUTER_MODEL_ID || 'anthropic/claude-sonnet-4.5';
  const messages = [
    {
      role: 'system',
      content: [
        'You research, on the live web, how AI is being used around one IT product today.',
        'Report facts, not pitches. Name real features, add-ons, integrations and services where you find them.',
        'Never use em dashes or en dashes; use commas, colons or periods.',
        'Plain text, under 450 words, in four short sections:',
        'AI ALREADY IN THE PRODUCT, AI THE MARKET LAYERS ON TOP (MSPs, integrators, add-ons), ',
        'WHAT BUYERS OF THIS CATEGORY STRUGGLE WITH, RECENT CHANGES (last 12 months).',
      ].join('\n'),
    },
    { role: 'user', content: `Product: ${name}\nCategory: ${category || 'unknown'}\nProduct page: ${url || 'unknown'}` },
  ];
  try {
    return await callLLMText(messages, {
      maxTokens: 1400, temperature: 0.3, retries: 1,
      modelOverride: model.includes(':online') ? model : model + ':online',
    });
  } catch (e) {
    console.warn(`[fit-research] web pass failed for ${name}: ${e.message}`);
    return null;
  }
}

async function researchSolutionNow({ name, url, category, refresh = false }) {
  if (!name && !url) throw new Error('name or url required');
  const domain = domainOf(url || '');
  const key = 'solution:' + (hostPath(url || '') || squash(name));
  if (!refresh) {
    const cached = await cacheGet('fit-solution', key);
    if (cached?.researchVersion===RESEARCH_VERSION) return { ...cached, cached: true };
  }
  // Read the actual vendor page first. Product facts must not be replaced by an unrelated collection or a generic market essay.
  let vendorPage=null;
  try {vendorPage=await page(url);}catch(e){console.warn(`[fit-research] vendor page read failed for ${domain}: ${e.message}`);}
  if(vendorPage?.text?.length>=MIN_TEXT) {
    const out={subject:'solution',name:name||domain,domain,category:category||null,text:'VENDOR PAGE '+vendorPage.url+'\n'+vendorPage.text,
      source:'vendor-page',sources:[{url:vendorPage.url,title:name||domain}],researchedAt:new Date().toISOString(),researchVersion:RESEARCH_VERSION,
      coverage:{pagesRead:1,exhaustive:false},collectionId:null,confidence:null};
    await cachePut('fit-solution',key,out).catch(()=>{});return {...out,cached:false};
  }
  const [hit, web] = await Promise.all([
    domain
      ? tdeRead({
          domain, url, name, prefix: 'solution',
          query: SOLUTION_QUERY,
          context: 'The reader is a channel partner who resells this product and wants to add AI-driven services around it.',
        })
      : Promise.resolve(null),
    webPass({ name, category, url }),
  ]);
  const parts = [];
  if (hit) parts.push('FROM THE RESEARCH ENGINE (vendor material):\n' + hit.text);
  if (web) parts.push('FROM THE LIVE WEB (market, current):\n' + web);
  const out = {
    subject: 'solution', name: name || domain, domain, category: category || null,
    text: parts.length ? parts.join('\n\n') : null,
    confidence: hit ? hit.confidence : null,
    collectionId: hit ? hit.collectionId : null,
    source: [hit ? hit.source : null, web ? 'web' : null].filter(Boolean).join('+') || 'none',
    researchVersion:RESEARCH_VERSION,sources:hit?.sources||[],coverage:hit?.coverage||null,
    researchedAt: new Date().toISOString(),
  };
  // Web-only means TDE was slow or down this time. Do not cache that for 30
  // days: TDE keeps filling the collection, and the next ask should use it.
  const complete = Boolean(hit) || !tdeConfigured() || !domain;
  if (complete && out.text && out.text.length >= MIN_TEXT) await cachePut('fit-solution', key, out).catch(() => {});
  return { ...out, cached: false };
}

// ─── RESULT CACHE ───────────────────────────────────────────────────────────
// Products store their finished output here so a repeat ask is free. The key

module.exports = { researchCompany, researchSolution };
