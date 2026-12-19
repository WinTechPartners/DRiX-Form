// db.js — PostgreSQL persistence for DRiX Engage.
//
// DRiX Engage owns its own database. It does NOT share Postgres with DRiX-Leads:
// two products writing one schema couples their deploys and migrations.
//
// Consequence of that split: `run_id` is a plain nullable TEXT column here, not a
// foreign key into Leads' `runs` table. It exists so a card can be cross-linked
// to a Leads run when one happens to exist, nothing more.
//
// Every helper degrades to a no-op / empty result without DATABASE_URL so local
// development without Postgres still boots.

'use strict';

const { Pool } = require('pg');
const crypto = require('crypto');
const landing = require('@drix/landing-page/src/landing');

const DATABASE_URL = process.env.DATABASE_URL;
let pool = null;

// Managed Postgres (Railway's public proxy, Supabase, Neon) requires TLS and
// presents a certificate we cannot chain-verify, so the default is SSL-on with
// verification relaxed. But a database reached over a private network or on
// localhost usually speaks no TLS at all, and forcing it there fails the
// connection outright — the app boots, reports "database: configured", and then
// every route quietly returns empty. So: explicit sslmode wins, and the hosts
// that are private by construction are recognised.
function sslFor(url) {
  if (/[?&]sslmode=disable/i.test(url)) return false;
  if (/[?&]sslmode=(require|verify-ca|verify-full)/i.test(url)) return { rejectUnauthorized: false };
  let host = '';
  try { host = new URL(url).hostname; } catch { /* fall through to SSL-on */ }
  const private_ = host === 'localhost' || host === '127.0.0.1' || host === '::1'
    || host.endsWith('.internal') || host.endsWith('.local');
  return private_ ? false : { rejectUnauthorized: false };
}

function getPool() {
  if (!pool && DATABASE_URL) {
    pool = new Pool({
      connectionString: DATABASE_URL,
      ssl: sslFor(DATABASE_URL),
      max: 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    });
    pool.on('error', (err) => console.error('[db] Pool error:', err.message));
  }
  return pool;
}

// ─── SCHEMA ──────────────────────────────────────────────────────────────────
async function initSchema() {
  const p = getPool();
  if (!p) return;
  try {
    await p.query(`
      -- A rep's assigned book. solution_url is what they sell — it drives fit
      -- scoring and which battlecards apply.
      CREATE TABLE IF NOT EXISTS sdr_territories (
        id            TEXT PRIMARY KEY,
        rep_email     TEXT,
        name          TEXT,
        naics         TEXT[],
        regions       TEXT[],
        solution_url  TEXT,
        signal_pack   TEXT DEFAULT 'generic',  -- e.g. 'security' — selects the signal weighting
        -- What the landing page asks for, and where the button goes. Deliberately
        -- configuration and not code: a calendar link, a demo form, a phone
        -- number, whatever this vendor actually wants. No default is invented —
        -- a page with no CTA configured argues its case and does not ask, which
        -- is better than a button pointing somewhere we guessed.
        cta_label     TEXT,
        cta_url       TEXT,
        -- The subdomain this vendor's pages are served under, e.g. 'arcticwolf'
        -- for arcticwolf.itsolutionsdb.com/sdr/<slug>. Also the on switch: a
        -- territory with none gets no link in its drip at all.
        page_host     TEXT,
        created_at    TIMESTAMPTZ DEFAULT NOW(),
        updated_at    TIMESTAMPTZ DEFAULT NOW()
      );

      -- Accounts in a territory. id is deterministic ("<territory>:<domain>") so
      -- the same domain can sit in two reps' books without colliding. run_id is
      -- a loose cross-link to a DRiX-Leads run when one happens to exist — it is
      -- NOT a foreign key, because that run lives in a different database.
      CREATE TABLE IF NOT EXISTS sdr_accounts (
        id             TEXT PRIMARY KEY,
        territory_id   TEXT REFERENCES sdr_territories(id) ON DELETE CASCADE,
        domain         TEXT NOT NULL,
        company_name   TEXT,
        run_id         TEXT,  -- cross-link to a DRiX-Leads run, if one exists. No FK: separate database.
        fit_score      REAL DEFAULT 0,
        employee_count INTEGER,
        last_pulse_at  TIMESTAMPTZ,
        last_built_at  TIMESTAMPTZ,
        created_at     TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (territory_id, domain)
      );

      -- One row per (account, signal kind). changed_at is the trigger clock —
      -- it only moves when the hash actually changes, so "what changed
      -- overnight" is a plain ORDER BY.
      CREATE TABLE IF NOT EXISTS sdr_account_signals (
        account_id   TEXT REFERENCES sdr_accounts(id) ON DELETE CASCADE,
        signal_key   TEXT NOT NULL,
        signal_hash  TEXT NOT NULL,
        payload      JSONB,
        first_seen   TIMESTAMPTZ DEFAULT NOW(),
        last_seen    TIMESTAMPTZ DEFAULT NOW(),
        changed_at   TIMESTAMPTZ DEFAULT NOW(),
        PRIMARY KEY (account_id, signal_key)
      );

      -- Precomputed pre-call cards. This table is the fast path: the rep-facing
      -- read is a single primary-key lookup, never a generation.
      CREATE TABLE IF NOT EXISTS sdr_cards (
        account_id  TEXT PRIMARY KEY REFERENCES sdr_accounts(id) ON DELETE CASCADE,
        card        JSONB,
        qc          JSONB,
        qc_pass     BOOLEAN,
        built_at    TIMESTAMPTZ DEFAULT NOW()
      );

      -- What actually happened on the call. This is the pilot's instrument for
      -- finding where conversion is lost — keep it light enough to get filled in.
      CREATE TABLE IF NOT EXISTS sdr_dispositions (
        id          SERIAL PRIMARY KEY,
        account_id  TEXT REFERENCES sdr_accounts(id) ON DELETE CASCADE,
        rep_email   TEXT,
        outcome     TEXT NOT NULL,
        objection   TEXT,
        notes       TEXT,
        created_at  TIMESTAMPTZ DEFAULT NOW()
      );

      -- ─── WHAT EACH MODEL CALL COST ───────────────────────────────────────
      --
      -- The per company figure was estimated by assuming output filled 55% of
      -- its cap. That assumption was doing most of the work in a number people
      -- would change models over, so this records what was actually billed.
      --
      -- cost_source says whether the figure came from OpenRouter or from our
      -- own price table. They are different claims and a report that blurs them
      -- is the kind of number that gets quoted and then cannot be defended.
      CREATE TABLE IF NOT EXISTS sdr_llm_usage (
        id                SERIAL PRIMARY KEY,
        account_id        TEXT,
        label             TEXT,
        model             TEXT,
        prompt_tokens     INTEGER,
        completion_tokens INTEGER,
        cost_usd          NUMERIC(12, 6),
        cost_source       TEXT,
        ms                INTEGER,
        created_at        TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_sdr_usage_acc   ON sdr_llm_usage(account_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_sdr_usage_label ON sdr_llm_usage(label, created_at DESC);

      -- ─── PRACTICE ────────────────────────────────────────────────────────
      --
      -- Sparring results, kept in their OWN table rather than mixed into the
      -- objection observations. Practice outcomes are not call outcomes: a rep
      -- who drills the same objection twelve times would otherwise flood the
      -- library with evidence that nothing real happened, and every number the
      -- product sells would be computed over rehearsals.
      --
      -- Still recorded, because what a rep repeatedly fails at is the single
      -- most useful coaching signal in the system.
      CREATE TABLE IF NOT EXISTS sdr_practice (
        id          SERIAL PRIMARY KEY,
        account_id  TEXT REFERENCES sdr_accounts(id) ON DELETE CASCADE,
        rep_email   TEXT,
        drill       TEXT NOT NULL,          -- question | objection | strategy | pitch
        subject     TEXT,                   -- what was practised, in words
        subject_id  TEXT,                   -- the objection or strategy id, when there is one
        difficulty  TEXT,
        buyer_said  TEXT,
        rep_said    TEXT,
        passed      INTEGER,
        out_of      INTEGER,
        criteria    JSONB DEFAULT '[]',
        graded_by   TEXT,
        created_at  TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_sdr_practice_rep ON sdr_practice(rep_email, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_sdr_practice_acc ON sdr_practice(account_id, created_at DESC);

      -- ─── WHO THE REP ALREADY KNOWS ───────────────────────────────────────
      --
      -- A rep walking into an account almost never arrives cold, and the
      -- product had nowhere to say so. Two different things are recorded here
      -- and they must not be confused:
      --
      --   meeting  the person this call or meeting is actually with. Optional,
      --            because plenty of dials have no name attached yet.
      --   known    anyone else at the company the rep has a relationship with.
      --            A CEO the rep knows is not a target, it is LEVERAGE, and the
      --            useful question is how that relationship supports the play
      --            being run at the person they are actually meeting.
      --
      -- Stored per rep, not per account: two reps working the same company know
      -- different people, and merging them would invent relationships nobody
      -- has.
      CREATE TABLE IF NOT EXISTS sdr_relationships (
        id          SERIAL PRIMARY KEY,
        account_id  TEXT REFERENCES sdr_accounts(id) ON DELETE CASCADE,
        rep_email   TEXT,
        kind        TEXT NOT NULL DEFAULT 'known',   -- meeting | known
        person_name TEXT,
        role        TEXT,
        strength    TEXT,                            -- know_well | met_once | warm_intro
        notes       TEXT,
        created_at  TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_sdr_rel_account ON sdr_relationships(account_id, created_at DESC);

      -- ─── THE OBJECTION LIBRARY ───────────────────────────────────────────
      --
      -- objection-db.js has held the scoring for this since it was written and
      -- had no table under it, so every observation the Push Back Box sent was
      -- discarded. This is the storage that closes the loop.
      --
      -- The id is derived from the objection TEXT, never from its position in a
      -- generated list. Cards are rebuilt on the cron; an id like obj_0 would
      -- rebind yesterday's observations to a different objection tomorrow, and
      -- the numbers would look fine while meaning nothing.
      CREATE TABLE IF NOT EXISTS sdr_objections (
        id          TEXT PRIMARY KEY,
        account_id  TEXT REFERENCES sdr_accounts(id) ON DELETE CASCADE,
        canonical   TEXT NOT NULL,
        -- Every paraphrase a rep has typed for this objection. Fuzzy matching
        -- gets better the more of them there are, which is why an exact repeat
        -- is still worth storing.
        variants    TEXT[] DEFAULT '{}',
        source      TEXT DEFAULT 'generated',   -- generated | harvested | rep
        prior       REAL DEFAULT 0.3,
        created_at  TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS sdr_counters (
        id              TEXT PRIMARY KEY,
        objection_id    TEXT REFERENCES sdr_objections(id) ON DELETE CASCADE,
        text            TEXT NOT NULL,
        -- Bullet points, which is what a rep actually uses on a call. The text
        -- column stays as the joined form for logs and prompts; nothing reads
        -- it back to a rep. No backticks in here: this whole schema is inside
        -- a template literal and one would end it.
        points          JSONB DEFAULT '[]',
        -- A human's standing decision, which short-circuits the arithmetic in
        -- both directions. Compliance wording is pinned; something that made a
        -- customer angry is retired and must never return as an exploration.
        override        TEXT,                   -- pinned | retired | null
        override_by     TEXT,
        override_reason TEXT,
        created_at      TIMESTAMPTZ DEFAULT NOW()
      );

      -- One row per time a rep heard something and we offered an answer.
      -- outcome and adherence arrive LATER, from the transcript: the box knows
      -- what was said and what we served, never how the prospect reacted.
      CREATE TABLE IF NOT EXISTS sdr_objection_observations (
        id          SERIAL PRIMARY KEY,
        account_id  TEXT REFERENCES sdr_accounts(id) ON DELETE CASCADE,
        rep_email   TEXT,
        objection_id TEXT REFERENCES sdr_objections(id) ON DELETE CASCADE,
        counter_id  TEXT,
        heard       TEXT,
        served_as   TEXT,                       -- champion | challenger
        outcome     TEXT,
        adherence   TEXT,
        labeller    TEXT,
        override    TEXT,
        heard_at    TIMESTAMPTZ DEFAULT NOW(),
        labelled_at TIMESTAMPTZ
      );
      CREATE INDEX IF NOT EXISTS idx_sdr_obj_account ON sdr_objections(account_id);
      CREATE INDEX IF NOT EXISTS idx_sdr_ctr_obj     ON sdr_counters(objection_id);
      CREATE INDEX IF NOT EXISTS idx_sdr_obs_obj     ON sdr_objection_observations(objection_id, heard_at DESC);
      CREATE INDEX IF NOT EXISTS idx_sdr_obs_ctr     ON sdr_objection_observations(counter_id);
      CREATE INDEX IF NOT EXISTS idx_sdr_obs_open    ON sdr_objection_observations(heard_at DESC) WHERE outcome IS NULL;

      -- ─── OPPORTUNITIES ───────────────────────────────────────────────────
      --
      -- An account is not a deal. Two plays can run at one company and one of
      -- them can win, so an outcome has nowhere honest to live on an account
      -- row. This is that missing object, and it is the only place the product
      -- can ever learn from: sdr_dispositions records what happened on a DIAL,
      -- which stops at "meeting booked" and can never answer whether the play
      -- was any good.
      --
      -- strategy_id is why this table exists. Every opportunity was pursued
      -- with a chosen play, anchored on a persona and a pain, built from atoms.
      -- Without it an outcome is a number with nothing attached and the loop
      -- never closes.
      CREATE TABLE IF NOT EXISTS sdr_opportunities (
        id            SERIAL PRIMARY KEY,
        account_id    TEXT REFERENCES sdr_accounts(id) ON DELETE CASCADE,
        rep_email     TEXT,
        -- The play. Which of the five strategies this was pursued with, and the
        -- persona and pain it was anchored on, denormalised on purpose: the
        -- cadence blob is rebuilt on every run and would silently rewrite the
        -- history of why a deal was won.
        strategy_id   TEXT,
        strategy_title TEXT,
        target_persona TEXT,
        pain_anchor   TEXT,
        pain_tier     TEXT,
        strategy_force TEXT,
        opportunity_score INTEGER,
        opened_at     TIMESTAMPTZ DEFAULT NOW(),
        closed_at     TIMESTAMPTZ,
        stage_reached TEXT,
        outcome       TEXT,
        competitor    TEXT,
        notes         TEXT,
        created_at    TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_sdr_opp_account ON sdr_opportunities(account_id, opened_at DESC);
      CREATE INDEX IF NOT EXISTS idx_sdr_opp_outcome ON sdr_opportunities(outcome) WHERE outcome IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_sdr_opp_open    ON sdr_opportunities(opened_at) WHERE outcome IS NULL;

      -- The cadence: pain, questions, drip, LinkedIn and call touches for one
      -- account. Generated at BUILD time because discovery intel is a 16k-token
      -- generation, and read on page load because the lead page's whole promise
      -- is that no panel ever waits.
      CREATE TABLE IF NOT EXISTS sdr_cadences (
        account_id    TEXT PRIMARY KEY REFERENCES sdr_accounts(id) ON DELETE CASCADE,
        cadence       JSONB,
        degraded      BOOLEAN DEFAULT FALSE,
        built_at      TIMESTAMPTZ DEFAULT NOW()
      );

      -- Every agent's work, archived by URL for AGENT_CACHE_TTL_DAYS. Keyed on
      -- a hash of the agent's INPUTS, so a changed dependency invalidates
      -- everything downstream without anyone writing a rule for it. Shared
      -- across territories on purpose: two reps working the same company should
      -- not each pay to research it.
      CREATE TABLE IF NOT EXISTS sdr_agent_cache (
        cache_key   TEXT PRIMARY KEY,
        agent_id    TEXT NOT NULL,
        url         TEXT NOT NULL,
        payload     JSONB,
        expires_at  TIMESTAMPTZ NOT NULL,
        created_at  TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_sdr_agent_cache_url ON sdr_agent_cache(url, agent_id);
      CREATE INDEX IF NOT EXISTS idx_sdr_agent_cache_exp ON sdr_agent_cache(expires_at);

      -- Indexes for common queries
      -- Every Inquisitor decision, so the flip budget is auditable. Without it
      -- you cannot distinguish a real event storm from a drifting classifier.
      CREATE TABLE IF NOT EXISTS sdr_inquisitions (
        id                  SERIAL PRIMARY KEY,
        account_id          TEXT REFERENCES sdr_accounts(id) ON DELETE CASCADE,
        material            BOOLEAN,
        urgency             TEXT,
        signals_invalidated TEXT[],
        reason              TEXT,
        flipped             BOOLEAN,
        created_at          TIMESTAMPTZ DEFAULT NOW()
      );

      -- ─── THE PROSPECT-FACING PAGE ────────────────────────────────────────
      --
      -- The page CONTENT is not stored here. It lives in the cadence blob, at
      -- cadence -> 'landing', built in the same pass as the drip it
      -- belongs to, because a second copy in a second table is a copy that
      -- drifts: rebuild the cadence, forget to rewrite the other table, and the
      -- page argues a strategy the emails abandoned. There is exactly one page
      -- per account for the same reason there is one drip — all five emails
      -- anchor on a single chosen strategy, so there is one argument to make.
      --
      -- One slug per RECIPIENT, all pointing at that one page. Minting a slug is
      -- free; generating a page is not. This is what makes a visit attributable
      -- to a person rather than to a company.
      --
      -- A slug is IMMUTABLE once it exists. It ships inside an email that is
      -- already in someone's inbox, and renaming it breaks a link we cannot
      -- reach to fix. Same rule the Salesforce briefs run under, learned there.
      CREATE TABLE IF NOT EXISTS sdr_landing_slugs (
        slug             TEXT PRIMARY KEY,
        account_id       TEXT REFERENCES sdr_accounts(id) ON DELETE CASCADE,
        recipient_name   TEXT,
        recipient_title  TEXT,
        recipient_email  TEXT,
        created_at       TIMESTAMPTZ DEFAULT NOW()
      );

      -- Section engagement, one row per browsing SESSION, not per beacon.
      --
      -- The tracker sends more than once: on a CTA click, whenever the tab is
      -- hidden, and finally on pagehide. Every send carries the running totals
      -- for the whole session, so these are restatements of one number and not
      -- increments of it. Summing them would triple-count a reader who clicked.
      -- Hence the unique key and the overwrite.
      CREATE TABLE IF NOT EXISTS sdr_page_visits (
        id           SERIAL PRIMARY KEY,
        slug         TEXT REFERENCES sdr_landing_slugs(slug) ON DELETE CASCADE,
        account_id   TEXT REFERENCES sdr_accounts(id) ON DELETE CASCADE,
        session_id   TEXT NOT NULL,
        visit_no     INTEGER,
        dwell        JSONB,      -- { role: seconds }
        seen         TEXT[],     -- roles that entered the viewport at all
        clicks       JSONB,
        top_section  TEXT,
        total_s      INTEGER,
        referrer     TEXT,
        screen_w     INTEGER,
        first_seen   TIMESTAMPTZ DEFAULT NOW(),
        updated_at   TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (slug, session_id)
      );

      CREATE INDEX IF NOT EXISTS idx_sdr_visits_account ON sdr_page_visits(account_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_sdr_slugs_account   ON sdr_landing_slugs(account_id);
      CREATE INDEX IF NOT EXISTS idx_sdr_inq_account   ON sdr_inquisitions(account_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_sdr_accounts_terr   ON sdr_accounts(territory_id);
      CREATE INDEX IF NOT EXISTS idx_sdr_accounts_pulse  ON sdr_accounts(last_pulse_at NULLS FIRST);
      CREATE INDEX IF NOT EXISTS idx_sdr_signals_changed ON sdr_account_signals(account_id, changed_at DESC);
      CREATE INDEX IF NOT EXISTS idx_sdr_disp_account    ON sdr_dispositions(account_id, created_at DESC);

      -- A prospect answered one touch and a meeting is on. The row keeps what
      -- they answered (the touch and their words) beside the two preps written
      -- from it, because a prep read without the reply it answers is generic.
      -- share_slug is the vendor brief's public address and its only access
      -- control, minted the same way as the landing page slugs.
      CREATE TABLE IF NOT EXISTS sdr_meetings (
        id            TEXT PRIMARY KEY,
        account_id    TEXT REFERENCES sdr_accounts(id) ON DELETE CASCADE,
        rep_email     TEXT,
        status        TEXT NOT NULL DEFAULT 'building',
        error         TEXT,
        touch         JSONB,
        reply_text    TEXT,
        meeting_at    TEXT,
        attendees     TEXT,
        angle         TEXT,
        topic         TEXT,
        rep_prep      JSONB,
        vendor_brief  JSONB,
        share_slug    TEXT UNIQUE,
        created_at    TIMESTAMPTZ DEFAULT NOW(),
        updated_at    TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_sdr_meetings_account ON sdr_meetings(account_id, created_at DESC);

      -- One row per response: what content earned engagement, from whom, for
      -- what. Denormalised on purpose so an analysis never depends on a cadence
      -- blob that a later rebuild rewrites. This is the numerator of every
      -- effectiveness number; sends are the denominator (see engagement.js).
      CREATE TABLE IF NOT EXISTS sdr_engagements (
        id                SERIAL PRIMARY KEY,
        meeting_id        TEXT,
        account_id        TEXT REFERENCES sdr_accounts(id) ON DELETE CASCADE,
        territory_id      TEXT,
        rep_email         TEXT,
        angle             TEXT,
        solution_url      TEXT,
        solution_name     TEXT,
        solution_category TEXT,
        industry          TEXT,
        subindustry       TEXT,
        employee_count    INTEGER,
        employee_band     TEXT,
        country           TEXT,
        region            TEXT,
        contact_title     TEXT,
        contact_function  TEXT,
        contact_seniority TEXT,
        track             TEXT,
        touch_kind        TEXT,
        touch_step        INTEGER,
        touch_day         TEXT,
        touch_subject     TEXT,
        touch_body        TEXT,
        strategy_id       TEXT,
        strategy_title    TEXT,
        target_persona    TEXT,
        pain_anchor       TEXT,
        pain_tier         TEXT,
        strategy_force    TEXT,
        drip_source       TEXT,
        topic             TEXT,
        reply_given       BOOLEAN,
        reply_signal      TEXT,
        days_since_build  INTEGER,
        created_at        TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_sdr_engagements_created ON sdr_engagements(created_at DESC);

      -- CREATE TABLE IF NOT EXISTS does nothing to a table that already exists,
      -- so a live database never sees the three columns added above. These are
      -- for it. Harmless on a fresh one.
      ALTER TABLE sdr_territories ADD COLUMN IF NOT EXISTS cta_label TEXT;
      ALTER TABLE sdr_territories ADD COLUMN IF NOT EXISTS cta_url   TEXT;
      ALTER TABLE sdr_territories ADD COLUMN IF NOT EXISTS page_host TEXT;
      ALTER TABLE sdr_territories ADD COLUMN IF NOT EXISTS angle     TEXT;
      ALTER TABLE sdr_accounts ADD COLUMN IF NOT EXISTS employee_count INTEGER;

      -- Objection counters gained talking-point bullets after the original
      -- production schema was created. Keep existing Railway databases
      -- compatible with the current upsert path; fresh databases get this
      -- column from CREATE TABLE above.
      ALTER TABLE sdr_counters ADD COLUMN IF NOT EXISTS points JSONB DEFAULT '[]';
    `);
    console.log('[db] SDR schema initialized');
  } catch (err) {
    console.error('[db] Schema init failed:', err.message);
  }
}

// ─── HELPERS ─────────────────────────────────────────────────────────────────
// Every helper degrades to a no-op / empty result without DATABASE_URL, so local
// development without Postgres still boots.

function sdrAccountId(territoryId, domain) {
  return `${territoryId}:${String(domain || '').toLowerCase()}`;
}

async function saveTerritory({ id, rep_email, name, naics, regions, solution_url, signal_pack,
  cta_label, cta_url, page_host, angle }) {
  const p = getPool();
  if (!p) return null;
  try {
    // The three page columns COALESCE rather than overwrite. Every existing
    // caller of this function predates them and passes none, so a plain
    // EXCLUDED assignment would wipe a configured CTA on the next territory
    // save — from code that has no idea the CTA exists. The cost is that a CTA
    // cannot be cleared through here, only changed; clearing one is a direct
    // UPDATE and a rarer thing to want than not losing it by accident.
    const r = await p.query(`
      INSERT INTO sdr_territories (id, rep_email, name, naics, regions, solution_url, signal_pack,
                                   cta_label, cta_url, page_host, angle, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW())
      ON CONFLICT (id) DO UPDATE SET rep_email = EXCLUDED.rep_email, name = EXCLUDED.name,
        naics = EXCLUDED.naics, regions = EXCLUDED.regions, solution_url = EXCLUDED.solution_url,
        signal_pack = EXCLUDED.signal_pack,
        cta_label = COALESCE(EXCLUDED.cta_label, sdr_territories.cta_label),
        cta_url   = COALESCE(EXCLUDED.cta_url,   sdr_territories.cta_url),
        page_host = COALESCE(EXCLUDED.page_host, sdr_territories.page_host),
        angle     = COALESCE(EXCLUDED.angle,     sdr_territories.angle),
        updated_at = NOW()
      RETURNING *
    `, [id, rep_email || null, name || null, naics || [], regions || [], solution_url || null,
      signal_pack || 'generic', cta_label || null, cta_url || null, page_host || null, angle || null]);
    return r.rows[0] || null;
  } catch (err) { console.error('[db] saveTerritory failed:', err.message); return null; }
}

async function getTerritory(id) {
  const p = getPool();
  if (!p) return null;
  try {
    const r = await p.query(`SELECT * FROM sdr_territories WHERE id = $1`, [id]);
    return r.rows[0] || null;
  } catch (err) { console.error('[db] getTerritory failed:', err.message); return null; }
}

// Everything a signed-in rep owns. This is the first query the app makes after
// login: no territory means show the setup form, one or more means show the
// queue. Counts come along because "0 accounts" is a state the rep needs shown
// rather than left to discover by clicking into an empty list.
async function getTerritoriesFor(repEmail) {
  const p = getPool();
  if (!p || !repEmail) return [];
  try {
    const r = await p.query(`
      SELECT t.*,
             COUNT(DISTINCT a.id)::int AS account_count,
             COUNT(DISTINCT c.account_id)::int AS card_count
      FROM sdr_territories t
      LEFT JOIN sdr_accounts a ON a.territory_id = t.id
      LEFT JOIN sdr_cards c ON c.account_id = a.id
      WHERE LOWER(t.rep_email) = LOWER($1)
      GROUP BY t.id
      ORDER BY t.updated_at DESC
    `, [repEmail]);
    return r.rows;
  } catch (err) { console.error('[db] getTerritoriesFor failed:', err.message); return []; }
}

// Bulk upsert. Existing accounts keep their pulse/build timestamps so re-running
// a territory definition never resets the trigger clock.
async function upsertAccounts(territoryId, accounts = []) {
  const p = getPool();
  if (!p || !accounts.length) return 0;
  try {
    const values = [];
    const params = [];
    accounts.forEach((a, i) => {
      const b = i * 6;
      values.push(`($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6})`);
      params.push(sdrAccountId(territoryId, a.domain), territoryId,
        String(a.domain || '').toLowerCase(), a.company_name || null, a.fit_score || 0,
        Number.isFinite(Number(a.employee_count)) && Number(a.employee_count) > 0 ? Number(a.employee_count) : null);
    });
    const r = await p.query(`
      INSERT INTO sdr_accounts (id, territory_id, domain, company_name, fit_score, employee_count)
      VALUES ${values.join(',')}
      ON CONFLICT (id) DO UPDATE SET company_name = COALESCE(EXCLUDED.company_name, sdr_accounts.company_name),
        fit_score = GREATEST(EXCLUDED.fit_score, sdr_accounts.fit_score),
        employee_count = COALESCE(EXCLUDED.employee_count, sdr_accounts.employee_count)
    `, params);
    return r.rowCount || 0;
  } catch (err) { console.error('[db] upsertAccounts failed:', err.message); return 0; }
}

async function getAccount(accountId) {
  const p = getPool();
  if (!p) return null;
  try {
    const r = await p.query(`SELECT * FROM sdr_accounts WHERE id = $1`, [accountId]);
    return r.rows[0] || null;
  } catch (err) { console.error('[db] getAccount failed:', err.message); return null; }
}

// Refresh qualification after TDE has supplied company evidence. This is kept
// separate from the territory upsert so a new research pass can lower a stale
// score as well as raise it.
async function updateAccountFit(accountId, fitScore, employeeCount = null) {
  const p = getPool();
  if (!p || !accountId || !Number.isFinite(Number(fitScore))) return false;
  try {
    const r = await p.query(`
      UPDATE sdr_accounts
         SET fit_score = $2,
             employee_count = COALESCE($3, employee_count)
       WHERE id = $1
    `, [accountId, Number(fitScore), Number.isFinite(Number(employeeCount)) && Number(employeeCount) > 0 ? Number(employeeCount) : null]);
    return r.rowCount === 1;
  } catch (err) { console.error('[db] updateAccountFit failed:', err.message); return false; }
}

// Accounts due for a pulse: never pulsed first, then stalest. This is what the
// cron walks, so it is bounded by `limit` rather than scanning the territory.
async function getAccountsDueForPulse(territoryId, limit = 50, staleHours = 20) {
  const p = getPool();
  if (!p) return [];
  try {
    const r = await p.query(`
      SELECT * FROM sdr_accounts
      WHERE ($1::text IS NULL OR territory_id = $1)
        AND (last_pulse_at IS NULL OR last_pulse_at < NOW() - ($2 || ' hours')::interval)
      ORDER BY last_pulse_at ASC NULLS FIRST
      LIMIT $3
    `, [territoryId || null, String(staleHours), limit]);
    return r.rows;
  } catch (err) { console.error('[db] getAccountsDueForPulse failed:', err.message); return []; }
}

async function markAccountPulsed(accountId) {
  const p = getPool();
  if (!p) return;
  try { await p.query(`UPDATE sdr_accounts SET last_pulse_at = NOW() WHERE id = $1`, [accountId]); }
  catch (err) { console.error('[db] markAccountPulsed failed:', err.message); }
}

// Upsert one signal and report whether it actually changed. changed_at only
// advances on a real hash change — that is the trigger clock the queue sorts on.
async function upsertSignal(accountId, signalKey, signalHash, payload) {
  const p = getPool();
  if (!p) return { changed: false, isNew: false };
  try {
    const r = await p.query(`
      INSERT INTO sdr_account_signals (account_id, signal_key, signal_hash, payload)
      VALUES ($1,$2,$3,$4)
      ON CONFLICT (account_id, signal_key) DO UPDATE SET
        last_seen   = NOW(),
        signal_hash = EXCLUDED.signal_hash,
        payload     = EXCLUDED.payload,
        changed_at  = CASE WHEN sdr_account_signals.signal_hash IS DISTINCT FROM EXCLUDED.signal_hash
                           THEN NOW() ELSE sdr_account_signals.changed_at END
      RETURNING (xmax = 0) AS is_new, (changed_at = NOW()) AS just_changed, changed_at, first_seen
    `, [accountId, signalKey, signalHash, JSON.stringify(payload || {})]);
    const row = r.rows[0] || {};
    const isNew = !!row.is_new;
    // changed_at is only set to NOW() when the hash actually differs, so comparing
    // it against this transaction's NOW() answers "did it change?" exactly. Both
    // values come from the database clock, so app/DB clock skew cannot affect it —
    // a wall-clock window here would produce phantom triggers and spam the rep.
    const changed = isNew || !!row.just_changed;
    return { changed, isNew, changedAt: row.changed_at || null };
  } catch (err) { console.error('[db] upsertSignal failed:', err.message); return { changed: false, isNew: false }; }
}

async function getSignals(accountId) {
  const p = getPool();
  if (!p) return [];
  try {
    const r = await p.query(
      `SELECT * FROM sdr_account_signals WHERE account_id = $1 ORDER BY changed_at DESC`, [accountId]);
    return r.rows;
  } catch (err) { console.error('[db] getSignals failed:', err.message); return []; }
}

async function saveCard(accountId, card, qc) {
  const p = getPool();
  if (!p) return;
  try {
    await p.query(`
      INSERT INTO sdr_cards (account_id, card, qc, qc_pass, built_at) VALUES ($1,$2,$3,$4,NOW())
      ON CONFLICT (account_id) DO UPDATE SET card = EXCLUDED.card, qc = EXCLUDED.qc,
        qc_pass = EXCLUDED.qc_pass, built_at = NOW()
    `, [accountId, JSON.stringify(card || {}), JSON.stringify(qc || null), qc ? !!qc.pass : null]);
    await p.query(`UPDATE sdr_accounts SET last_built_at = NOW() WHERE id = $1`, [accountId]);
  } catch (err) { console.error('[db] saveCard failed:', err.message); }
}

async function getCard(accountId) {
  const p = getPool();
  if (!p) return null;
  try {
    const r = await p.query(`SELECT * FROM sdr_cards WHERE account_id = $1`, [accountId]);
    return r.rows[0] || null;
  } catch (err) { console.error('[db] getCard failed:', err.message); return null; }
}

// The queue.
//
// Score = fit + (trigger freshness WEIGHTED BY fit) + engagement - call cooldown.
//
// The weighting matters: a fresh trigger on an account outside the ICP is not a
// reason to call. Adding the trigger bonus flat let an 80-employee company —
// below the ICP floor, scored 0.05 — rank alongside a perfect-fit account purely
// because both had recent signals, which would burn a rep's dials. Multiplying
// the trigger bonus by fit means a disqualified account cannot ride freshness up
// the queue, while a strong-fit account with a fresh trigger still dominates.
//
// minFit filters out accounts below a fit threshold entirely.
//
// NOT included here, deliberately: DRiX-Leads' landing-page engagement signal
// (lead_pages / lead_page_events). Those tables live in the Leads database and
// this product has its own, so the join is gone rather than silently failing.
// It only ever fired for accounts that already had a Leads run. If it proves
// worth having, fetch it over the Leads API and fold it in as a separate term —
// unweighted by fit, because someone who actually clicked is showing real intent
// whatever our headcount estimate says.
async function getSdrQueue(territoryId, limit = 50, minFit = 0, repEmail = null) {
  const p = getPool();
  if (!p) return [];
  try {
    const r = await p.query(`
      SELECT a.id AS account_id, a.domain, a.company_name, a.fit_score,
             a.last_pulse_at, a.last_built_at, a.run_id,
             s.last_change, s.changed_keys,
             c.card IS NOT NULL AS has_card, c.qc_pass, c.built_at AS card_built_at,
             d.last_call, COALESCE(d.call_count, 0)::int AS call_count,
             -- What TDE found, for the account cards. Picked out of the cadence
             -- blob in SQL so the list stays one read and the blob never ships.
             t.angle,
             cad.cadence->'profile'->>'industry'          AS industry,
             cad.cadence->'profile'->>'subindustry'       AS subindustry,
             cad.cadence->'profile'->>'employee_estimate' AS employee_estimate,
             cad.cadence->'profile'->>'employee_range'    AS employee_range,
             cad.cadence->'profile'->>'city'              AS city,
             cad.cadence->'profile'->>'state'             AS state,
             cad.cadence->'profile'->>'country'           AS country,
             LEFT(COALESCE(cad.cadence->'profile'->>'description', cad.cadence->'profile'->>'summary'), 400) AS description,
             cad.cadence->'pain'->0->>'title'             AS top_pain,
             (SELECT st->>'title' FROM jsonb_array_elements(COALESCE(cad.cadence->'strategies', '[]'::jsonb)) st
               WHERE st->>'id' = cad.cadence->>'chosen_strategy_id' LIMIT 1) AS strategy_title,
             m.status AS meeting_status, m.topic AS meeting_topic,
             ROUND((
               COALESCE(a.fit_score, 0) * 10
               + COALESCE(a.fit_score, 0) *
                 CASE WHEN s.last_change > NOW() - INTERVAL '7 days'  THEN 50
                      WHEN s.last_change > NOW() - INTERVAL '30 days' THEN 20
                      ELSE 0 END
               - CASE WHEN d.last_call > NOW() - INTERVAL '3 days' THEN 40 ELSE 0 END
             )::numeric, 1) AS score
      FROM sdr_accounts a
      LEFT JOIN (
        SELECT account_id, MAX(changed_at) AS last_change,
               ARRAY_AGG(signal_key ORDER BY changed_at DESC)
                 FILTER (WHERE changed_at > NOW() - INTERVAL '30 days') AS changed_keys
        FROM sdr_account_signals GROUP BY account_id
      ) s ON s.account_id = a.id
      LEFT JOIN sdr_cards c ON c.account_id = a.id
      LEFT JOIN sdr_territories t ON t.id = a.territory_id
      LEFT JOIN sdr_cadences cad ON cad.account_id = a.id
      LEFT JOIN LATERAL (
        SELECT status, topic FROM sdr_meetings WHERE account_id = a.id ORDER BY created_at DESC LIMIT 1
      ) m ON TRUE
      LEFT JOIN (
        SELECT account_id, MAX(created_at) AS last_call, COUNT(*) AS call_count
        FROM sdr_dispositions GROUP BY account_id
      ) d ON d.account_id = a.id
      WHERE ($1::text IS NULL OR a.territory_id = $1)
        AND COALESCE(a.fit_score, 0) >= $3
        -- Without a territory, a rep sees every account in THEIR territories,
        -- never another rep's.
        AND ($4::text IS NULL OR LOWER(t.rep_email) = LOWER($4))
      ORDER BY score DESC, s.last_change DESC NULLS LAST
      LIMIT $2
    `, [territoryId || null, limit, minFit || 0, repEmail || null]);
    return r.rows;
  } catch (err) { console.error('[db] getSdrQueue failed:', err.message); return []; }
}

/**
 * Stamp the page's URL onto the cadence and put it at the foot of every email.
 *
 * Done HERE rather than in cadence.buildCadence because minting a slug is a
 * database write and that function deliberately touches no database. This is
 * the single funnel every caller that builds a cadence passes through —
 * hydrate, the pulse and the manual rebuild in server.js — so doing it once
 * here is the difference between one implementation and three that drift.
 *
 * Everything degrades to "no link": a vendor with no page_host configured, a
 * failed generation, a database that is not there. The drip still ships, it
 * just has nothing to point at.
 */
async function attachLandingUrl(accountId, cadence) {
  if (!cadence?.landing?.headline) return cadence;
  const p = getPool();
  if (!p) return cadence;
  try {
    const t = await p.query(`
      SELECT t.page_host FROM sdr_accounts a
        LEFT JOIN sdr_territories t ON t.id = a.territory_id
       WHERE a.id = $1`, [accountId]);
    const pageHost = t.rows[0]?.page_host;
    if (!pageHost) return cadence;

    const slugRow = await ensureSlug(accountId, cadence.recipient || {});
    const url = landing.pageUrl(slugRow?.slug, pageHost);
    if (!url) return cadence;

    return {
      ...cadence,
      landing: { ...cadence.landing, url, slug: slugRow.slug },
      // Only the drip. The timeline is a schedule (day, channel, subject) and
      // carries no bodies to append to.
      drip: landing.withPostscript(cadence.drip || [], url),
    };
  } catch (err) {
    console.error('[db] attachLandingUrl failed:', err.message);
    return cadence;
  }
}

async function saveCadence(accountId, cadenceIn) {
  const p = getPool();
  if (!p) return null;
  const cadence = await attachLandingUrl(accountId, cadenceIn);
  try {
    const r = await p.query(`
      INSERT INTO sdr_cadences (account_id, cadence, degraded, built_at)
      VALUES ($1,$2,$3,NOW())
      ON CONFLICT (account_id) DO UPDATE SET cadence = EXCLUDED.cadence,
        degraded = EXCLUDED.degraded, built_at = NOW()
      RETURNING *
    `, [accountId, cadence, Boolean(cadence?.degraded)]);
    return r.rows[0] || null;
  } catch (err) { console.error('[db] saveCadence failed:', err.message); return null; }
}

async function getCadence(accountId) {
  const p = getPool();
  if (!p) return null;
  try {
    const r = await p.query(`SELECT * FROM sdr_cadences WHERE account_id = $1`, [accountId]);
    return r.rows[0] || null;
  } catch (err) { console.error('[db] getCadence failed:', err.message); return null; }
}

// ─── THE PROSPECT-FACING PAGE ────────────────────────────────────────────────

// The slug is the ONLY thing protecting the page, so it is crypto random and
// never derived from the company name. A guessable slug means a page naming one
// prospect's problems is reachable by typing another prospect's name into the
// address bar. 18 bytes is far past walkable and still pastes into an email.
function mintSlug() {
  return crypto.randomBytes(18).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 22);
}

/**
 * The slug for one recipient of one account's drip, minting it on first ask.
 *
 * Idempotent per (account, email), because the alternative is a fresh slug on
 * every cadence rebuild and no way afterwards to tell which of them the person
 * was actually sent. A recipient with no email address falls back to a single
 * per-account slug: that visit is attributable only to the company, which is
 * still better than no page.
 */
async function ensureSlug(accountId, recipient = {}) {
  const p = getPool();
  if (!p) return null;
  const email = (recipient.email || '').toLowerCase().trim() || null;
  try {
    const existing = await p.query(
      email
        ? `SELECT * FROM sdr_landing_slugs WHERE account_id = $1 AND recipient_email = $2`
        : `SELECT * FROM sdr_landing_slugs WHERE account_id = $1 AND recipient_email IS NULL`,
      email ? [accountId, email] : [accountId]);
    if (existing.rows[0]) return existing.rows[0];

    const r = await p.query(`
      INSERT INTO sdr_landing_slugs (slug, account_id, recipient_name, recipient_title, recipient_email)
      VALUES ($1,$2,$3,$4,$5) RETURNING *
    `, [mintSlug(), accountId, recipient.name || null, recipient.title || null, email]);
    return r.rows[0] || null;
  } catch (err) { console.error('[db] ensureSlug failed:', err.message); return null; }
}

/**
 * Resolve a slug to its page, its account and the selling territory, in ONE
 * read. The prospect is waiting on this query, so it is a single round trip by
 * design and everything the renderer needs comes back with it.
 */
async function getPageBySlug(slug) {
  const p = getPool();
  if (!p) return null;
  try {
    const r = await p.query(`
      SELECT s.slug, s.recipient_name, s.recipient_title, s.recipient_email,
             a.id AS account_id, a.domain, a.company_name,
             t.solution_url, t.cta_label, t.cta_url, t.name AS territory_name,
             c.cadence->'landing' AS page, c.built_at
        FROM sdr_landing_slugs s
        JOIN sdr_accounts a          ON a.id = s.account_id
        LEFT JOIN sdr_territories t  ON t.id = a.territory_id
        LEFT JOIN sdr_cadences c     ON c.account_id = s.account_id
       WHERE s.slug = $1
    `, [slug]);
    return r.rows[0] || null;
  } catch (err) { console.error('[db] getPageBySlug failed:', err.message); return null; }
}

async function getSlugsFor(accountId) {
  const p = getPool();
  if (!p) return [];
  try {
    const r = await p.query(
      `SELECT * FROM sdr_landing_slugs WHERE account_id = $1 ORDER BY created_at`, [accountId]);
    return r.rows;
  } catch (err) { console.error('[db] getSlugsFor failed:', err.message); return []; }
}

/**
 * Record one beacon.
 *
 * Every beacon restates the running totals for its session rather than adding
 * to them, so this OVERWRITES the session's row instead of inserting another.
 * A reader who clicks the CTA sends three times; summing those would report
 * triple the attention of a reader who did not click, which inverts the exact
 * comparison this table exists to make.
 *
 * It also only ever moves forward. sendBeacon offers no ordering guarantee, so
 * a beacon from early in the session can arrive after a later one and must not
 * be allowed to undo it. GREATEST on total_s decides which won, and the rest of
 * the row travels with that decision so dwell and top_section can never come
 * from a different snapshot than the total they are supposed to agree with.
 */
async function recordPageVisit(slug, accountId, e = {}) {
  const p = getPool();
  if (!p) return null;
  try {
    const r = await p.query(`
      INSERT INTO sdr_page_visits (slug, account_id, session_id, visit_no, dwell, seen, clicks,
                                   top_section, total_s, referrer, screen_w, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW())
      ON CONFLICT (slug, session_id) DO UPDATE SET
        dwell       = CASE WHEN EXCLUDED.total_s >= sdr_page_visits.total_s THEN EXCLUDED.dwell       ELSE sdr_page_visits.dwell END,
        seen        = CASE WHEN EXCLUDED.total_s >= sdr_page_visits.total_s THEN EXCLUDED.seen        ELSE sdr_page_visits.seen END,
        clicks      = CASE WHEN EXCLUDED.total_s >= sdr_page_visits.total_s THEN EXCLUDED.clicks      ELSE sdr_page_visits.clicks END,
        top_section = CASE WHEN EXCLUDED.total_s >= sdr_page_visits.total_s THEN EXCLUDED.top_section ELSE sdr_page_visits.top_section END,
        total_s     = GREATEST(EXCLUDED.total_s, sdr_page_visits.total_s),
        visit_no    = GREATEST(EXCLUDED.visit_no, sdr_page_visits.visit_no),
        updated_at  = NOW()
      RETURNING *
    `, [slug, accountId, e.session_id, e.visit_no || 1, e.dwell || {}, e.seen || [], e.clicks || {},
      e.top_section || null, e.total_s || 0, e.referrer || null, e.screen_w || null]);
    return r.rows[0] || null;
  } catch (err) { console.error('[db] recordPageVisit failed:', err.message); return null; }
}

/** Every session on this account's page, newest first. */
async function getPageVisits(accountId, limit = 50) {
  const p = getPool();
  if (!p) return [];
  try {
    const r = await p.query(`
      SELECT v.*, s.recipient_name, s.recipient_title, s.recipient_email
        FROM sdr_page_visits v
        LEFT JOIN sdr_landing_slugs s ON s.slug = v.slug
       WHERE v.account_id = $1
       ORDER BY v.updated_at DESC
       LIMIT $2
    `, [accountId, limit]);
    return r.rows;
  } catch (err) { console.error('[db] getPageVisits failed:', err.message); return []; }
}

/**
 * Forget an account completely, so the next run rebuilds it from nothing.
 *
 * Deletes the stored card, cadence and signals. The cascade on sdr_accounts
 * handles the children, but we do it explicitly and report counts — a purge that
 * silently deleted nothing is indistinguishable from one that worked, and the
 * whole reason to run this is that you no longer trust what is stored.
 */
async function purgeAccount(accountId) {
  const p = getPool();
  if (!p) return null;
  const counts = {};
  try {
    for (const [name, sql] of [
      ['cards', 'DELETE FROM sdr_cards WHERE account_id = $1'],
      ['cadences', 'DELETE FROM sdr_cadences WHERE account_id = $1'],
      ['signals', 'DELETE FROM sdr_account_signals WHERE account_id = $1'],
      ['inquisitions', 'DELETE FROM sdr_inquisitions WHERE account_id = $1'],
    ]) {
      counts[name] = (await p.query(sql, [accountId])).rowCount || 0;
    }
    // sdr_landing_slugs and sdr_page_visits are deliberately NOT in that list.
    // A slug is already inside somebody's inbox, so deleting it turns a link we
    // sent into a dead one; the next build reuses it and points it at the
    // rebuilt page. The visits are history, and this function exists to force a
    // rebuild, not to forget that a prospect read the page.
    //
    // The account row itself survives: its dispositions are call history and
    // deleting those would destroy the only record of what actually happened.
    await p.query('UPDATE sdr_accounts SET last_pulse_at = NULL, last_built_at = NULL WHERE id = $1', [accountId]);
    return counts;
  } catch (err) { console.error('[db] purgeAccount failed:', err.message); return null; }
}

/** Every account in any territory whose domain matches. */
async function findAccountsByDomain(domain) {
  const p = getPool();
  if (!p) return [];
  try {
    const r = await p.query('SELECT id, domain, territory_id, company_name FROM sdr_accounts WHERE LOWER(domain) = LOWER($1)', [domain]);
    return r.rows;
  } catch (err) { console.error('[db] findAccountsByDomain failed:', err.message); return []; }
}

async function saveDisposition({ account_id, rep_email, outcome, objection, notes }) {
  const p = getPool();
  if (!p) return null;
  try {
    const r = await p.query(`
      INSERT INTO sdr_dispositions (account_id, rep_email, outcome, objection, notes)
      VALUES ($1,$2,$3,$4,$5) RETURNING *
    `, [account_id, rep_email || null, outcome, objection || null, notes || null]);
    return r.rows[0] || null;
  } catch (err) { console.error('[db] saveDisposition failed:', err.message); return null; }
}

// ─── LLM USAGE ───────────────────────────────────────────────────────────────

// No account_id foreign key on purpose: usage from the /ui gallery, a spar on
// the demo, or a call made before an account row exists is still real money and
// must not be silently dropped by a constraint.
async function recordUsage(row) {
  const p = getPool();
  if (!p) return null;
  try {
    await p.query(`
      INSERT INTO sdr_llm_usage
        (account_id, label, model, prompt_tokens, completion_tokens, cost_usd, cost_source, ms)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    `, [row.account_id || null, row.label || null, row.model || null,
        row.prompt_tokens || 0, row.completion_tokens || 0,
        row.cost_usd ?? null, row.cost_source || null, row.ms || null]);
    return true;
  } catch (err) { console.error('[db] recordUsage failed:', err.message); return null; }
}

/**
 * What a company actually costs, and which call site is responsible.
 *
 * Every figure carries the count behind it. An average over two builds is not
 * an average, and the caller has to be able to see that.
 */
async function getUsageReport(sinceDays = 30) {
  const p = getPool();
  if (!p) return null;
  try {
    const byLabel = await p.query(`
      SELECT label, COUNT(*) AS calls,
             SUM(prompt_tokens) AS prompt_tokens,
             SUM(completion_tokens) AS completion_tokens,
             ROUND(AVG(completion_tokens)) AS avg_completion,
             SUM(cost_usd) AS cost_usd,
             COUNT(DISTINCT model) AS models
        FROM sdr_llm_usage
       WHERE created_at > NOW() - ($1 || ' days')::interval
       GROUP BY label
       ORDER BY SUM(cost_usd) DESC NULLS LAST
    `, [String(sinceDays)]);

    const perAccount = await p.query(`
      SELECT COUNT(DISTINCT account_id) AS accounts,
             SUM(cost_usd) AS cost_usd,
             COUNT(*) AS calls
        FROM sdr_llm_usage
       WHERE created_at > NOW() - ($1 || ' days')::interval
         AND account_id IS NOT NULL
    `, [String(sinceDays)]);

    const a = perAccount.rows[0] || {};
    const accounts = Number(a.accounts || 0);
    return {
      since_days: sinceDays,
      accounts,
      calls: Number(a.calls || 0),
      total_cost_usd: Number(a.cost_usd || 0),
      // Null, not zero, when nothing has been built. No data is not free.
      cost_per_account_usd: accounts ? Number(a.cost_usd || 0) / accounts : null,
      trustworthy: accounts >= 5,
      call_sites: byLabel.rows,
    };
  } catch (err) { console.error('[db] getUsageReport failed:', err.message); return null; }
}

// ─── PRACTICE ────────────────────────────────────────────────────────────────

async function recordPractice(row) {
  const p = getPool();
  if (!p) return null;
  try {
    const r = await p.query(`
      INSERT INTO sdr_practice
        (account_id, rep_email, drill, subject, subject_id, difficulty,
         buyer_said, rep_said, passed, out_of, criteria, graded_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id
    `, [row.account_id || null, row.rep_email || null, row.drill, row.subject || null,
        row.subject_id || null, row.difficulty || null, row.buyer_said || null,
        row.rep_said || null, row.passed ?? null, row.out_of ?? null,
        JSON.stringify(row.criteria || []), row.graded_by || null]);
    return r.rows[0]?.id || null;
  } catch (err) { console.error('[db] recordPractice failed:', err.message); return null; }
}

/**
 * What a rep keeps failing. Ordered by how often they fail it, because the
 * drill worth repeating is the one they lose, not the one they have mastered.
 */
async function getPracticeWeakSpots(repEmail, limit = 10) {
  const p = getPool();
  if (!p || !repEmail) return [];
  try {
    const r = await p.query(`
      SELECT drill, subject, COUNT(*) AS attempts,
             SUM(CASE WHEN passed < out_of THEN 1 ELSE 0 END) AS misses,
             MAX(created_at) AS last_tried
        FROM sdr_practice
       WHERE rep_email = $1 AND out_of > 0
       GROUP BY drill, subject
      HAVING COUNT(*) > 0
       ORDER BY misses DESC, attempts DESC
       LIMIT $2
    `, [repEmail, limit]);
    return r.rows;
  } catch (err) { console.error('[db] getPracticeWeakSpots failed:', err.message); return []; }
}

// ─── WHO THE REP ALREADY KNOWS ───────────────────────────────────────────────

// ─── RELATIONSHIPS ───────────────────────────────────────────────────────────

async function addRelationship({ account_id, rep_email, kind, person_name, role, strength, notes }) {
  const p = getPool();
  if (!p) return null;
  try {
    const r = await p.query(`
      INSERT INTO sdr_relationships (account_id, rep_email, kind, person_name, role, strength, notes)
      VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *
    `, [account_id, rep_email || null, kind || 'known', person_name || null,
        role || null, strength || null, notes || null]);
    return r.rows[0] || null;
  } catch (err) { console.error('[db] addRelationship failed:', err.message); return null; }
}

async function getRelationships(accountId) {
  const p = getPool();
  if (!p) return [];
  try {
    const r = await p.query(
      'SELECT * FROM sdr_relationships WHERE account_id = $1 ORDER BY created_at DESC', [accountId]);
    return r.rows;
  } catch (err) { console.error('[db] getRelationships failed:', err.message); return []; }
}

async function deleteRelationship(id) {
  const p = getPool();
  if (!p) return false;
  try {
    await p.query('DELETE FROM sdr_relationships WHERE id = $1', [id]);
    return true;
  } catch (err) { console.error('[db] deleteRelationship failed:', err.message); return false; }
}

// ─── THE OBJECTION LIBRARY ───────────────────────────────────────────────────

/**
 * Store an objection and its counters, keyed on a hash of the canonical text.
 *
 * Idempotent by design: the cron rebuilds cards constantly, and a positional id
 * would rebind yesterday's observations to a different objection tomorrow. Same
 * words, same id, forever.
 */
async function upsertObjection({ id, account_id, canonical, source = 'generated', prior = 0.3, counters = [] }) {
  const p = getPool();
  if (!p) return null;
  try {
    await p.query(`
      INSERT INTO sdr_objections (id, account_id, canonical, source, prior)
      VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (id) DO UPDATE SET canonical = EXCLUDED.canonical
    `, [id, account_id, canonical, source, prior]);
    for (const c of counters) {
      await p.query(`
        INSERT INTO sdr_counters (id, objection_id, text, points)
        VALUES ($1,$2,$3,$4)
        ON CONFLICT (id) DO UPDATE SET text = EXCLUDED.text, points = EXCLUDED.points
      `, [c.id, id, c.text, JSON.stringify(c.points || [])]);
    }
    return id;
  } catch (err) { console.error('[db] upsertObjection failed:', err.message); return null; }
}

/** A rep's paraphrase, appended so fuzzy matching improves with use. */
async function addObjectionVariant(objectionId, heard) {
  const p = getPool();
  if (!p || !heard) return;
  try {
    await p.query(
      `UPDATE sdr_objections SET variants = array_append(variants, $2)
        WHERE id = $1 AND NOT ($2 = ANY(variants))`, [objectionId, heard]);
  } catch (err) { console.error('[db] addObjectionVariant failed:', err.message); }
}

async function recordObservation(o) {
  const p = getPool();
  if (!p) return null;
  try {
    const r = await p.query(`
      INSERT INTO sdr_objection_observations
        (account_id, rep_email, objection_id, counter_id, heard, served_as)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING *
    `, [o.account_id || null, o.rep_email || null, o.objection_id || null,
        o.counter_id || null, o.heard || null, o.served_as || null]);
    return r.rows[0] || null;
  } catch (err) { console.error('[db] recordObservation failed:', err.message); return null; }
}

/**
 * Attach what actually happened. Kept separate from recording the observation
 * because the two arrive at different times: the box knows what was said, the
 * transcript knows how it landed.
 */
async function labelObservation({ id, outcome, adherence, labeller, override }) {
  const p = getPool();
  if (!p) return null;
  try {
    const r = await p.query(`
      UPDATE sdr_objection_observations
         SET outcome = $2, adherence = $3, labeller = $4,
             override = COALESCE($5, override), labelled_at = NOW()
       WHERE id = $1 RETURNING *
    `, [id, outcome, adherence, labeller || null, override || null]);
    return r.rows[0] || null;
  } catch (err) { console.error('[db] labelObservation failed:', err.message); return null; }
}

/**
 * The library for one account, with every counter's observations attached so
 * objection-db can score them. Territory-wide observations are included on
 * purpose: an objection heard at thirty accounts is the same objection, and
 * slicing per account would leave every cell too thin to ever trust.
 */
async function getObjectionLibrary(accountId) {
  const p = getPool();
  if (!p) return [];
  try {
    const objs = await p.query('SELECT * FROM sdr_objections WHERE account_id = $1', [accountId]);
    if (!objs.rows.length) return [];
    const ids = objs.rows.map(o => o.id);
    const ctrs = await p.query('SELECT * FROM sdr_counters WHERE objection_id = ANY($1)', [ids]);
    const obs = await p.query(
      `SELECT o.* FROM sdr_objection_observations o
        JOIN sdr_objections j ON j.id = o.objection_id
       WHERE j.canonical IN (SELECT canonical FROM sdr_objections WHERE id = ANY($1))`, [ids]);
    return objs.rows.map(o => ({
      ...o,
      counters: ctrs.rows.filter(c => c.objection_id === o.id).map(c => ({
        ...c,
        observations: obs.rows.filter(b => b.counter_id === c.id),
      })),
    }));
  } catch (err) { console.error('[db] getObjectionLibrary failed:', err.message); return []; }
}

/**
 * Seed the library from a freshly built card.
 *
 * Called on every build so the objections a model predicted exist as rows
 * before any rep types anything. Without this the library only ever learns
 * objections nobody predicted, and the predicted ones can never accumulate
 * evidence or be beaten by a better counter.
 *
 * Idempotent: the id is a hash of the objection text, so rebuilding a card
 * updates the same rows rather than forking the history.
 */
async function seedObjectionsFromCard(accountId, card, hashFn) {
  const list = card?.objections || [];
  if (!list.length) return 0;
  let n = 0;
  for (const o of list) {
    const canonical = String(o.objection || '').trim();
    if (!canonical) continue;
    const id = `obj_${hashFn({ o: canonical.toLowerCase() })}`;
    // counter_points is the new shape; `counter` is what older cards carry,
    // and it becomes one bullet rather than being chopped into fake ones.
    const points = Array.isArray(o.counter_points) && o.counter_points.length
      ? o.counter_points.map(x => String(x || '').trim()).filter(Boolean)
      : (o.counter ? [String(o.counter).trim()] : []);
    const ok = await upsertObjection({
      id, account_id: accountId, canonical, source: 'generated', prior: 0.3,
      counters: points.length ? [{ id: `${id}_gen`, text: points.join(' · '), points }] : [],
    });
    if (ok) n += 1;
  }
  return n;
}

// ─── OPPORTUNITIES ───────────────────────────────────────────────────────────

/**
 * Open an opportunity against a chosen play.
 *
 * The play's identity is copied in rather than referenced. The cadence blob is
 * regenerated on every build, so a strategy_id alone would let a rebuild
 * silently rewrite the history of why a deal was won.
 */
async function openOpportunity({ account_id, rep_email, strategy }) {
  const p = getPool();
  if (!p) return null;
  try {
    const r = await p.query(`
      INSERT INTO sdr_opportunities
        (account_id, rep_email, strategy_id, strategy_title, target_persona,
         pain_anchor, pain_tier, strategy_force, opportunity_score, stage_reached)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *
    `, [
      account_id, rep_email || null,
      strategy?.id || null, strategy?.title || null, strategy?.target_persona || null,
      strategy?.pain_anchor || null, strategy?.pain_tier || null,
      strategy?.strategy_force || null,
      Number.isFinite(strategy?.opportunity?.score) ? strategy.opportunity.score : null,
      'no_contact',
    ]);
    return r.rows[0] || null;
  } catch (err) { console.error('[db] openOpportunity failed:', err.message); return null; }
}

/** Close one. `outcome` is validated by the caller against outcomes.js. */
async function closeOpportunity({ id, outcome, competitor, stage_reached, notes }) {
  const p = getPool();
  if (!p) return null;
  try {
    const r = await p.query(`
      UPDATE sdr_opportunities
         SET outcome = $2, competitor = $3, stage_reached = COALESCE($4, stage_reached),
             notes = COALESCE($5, notes), closed_at = NOW()
       WHERE id = $1 AND outcome IS NULL
       RETURNING *
    `, [id, outcome, competitor || null, stage_reached || null, notes || null]);
    return r.rows[0] || null;
  } catch (err) { console.error('[db] closeOpportunity failed:', err.message); return null; }
}

/** Every opportunity for a territory, for the roll-up. */
async function getOpportunities(territoryId, sinceDays = 365) {
  const p = getPool();
  if (!p) return [];
  try {
    const r = await p.query(`
      SELECT o.* FROM sdr_opportunities o
        JOIN sdr_accounts a ON a.id = o.account_id
       WHERE a.territory_id = $1
         AND o.opened_at > NOW() - ($2 || ' days')::interval
       ORDER BY o.opened_at DESC
    `, [territoryId, String(sinceDays)]);
    return r.rows;
  } catch (err) { console.error('[db] getOpportunities failed:', err.message); return []; }
}

// Every drip written in a territory with who it was written to, for the export.
async function getDripExport(territoryId) {
  const p = getPool();
  if (!p) return [];
  try {
    const r = await p.query(`
      SELECT a.domain, a.company_name,
             c.cadence->'recipient' AS recipient, c.cadence->'drip' AS drip
        FROM sdr_accounts a
        JOIN sdr_cadences c ON c.account_id = a.id
       WHERE a.territory_id = $1 AND jsonb_array_length(COALESCE(c.cadence->'drip', '[]'::jsonb)) > 0
       ORDER BY LOWER(COALESCE(a.company_name, a.domain))
    `, [territoryId]);
    return r.rows;
  } catch (err) { console.error('[db] getDripExport failed:', err.message); return []; }
}

async function getOpportunitiesForAccount(accountId) {
  const p = getPool();
  if (!p) return [];
  try {
    const r = await p.query(
      'SELECT * FROM sdr_opportunities WHERE account_id = $1 ORDER BY opened_at DESC', [accountId]);
    return r.rows;
  } catch (err) { console.error('[db] getOpportunitiesForAccount failed:', err.message); return []; }
}

// Where conversion is actually being lost — the pilot's whole point. Buckets
// outcomes and objections across a territory.
async function getDispositionStats(territoryId, sinceDays = 30) {
  const p = getPool();
  if (!p) return { outcomes: [], objections: [] };
  try {
    const [outcomes, objections] = await Promise.all([
      p.query(`
        SELECT d.outcome, COUNT(*)::int AS n FROM sdr_dispositions d
        JOIN sdr_accounts a ON a.id = d.account_id
        WHERE ($1::text IS NULL OR a.territory_id = $1)
          AND d.created_at > NOW() - ($2 || ' days')::interval
        GROUP BY d.outcome ORDER BY n DESC
      `, [territoryId || null, String(sinceDays)]),
      p.query(`
        SELECT d.objection, COUNT(*)::int AS n FROM sdr_dispositions d
        JOIN sdr_accounts a ON a.id = d.account_id
        WHERE ($1::text IS NULL OR a.territory_id = $1) AND d.objection IS NOT NULL
          AND d.created_at > NOW() - ($2 || ' days')::interval
        GROUP BY d.objection ORDER BY n DESC
      `, [territoryId || null, String(sinceDays)]),
    ]);
    return { outcomes: outcomes.rows, objections: objections.rows };
  } catch (err) { console.error('[db] getDispositionStats failed:', err.message); return { outcomes: [], objections: [] }; }
}

async function linkAccountRun(accountId, runId) {
  const p = getPool();
  if (!p) return;
  try { await p.query(`UPDATE sdr_accounts SET run_id = $2 WHERE id = $1`, [accountId, runId]); }
  catch (err) { console.error('[db] linkAccountRun failed:', err.message); }
}

// ─── SENTINEL / INQUISITOR ───────────────────────────────────────────────────

// Expire specific signals for an account so the next pulse re-pulls them.
// Per-signal, not per-account, on purpose: a leadership change invalidates
// open_roles and news but says nothing about DNS records, and re-pulling
// everything would throw away the saving the long TTL just bought.
async function expireSignals(accountId, signalKeys = []) {
  const p = getPool();
  if (!p || !signalKeys.length) return 0;
  try {
    const r = await p.query(`
      UPDATE sdr_account_signals
         SET last_seen = NOW() - INTERVAL '100 years'
       WHERE account_id = $1 AND signal_key = ANY($2)
    `, [accountId, signalKeys]);
    // Also make the account itself due, so the cron picks it up on the next run
    // rather than waiting out the remaining TTL.
    await p.query(`UPDATE sdr_accounts SET last_pulse_at = NULL WHERE id = $1`, [accountId]);
    return r.rowCount || 0;
  } catch (err) { console.error('[db] expireSignals failed:', err.message); return 0; }
}

// Audit trail for every Inquisitor decision. Without this the flip budget is
// unfalsifiable — you cannot tell an event storm from a drifting classifier.
async function recordInquisition({ account_id, material, urgency, signals_invalidated, reason, flipped }) {
  const p = getPool();
  if (!p) return;
  try {
    await p.query(`
      INSERT INTO sdr_inquisitions (account_id, material, urgency, signals_invalidated, reason, flipped)
      VALUES ($1,$2,$3,$4,$5,$6)
    `, [account_id, !!material, urgency || 'ignore', signals_invalidated || [], reason || null, !!flipped]);
  } catch (err) { console.error('[db] recordInquisition failed:', err.message); }
}

// Accounts to watch. Ordered by fit so that when a sweep is bounded, the
// accounts worth calling get watched first.
async function getAccountsToWatch(territoryId, limit = 500, minFit = 0.3) {
  const p = getPool();
  if (!p) return [];
  try {
    const r = await p.query(`
      SELECT id, domain, company_name, fit_score FROM sdr_accounts
      WHERE ($1::text IS NULL OR territory_id = $1)
        AND COALESCE(fit_score, 0) >= $3
      ORDER BY fit_score DESC NULLS LAST
      LIMIT $2
    `, [territoryId || null, limit, minFit]);
    return r.rows;
  } catch (err) { console.error('[db] getAccountsToWatch failed:', err.message); return []; }
}

function isConfigured() {
  return Boolean(DATABASE_URL);
}

// ─── MEETINGS ────────────────────────────────────────────────────────────────

async function createMeeting({ account_id, rep_email, touch, reply_text, meeting_at, attendees, angle }) {
  const p = getPool();
  if (!p) return null;
  try {
    const r = await p.query(`
      INSERT INTO sdr_meetings (id, account_id, rep_email, touch, reply_text, meeting_at, attendees, angle, share_slug)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *
    `, [`mtg_${mintSlug()}`, account_id, rep_email || null, touch ? JSON.stringify(touch) : null,
      reply_text || null, meeting_at || null, attendees || null, angle || null, mintSlug()]);
    return r.rows[0] || null;
  } catch (err) { console.error('[db] createMeeting failed:', err.message); return null; }
}

/** Only the named columns change; everything else on the row is kept. */
async function updateMeeting(id, fields = {}) {
  const p = getPool();
  if (!p) return null;
  const allowed = ['status', 'error', 'topic', 'rep_prep', 'vendor_brief'];
  const keys = Object.keys(fields).filter(k => allowed.includes(k));
  if (!keys.length) return null;
  const sets = keys.map((k, i) => `${k} = $${i + 2}`).join(', ');
  const vals = keys.map(k => (['rep_prep', 'vendor_brief'].includes(k) && fields[k] != null ? JSON.stringify(fields[k]) : fields[k]));
  try {
    const r = await p.query(`UPDATE sdr_meetings SET ${sets}, updated_at = NOW() WHERE id = $1 RETURNING *`, [id, ...vals]);
    return r.rows[0] || null;
  } catch (err) { console.error('[db] updateMeeting failed:', err.message); return null; }
}

async function getMeetingById(id) {
  const p = getPool();
  if (!p) return null;
  try {
    const r = await p.query(`SELECT * FROM sdr_meetings WHERE id = $1`, [id]);
    return r.rows[0] || null;
  } catch (err) { console.error('[db] getMeetingById failed:', err.message); return null; }
}

async function getLatestMeeting(accountId) {
  const p = getPool();
  if (!p) return null;
  try {
    const r = await p.query(`SELECT * FROM sdr_meetings WHERE account_id = $1 ORDER BY created_at DESC LIMIT 1`, [accountId]);
    return r.rows[0] || null;
  } catch (err) { console.error('[db] getLatestMeeting failed:', err.message); return null; }
}

async function getMeetingBySlug(slug) {
  const p = getPool();
  if (!p) return null;
  try {
    const r = await p.query(`
      SELECT m.*, a.company_name, a.domain, t.solution_url, t.name AS territory_name
        FROM sdr_meetings m
        JOIN sdr_accounts a ON a.id = m.account_id
        LEFT JOIN sdr_territories t ON t.id = a.territory_id
       WHERE m.share_slug = $1`, [slug]);
    return r.rows[0] || null;
  } catch (err) { console.error('[db] getMeetingBySlug failed:', err.message); return null; }
}

// ─── ENGAGEMENTS ─────────────────────────────────────────────────────────────

const ENGAGEMENT_COLS = ['meeting_id', 'account_id', 'territory_id', 'rep_email', 'angle', 'solution_url',
  'solution_name', 'solution_category', 'industry', 'subindustry', 'employee_count', 'employee_band', 'country',
  'region', 'contact_title', 'contact_function', 'contact_seniority', 'track', 'touch_kind', 'touch_step',
  'touch_day', 'touch_subject', 'touch_body', 'strategy_id', 'strategy_title', 'target_persona', 'pain_anchor',
  'pain_tier', 'strategy_force', 'drip_source', 'topic', 'reply_given', 'reply_signal', 'days_since_build'];

async function recordEngagement(row) {
  const p = getPool();
  if (!p) return null;
  const cols = ENGAGEMENT_COLS.filter(c => row[c] !== undefined);
  try {
    const r = await p.query(
      `INSERT INTO sdr_engagements (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
      cols.map(c => row[c]));
    return r.rows[0] || null;
  } catch (err) { console.error('[db] recordEngagement failed:', err.message); return null; }
}

/** Filled in after the topic analysis: what they engaged on, and the signal. */
async function updateEngagement(meetingId, fields = {}) {
  const p = getPool();
  if (!p) return null;
  const allowed = ['topic', 'solution_category', 'reply_signal', 'solution_name'];
  const keys = Object.keys(fields).filter(k => allowed.includes(k) && fields[k] != null);
  if (!keys.length) return null;
  try {
    await p.query(`UPDATE sdr_engagements SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE meeting_id = $1`,
      [meetingId, ...keys.map(k => fields[k])]);
    return true;
  } catch (err) { console.error('[db] updateEngagement failed:', err.message); return null; }
}

// What earned engagement, grouped by one dimension. `by` is checked against the
// column list before it touches SQL.
async function engagementReport({ by, since = null, angle = null } = {}) {
  const p = getPool();
  if (!p || !ENGAGEMENT_COLS.includes(by)) return null;
  const where = [];
  const vals = [];
  if (since) { vals.push(since); where.push(`created_at >= $${vals.length}`); }
  if (angle) { vals.push(angle); where.push(`angle = $${vals.length}`); }
  try {
    const r = await p.query(`
      SELECT COALESCE(${by}::text, '(unknown)') AS value, COUNT(*)::int AS responses,
             COUNT(*) FILTER (WHERE reply_signal = 'active_pain')::int AS active_pain,
             COUNT(DISTINCT account_id)::int AS accounts
        FROM sdr_engagements ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       GROUP BY 1 ORDER BY responses DESC LIMIT 100`, vals);
    return r.rows;
  } catch (err) { console.error('[db] engagementReport failed:', err.message); return null; }
}

module.exports = {
  initSchema,
  recordEngagement,
  updateEngagement,
  engagementReport,
  ENGAGEMENT_COLS,
  createMeeting,
  updateMeeting,
  getLatestMeeting,
  getMeetingById,
  getMeetingBySlug,
  sdrAccountId,
  saveTerritory,
  getTerritory,
  getTerritoriesFor,
  getDripExport,
  upsertAccounts,
  getAccount,
  updateAccountFit,
  getAccountsDueForPulse,
  markAccountPulsed,
  upsertSignal,
  getSignals,
  saveCard,
  getCard,
  saveCadence,
  getCadence,
  mintSlug,
  ensureSlug,
  getPageBySlug,
  getSlugsFor,
  recordPageVisit,
  getPageVisits,
  purgeAccount,
  findAccountsByDomain,
  getSdrQueue,
  saveDisposition,
  getDispositionStats,
  recordUsage,
  getUsageReport,
  recordPractice,
  getPracticeWeakSpots,
  addRelationship,
  getRelationships,
  deleteRelationship,
  upsertObjection,
  addObjectionVariant,
  recordObservation,
  labelObservation,
  getObjectionLibrary,
  seedObjectionsFromCard,
  openOpportunity,
  closeOpportunity,
  getOpportunities,
  getOpportunitiesForAccount,
  linkAccountRun,
  expireSignals,
  recordInquisition,
  getAccountsToWatch,
  isConfigured,
  getPool,
  sslFor,
};
