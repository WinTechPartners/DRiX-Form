// @drix/cache: card store (memory, Postgres) with per-agent expiry. Same
// interface for both: get(key), put(key, card, ttlDays), expire(entity, agentIds).
'use strict';
module.exports = require('./store');
