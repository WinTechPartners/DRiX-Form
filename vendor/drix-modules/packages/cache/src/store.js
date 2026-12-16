// src/agents/store.js — card stores. A card is one agent's cited findings for
// one entity. Two implementations share one interface: memory (tests, local)
// and Postgres (production, same table for every product).
//
//   get(key) -> { card, expires_at } | null     (null when expired)
//   put(key, card, ttlDays)
//   expire(entityKey, agentIds?) -> count        (the Sentinel's lever)

'use strict';

function memoryStore(now = () => Date.now()) {
  const rows = new Map();
  return {
    async get(key) {
      const r = rows.get(key);
      return r && r.expires_at > now() ? r : null;
    },
    async put(key, card, ttlDays) {
      rows.set(key, { card, entity: card.entity, agent: card.agent, expires_at: now() + ttlDays * 864e5 });
    },
    async expire(entity, agentIds) {
      let n = 0;
      for (const r of rows.values()) {
        if (r.entity === entity && r.expires_at > now() && (!agentIds || agentIds.includes(r.agent))) { r.expires_at = now(); n++; }
      }
      return n;
    },
  };
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS agent_cards (
  cache_key   TEXT PRIMARY KEY,
  agent_id    TEXT NOT NULL,
  entity      TEXT NOT NULL,
  card        JSONB NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS agent_cards_entity_idx ON agent_cards (entity, agent_id);
`;

function pgStore(pool) {
  return {
    async init() { await pool.query(SCHEMA); },
    async get(key) {
      const r = await pool.query('SELECT card, expires_at FROM agent_cards WHERE cache_key=$1 AND expires_at > NOW()', [key]);
      return r.rows[0] ? { card: r.rows[0].card, expires_at: r.rows[0].expires_at } : null;
    },
    async put(key, card, ttlDays) {
      await pool.query(
        `INSERT INTO agent_cards (cache_key, agent_id, entity, card, expires_at)
         VALUES ($1,$2,$3,$4, NOW() + ($5 || ' days')::interval)
         ON CONFLICT (cache_key) DO UPDATE SET card=EXCLUDED.card, expires_at=EXCLUDED.expires_at, created_at=NOW()`,
        [key, card.agent, card.entity, card, String(ttlDays)],
      );
    },
    async expire(entity, agentIds) {
      const r = agentIds?.length
        ? await pool.query('UPDATE agent_cards SET expires_at=NOW() WHERE entity=$1 AND agent_id = ANY($2::text[]) AND expires_at > NOW()', [entity, agentIds])
        : await pool.query('UPDATE agent_cards SET expires_at=NOW() WHERE entity=$1 AND expires_at > NOW()', [entity]);
      return r.rowCount || 0;
    },
  };
}

module.exports = { memoryStore, pgStore, SCHEMA };
