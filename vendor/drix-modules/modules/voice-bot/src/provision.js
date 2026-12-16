'use strict';
// Provisioning logic over two injected adapters: elevenlabs and agentStore.
// Throwaway agents (SMA, partner, buyer) are keyed and reused until a TTL, then reaped.
// The account agent is long-lived: one per account, updated in place, id never changes.
const crypto = require('crypto');
const P = require('./payloads');

const TTL_MS = Number(process.env.SMA_AGENT_TTL_MS || 7200000);
const smaKey = (domain, solutionUrl) => `${String(domain || '').toLowerCase()}::${String(solutionUrl || '').toLowerCase()}`;

async function reap({ elevenlabs, agentStore, ttlMs = TTL_MS, now = Date.now }) {
  const cutoff = now() - ttlMs;
  for (const [k, v] of await agentStore.entries()) {
    if (typeof v.created_at === 'number' && v.created_at < cutoff && !k.startsWith('account::')) {
      Promise.resolve(elevenlabs.remove(v.agent_id)).catch(() => {});
      await agentStore.delete(k);
    }
  }
}

async function reuseOrCreate(key, payload, { elevenlabs, agentStore, ttlMs = TTL_MS, now = Date.now }) {
  const have = await agentStore.get(key);
  if (have && now() - have.created_at < ttlMs) return { agent_id: have.agent_id, reused: true };
  const agent_id = await elevenlabs.create(payload);
  await agentStore.put(key, { agent_id, created_at: now() });
  await reap({ elevenlabs, agentStore, ttlMs, now });
  return { agent_id, reused: false };
}

const voicesOf = (d) => ({ ...P.DEFAULT_VOICES, ...(d.voices || {}) });

/** The phone-in Subject Matter Agent for one account. Voice is part of the key: reps with different voices need different agents. */
function provisionSma(a, d) {
  const key = `${smaKey(a.domain, a.solutionUrl)}::${a.voiceId || 'neutral'}`;
  return reuseOrCreate(key, P.smaPayload({ name: a.accountName || a.domain, context: a.context, voice: a.voice }, voicesOf(d)), d);
}
function provisionStrategyPartner(a, d) {
  const st = a.stance || 'normal';
  const key = `partner::${smaKey(a.domain, a.solutionUrl)}::${a.strategyId}::${st}::${a.voiceId || 'neutral'}`;
  return reuseOrCreate(key, P.partnerPayload({ name: a.accountName || a.domain, strategyTitle: a.strategyTitle, stance: st, context: a.context, brief: a.brief, voice: a.voice }, voicesOf(d)), d);
}
function provisionBuyer(a, d) {
  const v = voicesOf(d);
  // The buyer voice is in the key so changing it never reuses an agent built with the old one.
  const key = `buyer::${smaKey(a.domain, a.solutionUrl)}::${a.drill}::${P.sha(a.subject)}::${a.difficulty || 'normal'}::${v.buyer}`;
  return reuseOrCreate(key, P.buyerPayload({ domain: a.domain, drill: a.drill, subject: a.subject, buyer: a.buyer }, v), d);
}

/** Create the account's agent, or update it in place (keeps the id). An agent deleted at the vendor (update returns false) is created again. */
async function upsertAccountAgent({ agentId = null, name, prompt }, d) {
  const payload = P.accountPayload({ name, prompt }, voicesOf(d));
  if (agentId && (await d.elevenlabs.update(agentId, payload))) return agentId;
  return d.elevenlabs.create(payload);
}

const inFlight = new Map();
const hashOf = (prompt) => crypto.createHash('sha256').update(String(prompt)).digest('hex').slice(0, 16);

/**
 * Keep one agent per account current. `build(accountId)` is supplied by the host and returns
 * {name, prompt} (so account reads stay in the host's database). Cheap when nothing changed:
 * one hash comparison, no vendor call. Two concurrent refreshes of one account share one run.
 */
function syncAccountAgent(accountId, d) {
  if (!accountId) return Promise.resolve(null);
  if (inFlight.has(accountId)) return inFlight.get(accountId);
  const p = (async () => {
    const built = await d.build(accountId);
    if (!built) return null;
    const key = `account::${accountId}`;
    const have = await d.agentStore.get(key);
    const hash = hashOf(built.prompt);
    if (have && have.agent_id && have.hash === hash) return have.agent_id;
    const agent_id = await upsertAccountAgent({ agentId: have && have.agent_id, name: built.name, prompt: built.prompt }, d);
    await d.agentStore.put(key, { agent_id, hash, synced_at: new Date().toISOString() });
    return agent_id;
  })().finally(() => inFlight.delete(accountId));
  inFlight.set(accountId, p);
  return p;
}

module.exports = { provisionSma, provisionStrategyPartner, provisionBuyer, upsertAccountAgent, syncAccountAgent, reap, smaKey, TTL_MS };
