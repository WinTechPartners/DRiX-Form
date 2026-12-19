'use strict';
const contract = require('../contract.json');
const db = require('./objection-db');
const pb = require('./pushback');
/** run({ action, ... }, deps): score { observations }, select { candidates }, rank { objections, typed }, retire { stats, counter }. Pure, no deps. */
const run = async ({ action, ...p }, deps = {}) => {
  switch (action) {
    case 'score': return db.scoreCounter(p.observations);
    case 'select': return db.selectCounter(p.candidates, p.opts);
    case 'rank': return pb.rank(p.objections, p.typed, p.opts);
    case 'retire': return { retire: db.shouldRetire(p.stats, p.counter) };
    default: throw new Error('action must be score, select, rank or retire');
  }
};
module.exports = { contract, run, ...db, rank: pb.rank, matchScore: pb.matchScore, commit: pb.commit };
