'use strict';
// The hand-off to DRiX Engage: the same POST /api/engage/handoff that DRiX Customer makes, with the same
// key. Engage builds the whole campaign behind it (research, pains, strategies, questions, call, drip,
// LinkedIn, landing page) and the rep opens it as a normal lead. Nothing here builds anything.
function makeEngage({ env = process.env, fetchImpl = fetch } = {}) {
  const base = () => String(env.ENGAGE_URL || '').replace(/\/+$/, '');
  const key = () => env.ENGAGE_INGEST_KEY || '';
  const call = async (path, init = {}) => {
    if (!base() || !key()) throw new Error('Engage is not configured (ENGAGE_URL and ENGAGE_INGEST_KEY).');
    const res = await fetchImpl(`${base()}${path}`, { ...init, headers: { 'X-Engage-Key': key(), ...(init.body ? { 'Content-Type': 'application/json' } : {}) }, signal: AbortSignal.timeout(30000) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Engage ${res.status}: ${data.error || 'no reason given'}`);
    return data;
  };
  return {
    handoff: async (dossier) => { const o = await call('/api/engage/handoff', { method: 'POST', body: JSON.stringify(dossier) }); return { ...o, url: `${base()}${o.lead_url}` }; },
    status: (jobId) => call(`/api/engage/handoff/status/${encodeURIComponent(jobId)}`),
    result: async (accountId) => (await call(`/api/engage/handoff/result/${encodeURIComponent(accountId)}`)).lead,
  };
}
module.exports = { makeEngage };
