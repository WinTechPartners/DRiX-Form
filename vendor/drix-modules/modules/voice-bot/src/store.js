'use strict';
// Agent store adapter: remembers which ElevenLabs agent belongs to which key, with a TTL for
// throwaway agents. Any table with get/put/delete/entries works; memory is the default.
function memoryAgentStore() {
  const m = new Map();
  return {
    async get(k) { return m.get(k) || null; },
    async put(k, v) { m.set(k, { ...v }); },
    async delete(k) { m.delete(k); },
    async entries() { return [...m.entries()]; },
  };
}
module.exports = { memoryAgentStore };
