'use strict';
// LIFTED, not rewritten. Every block between ">>> engage:" and "<<<" is a contiguous run of DRiX-Engage main.
// scripts/verify-engage.js checks that. Do not edit a lifted block here: change Engage first.
const painIntel = require('./pain-intel');
const sources = require('@drix/support/src/sources');
const brain = { painIntel };

// >>> engage:hydrate.js
/**
 * A sentence describing what the rep sells, for a module that has to judge
 * whether a statement is relevant to it.
 *
 * Deliberately short. The question being answered is "could this seller open a
 * conversation on this", which needs the subject and the shape of the offer,
 * not a datasheet.
 */
function sellerPitch(solution) {
  if (!solution) return null;
  // A Custom brief says what is really being offered. It goes first and gets
  // its own room, so the profile of the solution page cannot crowd it out.
  const brief = solution.operator_brief ? String(solution.operator_brief).slice(0, 3000) : '';
  const bits = [
    solution.company_name || solution.name || null,
    solution.summary || solution.one_liner || null,
    (solution.proof_points || []).slice(0, 4).join('. ') || null,
  ].filter(Boolean);
  const rest = bits.length ? bits.join('. ').slice(0, 1200) : '';
  return [brief, rest].filter(Boolean).join('\n\n') || null;
}
// <<<

const run = async ({ results, input }) => {
// >>> engage:hydrate.js
      const id = results.identity;
      // Attached documents go in as summary context. An RFP or an annual report
      // states pains the website will never admit to, so this is usually the
      // single biggest quality difference between a thin lead and a good one.
      const attached = sources.asPromptBlock(results.sources?.corpus || [], 50000);
      // THE CASE FOR NEED, NOT A NEUTRAL SURVEY. The pain writer never saw what
      // is being sold, so it listed general business pains. Told what is sold, it
      // is asked to justify why this company, its segment and its industry need
      // it, including the regulation and compliance that applies where they are.
      const pitch = sellerPitch(results.solution);
      const where = [id.profile?.state, id.profile?.country].filter(Boolean).join(', ');
      const need = pitch ? `\n\nWHAT THE REP SELLS: ${pitch}\n`
        + 'Every pain you list must be a reason THIS company (company level), companies like it (sub-industry level) or its whole industry (industry level) needs what is sold. '
        + 'Make the case: assume the need is real and find the specific reasons for it. '
        + `Include the regulation, compliance and audit obligations that apply to this industry${where ? ` in ${where}` : ''} where they bear on what is sold. `
        + 'Company-level reasons may only use facts from the company atoms; sub-industry and industry reasons may use segment patterns and regulation. Never invent incidents.' : '';
      return brain.painIntel.extractPainPoints(
        {
          name: id.name,
          summary: `${attached ? `${id.summary}\n\nMATERIAL THE REP PROVIDED:\n${attached}` : id.summary}${need}`,
          atoms: id.atoms,
        },
        {
          industry: id.industry || input.industry || null,
          // painIntel accepts a subindustry and had never been given one.
          subindustry: id.subindustry || null,
          // No targetTitle. The pains belong to the COMPANY: a CEO build and a
          // CTO build at the same company must share one set, and each pain
          // already names the two personas who own it.
          // Twelve pains, each with two personas, is far more than the 4000 token
          // default. Once the writer was told what is sold the answer ran longer,
          // was cut off, and the whole step failed after two slow attempts.
          maxTokens: 14000,
        },
      );
// <<<
};
module.exports = { run, sellerPitch };
