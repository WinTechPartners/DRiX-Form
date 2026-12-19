'use strict';
// LIFTED, not rewritten. Every block between ">>> engage:" and "<<<" is a contiguous run of DRiX-Engage main.
// scripts/verify-engage.js checks that. Do not edit a lifted block here: change Engage first.
const strategyIntel = require('./strategy-intel');
const { canonicalHash } = require('@drix/support/src/packs');
const brain = { strategyIntel };

const run = async ({ results, input }) => {
// >>> engage:hydrate.js
      if (input.sdr?.matchedStrategy) {
        const selected = input.sdr.matchedStrategy;
        const chosen = {...selected, id: 'icp-' + canonicalHash(selected).slice(0, 12)};
        return {chosen, all: [chosen]};
      }
      // FIVE, NOT WHATEVER CAME BACK. The writer keeps any non-empty answer, so a
      // response cut off after two strategies was accepted as the whole set (and
      // then cached for a month). Ask again, up to three times, keeping the fullest.
      const ask = () => brain.strategyIntel.generateStrategies({
        customer: { name: results.identity.name, summary: results.identity.summary, atoms: results.identity.atoms },
        solution: results.solution || null,
        pains: results.pain,
        // No recipient_role. The strategy is how to get into the COMPANY; each
        // role is then written off it, so every role at one company hears one
        // story. Each strategy still names its own two ways in.
        // Custom brief: what is really offered and why this company could want it.
        ...(input.brief ? { operator_brief: `${input.brief}\nEvery strategy argues THIS case from the company's own situation, even when it is not a product purchase.` } : {}),
        // SDR page: what the contact did to reach us. Used to pick the angles.
        ...(input.sdr?.lead_source ? { how_we_got_this_contact: input.sdr.lead_source.detail } : {}),
        ...(input.sdr?.focus_product ? { rep_wants_to_pitch: input.sdr.focus_product } : {}),
      }, input.sdr?.portfolio ? { portfolio: true } : {});
      let out = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        const next = await ask();
        if (!out || (next?.strategies || []).length > (out?.strategies || []).length) out = next;
        if ((out?.strategies || []).length >= 5) break;
        console.warn(`[hydrate] strategy writer returned ${(next?.strategies || []).length} of 5, asking again`);
      }
      const chosen = (out?.strategies || []).find(s => s.id === out.top_pick_id) || (out?.strategies || [])[0] || null;
      // A short set is shown but never saved to the archive, so the next run asks again.
      return chosen ? { chosen, all: out.strategies, uncacheable: out.strategies.length < 5 } : null;
// <<<
};
module.exports = { run };
