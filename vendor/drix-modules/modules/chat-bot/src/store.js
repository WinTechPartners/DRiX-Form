'use strict';
// Practice attempts: the storage adapter. Two implementations of one interface,
//   record(row) -> id|null      weakSpots(repEmail, limit) -> rows
// memoryPracticeStore for tests and single-process use; pgPracticeStore(pool) for Engage,
// whose table is sdr_practice (columns below, copied from Engage db.js).
const SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS sdr_practice (
  id BIGSERIAL PRIMARY KEY, account_id TEXT, rep_email TEXT, drill TEXT NOT NULL, subject TEXT, subject_id TEXT,
  difficulty TEXT, buyer_said TEXT, rep_said TEXT, passed INT, out_of INT, criteria JSONB, graded_by TEXT,
  created_at TIMESTAMPTZ DEFAULT now())`;

function memoryPracticeStore() {
  const rows = [];
  return {
    rows,
    async record(row) { rows.push({ ...row, id: rows.length + 1, created_at: new Date() }); return rows.length; },
    async weakSpots(rep, limit = 10) {
      if (!rep) return [];
      const g = new Map();
      for (const r of rows.filter((x) => x.rep_email === rep && x.out_of > 0)) {
        const k = `${r.drill}\u0000${r.subject || ''}`;
        const e = g.get(k) || { drill: r.drill, subject: r.subject || null, attempts: 0, misses: 0, last_tried: r.created_at };
        e.attempts++; if (r.passed < r.out_of) e.misses++; e.last_tried = r.created_at; g.set(k, e);
      }
      return [...g.values()].sort((a, b) => b.misses - a.misses || b.attempts - a.attempts).slice(0, limit);
    },
  };
}

function pgPracticeStore(pool) {
  return {
    SCHEMA_SQL,
    async record(row) {
      if (!pool) return null;
      try {
        const r = await pool.query(`INSERT INTO sdr_practice (account_id, rep_email, drill, subject, subject_id, difficulty, buyer_said, rep_said, passed, out_of, criteria, graded_by)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
          [row.account_id || null, row.rep_email || null, row.drill, row.subject || null, row.subject_id || null, row.difficulty || null,
           row.buyer_said || null, row.rep_said || null, row.passed ?? null, row.out_of ?? null, JSON.stringify(row.criteria || []), row.graded_by || null]);
        return r.rows[0]?.id || null;
      } catch (e) { return null; }
    },
    async weakSpots(rep, limit = 10) {
      if (!pool || !rep) return [];
      try {
        const r = await pool.query(`SELECT drill, subject, COUNT(*) AS attempts, SUM(CASE WHEN passed < out_of THEN 1 ELSE 0 END) AS misses, MAX(created_at) AS last_tried
          FROM sdr_practice WHERE rep_email = $1 AND out_of > 0 GROUP BY drill, subject HAVING COUNT(*) > 0 ORDER BY misses DESC, attempts DESC LIMIT $2`, [rep, limit]);
        return r.rows;
      } catch (e) { return []; }
    },
  };
}
module.exports = { memoryPracticeStore, pgPracticeStore, SCHEMA_SQL };
