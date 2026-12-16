'use strict';
// Append-only JSON lines under DATA_DIR (a Railway volume). One line per state change; the last
// line for an id wins. Enough for hundreds of leads a day. Swap for Postgres if volume needs it.
const fs = require('fs');
const path = require('path');

function makeStore(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'submissions.jsonl');
  const live = new Map();
  try {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { const r = JSON.parse(line); live.set(r.id, r); } catch { /* skip a torn line */ }
    }
  } catch { /* first run */ }
  return {
    get: (id) => live.get(id) || null,
    save(rec) { live.set(rec.id, rec); fs.appendFileSync(file, JSON.stringify(rec) + '\n'); return rec; },
    /** Submissions from this address in the last `ms`. Caps what one inbox can be sent. */
    countByEmail(email, ms) { const since = Date.now() - ms; let n = 0; for (const r of live.values()) if (r.form?.email === email && Date.parse(r.created_at) >= since) n++; return n; },
  };
}

module.exports = { makeStore };
