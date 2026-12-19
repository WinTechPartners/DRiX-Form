'use strict';
// NOT Engage code: the seam. Engage's agent-cache.js is a 30-day Postgres archive (table sdr_agent_cache) and
// role-profile.js only ever calls get(agentId, url, inputs) and put(agentId, url, inputs, payload).
// Default here is an in-process 30-day map. A host that wants Engage's archive calls setStore({ get, put }).
let store = null;
const mem = new Map();
const TTL_MS = Number(process.env.AGENT_CACHE_TTL_DAYS || 30) * 86400000;
const key = (a, u, i) => a + '|' + u + '|' + JSON.stringify(i);
const setStore = (s) => { store = s; };
const get = async (a, u, i) => {
  if (store) return store.get(a, u, i);
  const h = mem.get(key(a, u, i)); return h && h.at + TTL_MS > Date.now() ? h.payload : null;
};
const put = async (a, u, i, payload) => {
  if (store) return store.put(a, u, i, payload);
  mem.set(key(a, u, i), { at: Date.now(), payload });
};
module.exports = { get, put, setStore };
