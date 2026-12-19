// agent-cache.js — a 30-day archive of every agent's work, keyed by URL.
//
// Hydrating one account is five or six LLM calls, some of them 16k tokens. Doing
// that again next month for an account nothing has happened to is money set on
// fire, and doing it again for an account a SECOND rep just pasted is worse —
// the same company, researched twice, billed twice.
//
// ─── THE KEY IS THE URL, AND THE INPUTS ──────────────────────────────────────
//
// URL because that is how every DRiX product keys everything: an entity warmed
// by Leads is warm for SDR, and two reps working the same account share one
// archive rather than each paying for it.
//
// Inputs because that is what makes invalidation automatic rather than a rule
// somebody has to remember. Each entry is keyed by a hash of what the agent was
// actually given, so when the pulse notices a new job posting, the card's inputs
// change, its key changes, and it regenerates — while identity, solution and
// pain all still hit, because nothing they were given moved.
//
// Nobody has to write "if signals changed, invalidate the card". It falls out.
//
// ─── WHAT DOES NOT GET ARCHIVED ──────────────────────────────────────────────
//
// Not everything should. An agent marked `cache: false` runs every time, and the
// honest test is whether its output would be WRONG if replayed a week later
// rather than merely stale. Right now everything here passes that test, because
// everything here describes a company rather than a moment.
//
// ─── AND THE SENTINEL STILL WINS ─────────────────────────────────────────────
//
// Thirty days is the steady state, not a promise. When the Inquisitor judges that
// something material happened, it calls expire() and the next read misses. So the
// archive is cheap when nothing is happening and gets out of the way when
// something is — which is the same bargain the pulse already makes.

'use strict';

const db = require('./db');
const { canonicalHash } = require('@drix/support/src/packs');
const { canonicalUrl } = require('@drix/support/src/canonical');

const TTL_DAYS = Number(process.env.AGENT_CACHE_TTL_DAYS || 30);

/**
 * The cache key.
 *
 * canonicalHash is order- and whitespace-insensitive, so an input that is the
 * same information in a different shape still hits — which matters because
 * these inputs are LLM output being fed to the next agent, and key order is not
 * something a model holds stable.
 */
// The scheme is not identity. One rep pasting http://acme.com and another
// pasting https://acme.com are researching the same company, and letting them
// each pay for it defeats the point of a shared archive. canonicalUrl keeps the
// scheme because other callers need a real URL back; here we want an entity.
function cacheUrl(url) {
  return canonicalUrl(url).replace(/^https?:\/\//i, '');
}

function keyFor(agentId, url, inputs) {
  return `${agentId}:${cacheUrl(url)}:${canonicalHash(inputs ?? {})}`;
}

async function get(agentId, url, inputs) {
  const p = db.getPool();
  if (!p) return null;
  try {
    const r = await p.query(
      `SELECT payload, created_at FROM sdr_agent_cache
       WHERE cache_key = $1 AND expires_at > NOW()`,
      [keyFor(agentId, url, inputs)],
    );
    return r.rows[0] ? { payload: r.rows[0].payload, cached_at: r.rows[0].created_at } : null;
  } catch (err) { console.error('[agent-cache] get failed:', err.message); return null; }
}

async function put(agentId, url, inputs, payload) {
  const p = db.getPool();
  if (!p || payload === undefined) return null;
  try {
    await p.query(
      `INSERT INTO sdr_agent_cache (cache_key, agent_id, url, payload, expires_at, created_at)
       VALUES ($1,$2,$3,$4, NOW() + ($5 || ' days')::interval, NOW())
       ON CONFLICT (cache_key) DO UPDATE SET payload = EXCLUDED.payload,
         expires_at = EXCLUDED.expires_at, created_at = NOW()`,
      [keyFor(agentId, url, inputs), agentId, cacheUrl(url), payload, String(TTL_DAYS)],
    );
    return true;
  } catch (err) { console.error('[agent-cache] put failed:', err.message); return null; }
}

/**
 * TTL to zero for one URL. The Inquisitor's lever.
 *
 * @param agentIds  omit to expire everything known about this URL. Naming them
 *                  is much better: a new CISO invalidates pain, strategy and
 *                  the cadence, and says nothing whatever about the company's
 *                  identity or the solution being sold. Expiring those too would
 *                  turn one real event into a full re-hydration.
 */
async function expire(url, agentIds = null) {
  const p = db.getPool();
  if (!p) return 0;
  try {
    const r = agentIds?.length
      ? await p.query(`UPDATE sdr_agent_cache SET expires_at = NOW()
                       WHERE url = $1 AND agent_id = ANY($2::text[]) AND expires_at > NOW()`,
                      [cacheUrl(url), agentIds])
      : await p.query(`UPDATE sdr_agent_cache SET expires_at = NOW()
                       WHERE url = $1 AND expires_at > NOW()`, [cacheUrl(url)]);
    return r.rowCount || 0;
  } catch (err) { console.error('[agent-cache] expire failed:', err.message); return 0; }
}

/** Housekeeping for the cron. Expired rows are dead weight, not history. */
async function sweep() {
  const p = db.getPool();
  if (!p) return 0;
  try {
    const r = await p.query(`DELETE FROM sdr_agent_cache WHERE expires_at < NOW() - INTERVAL '2 days'`);
    return r.rowCount || 0;
  } catch (err) { console.error('[agent-cache] sweep failed:', err.message); return 0; }
}

/** What the archive is saving. Worth watching — it is the whole economic case. */
async function stats() {
  const p = db.getPool();
  if (!p) return null;
  try {
    const r = await p.query(`
      SELECT agent_id, COUNT(*)::int AS entries,
             COUNT(*) FILTER (WHERE expires_at > NOW())::int AS live,
             MIN(created_at) AS oldest
      FROM sdr_agent_cache GROUP BY agent_id ORDER BY entries DESC`);
    return { ttl_days: TTL_DAYS, by_agent: r.rows };
  } catch (err) { console.error('[agent-cache] stats failed:', err.message); return null; }
}

module.exports = { get, put, expire, sweep, stats, keyFor, cacheUrl, TTL_DAYS };
