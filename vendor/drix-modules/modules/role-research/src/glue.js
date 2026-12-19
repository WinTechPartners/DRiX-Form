'use strict';
// LIFTED, not rewritten. Every block between ">>> engage:" and "<<<" is a contiguous run of DRiX-Engage main.
// scripts/verify-engage.js checks that. Do not edit a lifted block here: change Engage first.
const roleProfile = require('./role-profile');
const llm = { callLLM: null }; // set per call by run(), exactly where Engage passes its own llm.callLLM

const run = async ({ results, input }) => {
// >>> engage:hydrate.js
      const primary = roleProfile.targetTitle({ contact: input.contact, strategy: results.strategy?.chosen });
      const titles = [];
      for (const t of [primary, ...(Array.isArray(input.contact?.titles) ? input.contact.titles : [])]) {
        if (t && !titles.some(x => roleProfile.roleKey(x) === roleProfile.roleKey(t))) titles.push(t);
      }
      if (!titles.length) return null;
      const id = results.identity || {};
      const p = id.profile || {};
      const profile = {
        industry: id.industry || p.industry || null,
        subindustry: id.subindustry || p.subindustry || null,
        employee_estimate: input.employee_count || id.employee_estimate || p.employee_estimate || null,
        employee_range: p.employee_range || null,
        country: p.country || null,
      };
      const made = await Promise.all(titles.slice(0, 5)
        .map(title => roleProfile.profileRole({ title, profile }, llm.callLLM)));
      return made.filter(Boolean);
// <<<
};
module.exports = { run, llm };
