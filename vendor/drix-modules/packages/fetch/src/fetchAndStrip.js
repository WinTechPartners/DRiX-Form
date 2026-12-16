// fetchAndStrip.js — the shared URL fetcher for every DRiX product.
//
// Three-tier fetch strategy, each tier falling through to the next on a miss:
//   1. DRiX-Scrape  — self-hosted (Scrapling + Camoufox). Tries a fast plain-
//      HTTP pass, auto-escalates server-side to a headless stealth browser
//      when the fast pass comes back blocked or thin (<300 chars) or non-200.
//      This is what actually defeats Cloudflare/bot-wall pages and renders
//      JS-only SPA homepages — the two most common reasons a real, live site
//      comes back with "no content to evaluate" downstream in Pitch/Recruit/
//      Leads triage. See stevewinfieldtx/DRiX-Scrape.
//   2. Firecrawl    — hosted fallback if SCRAPE_URL isn't configured (or the
//      DRiX-Scrape call itself fails) and FIRECRAWL_API_KEY is set.
//   3. Basic fetch  — plain HTTP + regex HTML-strip. Last resort; can't
//      render JS and looks like a bot to most WAFs, but never requires a key.
//
// Extracted from DRiX-Ready-Leads-v2/server.js (lines 485-611), 2026-05-30.

try { require('dotenv').config(); } catch {}

const SCRAPE_URL     = (process.env.SCRAPE_URL || '').replace(/\/+$/, '');
const SCRAPE_API_KEY = process.env.SCRAPE_API_KEY || '';
const SCRAPE_TIMEOUT_MS = parseInt(process.env.SCRAPE_TIMEOUT_MS || '50000', 10);
const FIRECRAWL_API_KEY = process.env.FIRECRAWL_API_KEY || '';

// DRiX-Scrape — self-hosted, replaces the Firecrawl subscription. One call
// covers BOTH the lite and stealth-browser attempts; the service escalates
// internally, so the caller never has to retry itself. Returns null on
// missing config / failure / thin content (caller falls back).
async function drixScrape(url) {
  if (!SCRAPE_URL) return null;
  try {
    const res = await fetch(`${SCRAPE_URL}/scrape`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(SCRAPE_API_KEY ? { 'Authorization': `Bearer ${SCRAPE_API_KEY}` } : {}),
      },
      body: JSON.stringify({ url }),
      signal: AbortSignal.timeout(SCRAPE_TIMEOUT_MS),
    });
    if (!res.ok) {
      // 422 = thin/blocked even after stealth escalation; 401 = bad key;
      // anything else = service trouble. All are misses — fall through.
      console.log(`[DRiX-Scrape] ${res.status} for ${url} — falling back`);
      return null;
    }
    const data = await res.json();
    const md = data?.markdown || '';
    if (!md || md.length < 50) {
      console.log(`[DRiX-Scrape] thin content (${md.length} chars) for ${url} — falling back`);
      return null;
    }
    console.log(`[DRiX-Scrape] Scraped ${md.length} chars from ${url} (mode=${data.mode || '?'})`);
    return { url, title: data.title || null, description: data.description || null, text: md.slice(0, 40000) };
  } catch (e) {
    console.log(`[DRiX-Scrape] ${url}: ${e.message} — falling back`);
    return null;
  }
}

// Firecrawl — JS-rendering scraper for SPAs and modern sites.
// Returns null on missing key / failure / thin content (caller falls back).
async function firecrawlScrape(url) {
  if (!FIRECRAWL_API_KEY) return null;
  try {
    const res = await fetch('https://api.firecrawl.dev/v2/scrape', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${FIRECRAWL_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ url, formats: ['markdown'], onlyMainContent: true }),
      signal: AbortSignal.timeout(25000)
    });
    if (!res.ok) {
      console.log(`[Firecrawl] ${res.status} for ${url} — falling back to basic fetch`);
      return null;
    }
    const data = await res.json();
    const md = data?.data?.markdown || data?.markdown || '';
    if (!md || md.length < 50) {
      console.log(`[Firecrawl] thin content (${md.length} chars) for ${url} — falling back`);
      return null;
    }
    const meta = data?.data?.metadata || {};
    console.log(`[Firecrawl] Scraped ${md.length} chars from ${url}`);
    return {
      url,
      title: meta.title || meta.ogTitle || null,
      description: meta.description || meta.ogDescription || null,
      text: md.slice(0, 40000)
    };
  } catch (e) {
    console.log(`[Firecrawl] ${url}: ${e.message} — falling back to basic fetch`);
    return null;
  }
}

async function fetchAndStrip(url) {
  // Tier 1: DRiX-Scrape (self-hosted, handles bot walls + JS rendering).
  const ds = await drixScrape(url);
  if (ds) return ds;
  // Tier 2: Firecrawl (hosted fallback, only if configured).
  const fc = await firecrawlScrape(url);
  if (fc) return fc;
  // Tier 3: basic fetch — last resort, no rendering, easily bot-walled.
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; DRiXBrain/1.0)',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await res.text();
    const cleaned = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/\s+/g, ' ').trim();
    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    const title = titleMatch ? titleMatch[1].trim() : null;
    const descMatch = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
    const description = descMatch ? descMatch[1].trim() : null;
    return { url, title, description, text: cleaned.slice(0, 40000) };
  } catch (e) {
    throw new Error(`Fetch ${url}: ${e.message}`);
  }
}

module.exports = { fetchAndStrip, firecrawlScrape, drixScrape };
