// hydrate.js — one URL in, a complete lead out.
//
// Paste a customer URL. Specialist agents fan out, each doing the one thing it
// is good at, and what comes back is the whole lead page: who they are, what is
// happening to them, what hurts, what to ask, what to say, and the nine touches
// that follow.
//
// ─── WHY THIS IS A GRAPH AND NOT A SCRIPT ────────────────────────────────────
//
// The agents have real dependencies. Pain cannot be extracted before we know who
// the company is. Strategy cannot be chosen before the pain is known. The
// discovery blocks and the drip both hang off the chosen strategy, and the call
// touches must reference the emails that will already have been sent.
//
// But the cheap evidence-gathering — DNS, headers, job postings, news, filings —
// depends on nothing at all and should never wait behind an LLM call. So agents
// declare what they NEED, and the runner executes them in waves: everything
// whose dependencies are satisfied goes at once.
//
// A typical lead runs four waves, and the first one is free.
//
// ─── FAILURE IS PER-AGENT, NEVER GLOBAL ──────────────────────────────────────
//
// Any one of these can fail — a site 404s, a model times out, Brave is down. A
// pipeline that aborts on the first failure produces nothing from a run that
// mostly worked. So each agent's failure is recorded against that agent, its
// dependents are skipped, and everything independent of it still lands. A lead
// with a call script and no drip is worth having; a lead with nothing is not.
//
// ─── THIS IS THE EXPENSIVE PATH ──────────────────────────────────────────────
//
// Five or six LLM calls, some of them large. It runs ONCE per account, on the
// cron or on demand, and everything it produces is stored. The lead page reads.
// Nothing here is ever on the path of a rep who is about to dial.

'use strict';

const brain = require('./brain');
const db = require('./db');
const llm = require('./llm');
const tde = require('@drix/company-research/src/tde-client');
const sanitize = require('@drix/support/src/sanitize');
const sdrProducts = require('./sdr-products');
const usage = require('./usage');
const plays = require('@drix/call-card/src/plays');
const cardQc = require('@drix/support/src/cardqc');
const cadence = require('@drix/cadence/src/cadence');
const consequence = require('@drix/consequence/src/consequence');
const agentCache = require('./agent-cache');
const brand = require('@drix/support/src/brand');
const sources = require('@drix/support/src/sources');
const { normalizeProfile } = require('@drix/company-research/src/company-profile');
const firmographics = require('@drix/company-research/src/firmographics');
const roleProfile = require('@drix/role-research/src/role-profile');
const strategyCore = require('@drix/support/src/strategy-core');
const mail = require('@drix/support/src/mail-client');
const personClient = require('@drix/support/src/person-client');
const { pulseCompany } = require('@drix/company-signals/src/pulse');
const { extractDomain } = require('@drix/company-signals/src/signals');
const { scoreIcpFit, canonicalHash, packForSeller } = require('@drix/support/src/packs');

const BRAVE_API_KEY = process.env.BRAVE_API_KEY || '';

/**
 * The specialists. Each declares what it needs, and produces one named thing.
 *
 * `optional: true` means dependents may run without it — a missing solution
 * profile makes the copy thinner, it does not make it impossible.
 */

/**
 * The sending identity for the drip, from the territory that owns this build.
 *
 * A failure here must cost the drip its engine of record, not the whole lead,
 * so it degrades to no sender and mail-client says plainly that it was skipped.
 */
async function senderIdentity(territoryId) {
  if (!territoryId) return {};
  try {
    const territory = await db.getTerritory(territoryId);
    return {
      senderDomain: mail.senderDomainFor(territory),
      repEmail: territory?.rep_email || null,
    };
  } catch (e) {
    console.warn(`[hydrate] could not resolve the sending identity: ${e.message}`);
    return {};
  }
}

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

// The solution profile with the operator's brief on it (or the brief alone when
// there is no solution page). Every writer that reads the solution then reads
// the brief: the pains, the strategies, and everything built on them.
function withBrief(solution, brief) {
  if (!brief) return solution;
  return { ...(solution || {}), operator_brief: brief };
}

/**
 * Which deliverables a caller asked for, or null for "everything" (every build
 * before the handoff could choose). Keys: drip, questions, linkedin, calls,
 * card, landing. Nothing ticked is a research-only build: the company, the
 * pains and the five strategies, with no content written.
 */
function wantsFrom(deliverables) {
  if (!deliverables || typeof deliverables !== 'object') return null;
  const w = {
    drip: Boolean(deliverables.drip),
    // How much of each sequence is kept. "First only" is a delivery choice, so
    // the whole sequence is still written and the first of it is what is kept.
    drip_count: deliverables.drip_first_only ? 1 : 5,
    linkedin_count: deliverables.linkedin_first_only ? 1 : 3,
  };
  for (const k of ['questions', 'linkedin', 'calls', 'card', 'landing']) w[k] = Boolean(deliverables[k]);
  // LinkedIn only: four standalone messages INSTEAD of the email campaign and
  // its three paired touches. Either/or, so one person never reads two
  // different arguments from the same rep.
  w.linkedin_solo = Boolean(deliverables.linkedin_solo);
  if (w.linkedin_solo) {
    w.drip = false;
    w.linkedin = false;
    w.linkedin_count = deliverables.linkedin_first_only ? 1 : 4;
  }
  return w;
}

/**
 * The agents a build needs for what was asked. A drip alone needs the company,
 * the pain, the angle and what is sold, and nothing that feeds the call card
 * or the prospect page.
 */
function agentsFor(wants) {
  if (!wants || wants.card) return AGENTS;
  const keep = new Set(['identity', 'sources', 'solution', 'pain', 'strategy', 'cadence', 'person', 'role']);
  // A research-only build (nothing to write yet, the strategies come first) still
  // gathers the signals and the forward look: the content is written later, from
  // the strategy the rep picks, and it must be grounded in them.
  const researchOnly = !(wants.drip || wants.linkedin || wants.linkedin_solo || wants.calls || wants.questions || wants.landing);
  if (researchOnly || wants.linkedin || wants.linkedin_solo || wants.calls || wants.questions) { keep.add('signals'); keep.add('direction'); }
  // The call card carries the objections. A research-only build (the strategies come first) is the
  // one that writes nothing else, so it builds the card too: the Objections panel then opens with
  // five on it instead of empty. A build that writes content still skips it.
  if (researchOnly) keep.add('card');
  return AGENTS.filter(a => keep.has(a.id));
}

const DIRECTION_FALLBACK_PROMPT = `You help a sales rep who is about to approach a company that has published nothing forward looking. Give the rep up to 5 themes that are commonly changing or pressing for companies in this sub-industry and industry, and that matter to what the rep sells.

HARD RULES:
- This is a pattern for companies LIKE them, never a finding about this company. Do not say what this company does, plans, lacks or suffers.
- Do not give a specific date, a dollar figure, a percentage, a named regulation, a named incident or a named competitor unless it is widely and firmly known. If unsure, describe the theme without it.
- "how_to_raise_it" is a question the rep can ask ("How are you thinking about X as it gets more attention?"), never a statement that implies a gap.
- Plain words. No em dashes or en dashes.

Return ONLY {"themes":[{"what":"<the theme in one sentence>","level":"industry"|"sub-industry","timeframe":"<ongoing, or a rough horizon>","why_it_matters":"<one sentence on why it matters to what the rep sells>","how_to_raise_it":"<a question>"}]}`;

const AGENTS = [

  {
    id: 'identity',
    label: 'Getting company research from TDE',
    needs: [],
    // Never archived here. TDE owns the research and keeps its own cache current,
    // so every build asks it (seconds when TDE has it). When TDE's facts change,
    // this output changes, and every agent built on it misses and rewrites.
    cache: false,
    // TDE is the shared DRiX engine and it is keyed by URL, so an entity any
    // other DRiX product has already warmed is warm here for free.
    async run({ input }) {
      try {
        return await tde.getCompanyProfile(input.url, input.company_name);
      } catch (e) {
        // Only a build that was told what to make may fall back, and only onto
        // research the caller supplied. A default build still fails loudly.
        const supplied = (input.sources?.corpus || []).map(c => c.text).filter(Boolean).join('\n');
        if (!input.deliverables || !input.company_name || !supplied) throw e;
        console.warn(`[hydrate] TDE had no profile for ${input.url}; using the supplied research (${e.message})`);
        return { name: input.company_name, summary: supplied, atoms: [], industry: null, subindustry: null, profile: null };
      }
    },
  },

  {
    id: 'brand',
    label: 'Taking their colours',
    needs: [],
    optional: true,
    // The lead page wears the prospect's own brand, so a rep knows whose page
    // they are looking at before reading a word. Costs one HTML fetch and no
    // LLM call, so it rides in the free first wave.
    async run({ input }) {
      const found = await brand.readBrand(input.url);
      const palette = brand.paletteFrom(found.colour, brand.PAGE_BG);
      return { ...palette, logo: found.logo, source: found.source, confidence: found.confidence };
    },
  },

  {
    id: 'sources',
    label: 'Reading what you attached',
    needs: [],
    optional: true,
    // Whatever the rep handed over beyond the website: an RFP, a deck, the
    // annual report, their CEO's talk. Parsed here for the prompt, and pushed
    // into TDE so the next run has them as atoms rather than as raw text.
    async run({ input }) {
      const collected = input.sources || { corpus: [], to_ingest: [], failed: [] };
      for (const url of (collected.to_ingest || [])) {
        // Fire and forget — TDE already ingests pages and transcribes video, and
        // a rep should not wait on it to see their lead.
        tde.warmAsync(url, input.company_name);
      }
      return collected;
    },
  },

  {
    id: 'signals',
    label: 'Watching for triggers',
    needs: [],
    // Costs no LLM call, so it never waits behind one. This is the layer that
    // finds the dated, specific thing that makes a call worth making today.
    async run({ input }) {
      const domain = extractDomain(input.url);
      const pulse = await pulseCompany(domain, input.company_name, {
        braveKey: BRAVE_API_KEY,
        signalPack: packForSeller(input.solution_url, input.signal_pack),
      });
      return { domain, signals: pulse.signals, cost: pulse.cost };
    },
  },

  {
    id: 'solution',
    label: 'Reading what you sell',
    needs: [],
    optional: true,
    async run({ input }) {
      if (!input.solution_url) return withBrief(null, input.brief);
      // The Arctic Wolf SDR page: the product the rep chose, or the whole line.
      // Both come from the preloaded product pages, not the company homepage.
      if (input.sdr?.focus_product) {
        const prod = sdrProducts.byName(input.sdr.focus_product);
        if (prod) { try { return await sdrProducts.loadProduct(prod); } catch (e) { console.warn(`[hydrate] product ${prod.name}: ${e.message}`); } }
      } else if (input.sdr?.portfolio) {
        const line = await sdrProducts.portfolioSolution();
        if (line) return line;
      }
      return withBrief(await tde.getSolution(input.solution_url, llm.callLLM), input.brief);
    },
  },

  {
    id: 'pain',
    label: 'Working out what hurts',
    // solution is optional: with it, the pains are the case for why this company,
    // its segment and its industry NEED what is sold; without it they are generic.
    needs: ['identity', 'sources', 'solution'],
    async run({ results, input }) {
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
    },
  },

  {
    id: 'strategy',
    label: 'Choosing the angle',
    needs: ['identity', 'pain', 'solution'],
    optional: true,
    // Persona x pain. Everything downstream anchors on this, which is what stops
    // the emails, the LinkedIn note and the call telling three different stories.
    async run({ results, input }) {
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
    },
  },

  {
    id: 'role',
    label: 'Profiling who you are speaking with',
    needs: ['identity', 'strategy'],
    optional: true,
    // role-profile.js keeps its own cache, keyed by the role and the company's
    // shape rather than this URL, so every bank of this size shares one CISO.
    cache: false,
    // Every title the build was handed, not just the first: the other doors
    // into the account are people too, and a rep opening one needs the same
    // read on them. The page's own title comes first.
    async run({ results, input }) {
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
    },
  },

  {
    id: 'cadence',
    optional: true,
    label: 'Writing the sequence',
    // direction is what the company has SAID it is doing, and it is the only
    // source of forward looking events in the build. LinkedIn opens on what is
    // happening at the company rather than on the product, so without it the
    // four messages have nothing recent to be relevant to and fall back on the
    // pain hypothesis, which is exactly how they started reading as pitches.
    //
    // It is optional and stays optional: a company with no filings is the
    // common case. Listing it here costs wall clock when direction is the
    // slowest agent, and that is the trade for messages that are about them.
    needs: ['identity', 'pain', 'strategy', 'solution', 'signals', 'direction', 'person'],
    // Pain, questions, the five emails, then the LinkedIn and call touches that
    // Brain does not produce — the channels DRiX Engage exists to add.
    async run({ results, input }) {
      const signals = plays.summarizeSignals(signalsFromPulse(results.signals?.signals));
      const base = {
        account: {
          domain: results.signals?.domain || extractDomain(input.url),
          company_name: results.identity.name,
          employee_count: input.employee_count || results.identity.employee_estimate || null,
          industry: results.identity.industry || null,
          summary: results.identity.summary,
          atoms: results.identity.atoms || [],
        },
        contact: personClient.withBackground(input.contact, results.person),
        solution: results.solution || null,
        signals,
        painGroups: results.pain,
        // What they have said they are doing, and what is dated and coming for
        // their segment. Optional, so this is frequently null and every reader
        // of it has to survive that.
        // The sector fallback is stripped: it is a guess about companies like them, for the page only.
        direction: withoutFallback(results.direction),
        // An account that already has a play keeps it: a build naming a new
        // role is written off the play the account is already running.
        chosenStrategy: input.lock?.chosenStrategy || results.strategy?.chosen || null,
        profile: results.identity.profile,
        // All five, not just the chosen one. strategyIntel has always generated
        // five and only the first was ever used, so four were paid for and
        // thrown away on every single run.
        strategies: input.lock?.strategies || results.strategy?.all || null,
        // What the other roles at this company are already being told, so this
        // role's copy reinforces it.
        otherRoles: input.lock?.otherRoles || null,
        // Whose emails these are. Without it, mail-client returns null before
        // it makes a request, which is why DRiX Mail was never called from the
        // lead page and every drip a rep has seen came from the fallback
        // writer. The territory holds the rep, so it is loaded for this alone.
        ...(await senderIdentity(input.territory_id)),
      };

      const wants = wantsFrom(input.deliverables);
      const primary = await cadence.buildCadence({ ...base, only: wants }, llm.callLLM);
      if (!primary) return primary;
      // A build that did not ask for the whole kit writes to the one named
      // contact. The second role is a full extra generation nobody asked for.
      // The secondary role is written only when the rep presses its button on the
      // lead page (POST /api/sdr/track/select). The build writes the main role.
      const AUTO_SECOND_TRACK = false;
      if (!AUTO_SECOND_TRACK) return primary;

      // Both roles, written now rather than behind a button.
      //
      // The second track used to be generated on demand, which was the right
      // call when it was one press among several. It is not: a rep should open
      // an account and find both threads ready, because the whole point of two
      // ways in is that they are worked at the same time. Nothing about a
      // button makes that more likely to happen.
      //
      // Costs a second full generation. That is the deliberate trade: the
      // alternative is a rep who never presses it and works one door.
      const chosen = results.strategy?.chosen || null;
      // The analysis's own recommended secondary title wins when one was sent.
      const secondary = input.contact?.rec_secondary
        || chosen?.ways_in?.secondary?.title
        || (primary.strategies || []).find(st => st.id === chosen?.id)?.ways_in?.secondary?.title
        || null;

      if (!secondary) return primary;

      try {
        const second = await cadence.buildCadence(
          // `only` keeps the either/or: LinkedIn only never grows an email campaign here.
          { ...base, only: wants, contact: { name: null, title: secondary } }, llm.callLLM);
        if (second) {
          primary.tracks = {
            ...(primary.tracks || {}),
            // Only what is written TO a person. The pain, the profile and the
            // strategies describe the COMPANY and are the same either way.
            [secondary]: {
              role: secondary,
              strategy_id: chosen?.id || null,
              questions: second.questions || [],
              calls: second.calls || [],
              drip: second.drip || [],
              drip_source: second.drip_source || null,
              drip_warnings: second.drip_warnings || [],
              linkedin_drip: second.linkedin_drip || null,
              built_at: new Date().toISOString(),
            },
          };
        }
      } catch (e) {
        // One door ready beats a failed build. The button remains as the retry.
        console.warn(`[hydrate] second track (${secondary}) failed: ${e.message}`);
      }

      return primary;
    },
  },

  {
    id: 'direction',
    label: 'Reading what they said they will do',
    // identity for the company, industry and location. solution because both
    // tiers have to judge relevance TO WHAT WE SELL, and without it they return
    // statements useful to some other seller: tax-rate guidance and branch
    // signage rules for a security vendor.
    //
    // Still does not wait on pain. Forward and backward looking are independent
    // questions and serialising them would add minutes for nothing.
    needs: ['identity', 'solution'],
    // Optional. A company with no filings is the common case, not a failure,
    // and it must never block the card.
    optional: true,
    async run({ results, input }) {
      const p = results.identity?.profile || {};
      let out = await tde.getDirection({
        companyName: results.identity?.name || input.company_name,
        domain: results.signals?.domain || extractDomain(input.url),
        industry: p.industry || results.identity?.industry || null,
        subindustry: p.subindustry || null,
        // Jurisdiction matters more than it looks. Without it the industry tier
        // returned a UK PRA rule for an Arkansas bank, which makes a rep sound
        // less informed than saying nothing at all.
        country: p.country || null,
        region: [p.state, p.country].filter(Boolean).join(', ') || null,
        // Who we are and what we sell. This is what turns a generic feed of
        // forward looking statements into a short list a rep can open on.
        sellerSells: sellerPitch(results.solution),
        sellerTopic: results.solution?.category
          || results.solution?.industry
          || null,
      });
      // getDirection resolves to null only when the call itself failed
      // (timeout, 402, network) — a genuine "nothing found" comes back as
      // {found:false,...}. Returning null here would cache that failure
      // forever as the account's permanent answer; throw so it is retried.
      if (!out) throw new Error('Direction lookup failed; not caching an empty result');
      // TDE answered, but its own search or read of the documents failed. The
      // industry tier may still be good, so keep the answer for this build,
      // and never archive it: the next build must look again rather than
      // serve "we could not read them" as what the company said for a month.
      if (out.company?.failed) out = { ...out, uncacheable: true };

      // Nothing from the company or its industry in the public record is common (private companies,
      // small ones), and an empty panel leaves the rep with nothing to open on. So the rep also gets
      // guidance for the sub-industry and industry, written from general knowledge and labelled as
      // exactly that. It is shown on the page only. It is never handed to the outbound copy, so a
      // guess about a sector cannot turn into a claim in an email.
      if (!(out.industry || []).length) {
        try {
          const g = await llm.callLLM(DIRECTION_FALLBACK_PROMPT, JSON.stringify({
            company: results.identity?.name || input.company_name,
            industry: p.industry || results.identity?.industry || null,
            subindustry: p.subindustry || null,
            region: [p.state, p.country].filter(Boolean).join(', ') || null,
            seller_sells: sellerPitch(results.solution),
          }), { maxTokens: 3000, temperature: 0.3, retries: 1 });
          const themes = (Array.isArray(g?.themes) ? g.themes : [])
            .filter(t => t && t.what && t.how_to_raise_it).slice(0, 5);
          if (themes.length) {
            out = { ...out, fallback: sanitize.scrub({ themes, basis: 'general knowledge of the sector, not a filing' }) };
          }
        } catch (e) {
          // Its failure must not turn a valid "nothing found" into an error.
          console.warn(`[hydrate] direction fallback failed: ${e.message}`);
        }
      }
      return out;
    },
  },

  {
    id: 'person',
    label: 'Reading their career',
    // identity for the company's NAME, which is what the search filters on.
    needs: ['identity'],
    // Optional. Most builds have no named contact, and a person LinkedIn cannot
    // place is the common case for the rest. Neither may block the card.
    optional: true,
    async run({ results, input }) {
      const out = await personClient.jobHistory({
        name: input.contact?.name,
        company: results.identity?.name || input.company_name,
      });
      if (out.found) console.log(`[hydrate] career found for the contact at ${extractDomain(input.url)}: ${out.employment_history.length} role(s)`);
      return out;
    },
  },

  {
    id: 'card',
    label: 'Writing the call card',
    needs: ['identity', 'signals', 'pain', 'solution', 'person'],
    async run({ results, input }) {
      const signals = signalsFromPulse(results.signals?.signals);
      const solution = results.solution || {};
      const card = await plays.buildCard({
        account: {
          domain: results.signals.domain,
          company_name: results.identity.name,
          employee_count: input.employee_count || results.identity.employee_estimate || null,
          summary: results.identity.summary,
          industry: results.identity.industry,
        },
        contact: personClient.withBackground(input.contact, results.person),
        signals,
        solution,
        profile: results.identity.profile,
        painGroups: results.pain,
        battlecards: (solution.atoms || []).filter(a => a.type === 'battlecard' || a.competitor),
        signalPack: packForSeller(input.solution_url, input.signal_pack),
      }, llm.callLLM);
      if (!card) throw new Error('card generation returned nothing usable');
      return card;
    },
  },

  {
    id: 'qc',
    label: 'Fact-checking every word',
    // Now waits for the sequence as well as the card, which is why it is last.
    // It used to need only the card, so it reported "Fact-checking it" as done
    // while the emails were still being written, and then never looked at them.
    // The emails are the half that gets forwarded to someone who knows the
    // answer, and they were the half nothing verified.
    //
    // cadence is optional here: a failed sequence must still leave the card
    // checked, because a checked card and no emails beats an unchecked card.
    needs: ['card', 'cadence'],
    async run({ results }) {
      const cad = results.cadence || {};
      return cardQc.runCardQualityChecks(results.card, {
        drip: cad.drip || [],
        linkedin: cad.linkedin || [],
        call_beats: cad.calls?.[0]?.beats || [],
        title: results.card.contact?.title || null,
        company_name: results.identity.name,
        company_profile: results.identity.profile,
        company_summary: results.identity.summary,
        domain: results.signals.domain,
        signals: results.card.signals_used,
        contact: results.card.contact,
        solution_proof_points: results.solution?.proof_points || [],
        battlecard_points: results.card.incumbent_vendors || [],
      }, llm.callLLM);
    },
  },
];

// The pulse returns { key: {hash, label, payload} }; the card builder and the
// consequence layer both want it keyed with changed_at attached.
function signalsFromPulse(pulseSignals = {}) {
  const map = {};
  for (const [key, sig] of Object.entries(pulseSignals || {})) {
    map[key] = { label: sig.label, payload: { label: sig.label, ...sig.payload }, changed_at: new Date() };
  }
  return map;
}

/**
 * Run the graph.
 *
 * @param input     { url, solution_url?, company_name?, contact?, employee_count?, signal_pack? }
 * @param onProgress fn({ agent, state, elapsed_ms, error }) — called as each finishes
 * @returns { results, agents, ok, elapsed_ms }
 */
async function hydrate(input, onProgress = () => {}) {
  if (!input?.url) throw new Error('hydrate: url is required');
  const started = Date.now();
  const agents = agentsFor(wantsFrom(input.deliverables));
  const active = new Set(agents.map(a => a.id));
  const needsOf = (a) => a.needs.filter(n => active.has(n));

  const results = {};
  const status = Object.fromEntries(agents.map(a => [a.id, { state: 'waiting', label: a.label }]));
  const done = new Set();
  const failed = new Set();

  const report = (id, patch) => {
    status[id] = { ...status[id], ...patch };
    onProgress({ agent: id, ...status[id] });
  };

  // Waves: everything whose dependencies are satisfied goes at once. The first
  // wave is identity + signals + solution — and signals costs no LLM call, so
  // the evidence gathering never waits behind a generation.
  let guard = 0;
  while (done.size + failed.size < agents.length && guard++ < agents.length + 2) {
    const ready = agents.filter(a =>
      status[a.id].state === 'waiting'
      && needsOf(a).every(n => done.has(n) || (failed.has(n) && isOptional(n))));

    const blocked = agents.filter(a =>
      status[a.id].state === 'waiting'
      && needsOf(a).some(n => failed.has(n) && !isOptional(n)));
    for (const a of blocked) {
      failed.add(a.id);
      report(a.id, { state: 'skipped', error: `needs ${needsOf(a).filter(n => failed.has(n)).join(', ')}` });
    }

    if (!ready.length) break;

    await Promise.all(ready.map(async (agent) => {
      const t0 = Date.now();
      report(agent.id, { state: 'running' });
      try {
        // What this agent is actually being given. Hashing it is what makes
        // invalidation automatic: when the pulse finds a new job posting, the
        // card's inputs change and it regenerates, while identity, solution and
        // pain all still hit because nothing THEY were given moved.
        const inputs = agentInputs(agent, results, input);
        const useCache = agent.cache !== false && !input.force;

        if (useCache) {
          const hit = await agentCache.get(agent.id, input.url, inputs);
          if (hit) {
            results[agent.id] = hit.payload;
            done.add(agent.id);
            report(agent.id, { state: 'cached', elapsed_ms: Date.now() - t0, cached_at: hit.cached_at });
            return;
          }
        }

        // Every model call inside this agent is attributed to it. The agents
        // run concurrently, so this has to be async context rather than a
        // shared variable, which would credit whichever finished last.
        results[agent.id] = await usage.as(agent.id, { account_id: input.url },
          () => agent.run({ results, input }));
        if (useCache && !results[agent.id]?.uncacheable) await agentCache.put(agent.id, input.url, inputs, results[agent.id]);
        done.add(agent.id);
        report(agent.id, { state: 'done', elapsed_ms: Date.now() - t0 });
      } catch (e) {
        failed.add(agent.id);
        // Recorded against this agent and nowhere else. Everything independent
        // of it still lands.
        report(agent.id, { state: 'failed', error: e.message, elapsed_ms: Date.now() - t0 });
        console.warn(`[hydrate] ${agent.id} failed: ${e.message}`);
      }
    }));
  }

  const cached = Object.values(status).filter(s => s.state === 'cached').length;
  const generated = Object.values(status).filter(s => s.state === 'done').length;
  if (cached) console.log(`[hydrate] ${cached} agent(s) served from the archive, ${generated} generated`);

  return {
    results,
    agents: status,
    from_archive: cached,
    // A lead is useful if we know who they are and have something to say.
    ok: done.has('identity') && (done.has('card') || done.has('cadence')),
    elapsed_ms: Date.now() - started,
  };
}

// The cache key's input side: everything this agent will read. Dependencies by
// their outputs, plus the parts of the request that change what it produces.
// Deliberately explicit — hashing the whole `input` blob would mean an unrelated
// field like territory_id busting every entry.
// THE COMPANY LOCK. These steps describe the company and what is sold to it,
// never the person being written to, so who the contact is (and which channels
// the rep asked for) stays out of their key. A CEO build and a CTO build at the
// same company, for the same vendor, share one pain list and one set of plays.
const COMPANY_LEVEL = new Set(['identity', 'brand', 'sources', 'signals', 'solution', 'pain', 'strategy', 'direction']);

function agentInputs(agent, results, input) {
  const company = COMPANY_LEVEL.has(agent.id);
  return {
    revision: 2,
    // person counts only when someone was found. A build with no named contact
    // must keep the card and the sequence it already has cached.
    deps: Object.fromEntries(agent.needs
      .filter(n => n !== 'person' || results.person?.found)
      .map(n => [n, n === 'direction' ? withoutFallback(results.direction) : results[n] ?? null])),
    url: input.url,
    solution_url: input.solution_url || null,
    title: company ? undefined : input.contact?.title || null,
    contact: company ? undefined : input.contact || null,
    company_name: input.company_name || null,
    employee_count: input.employee_count || null,
    sources: ['sources', 'identity'].includes(agent.id) ? input.sources || null : undefined,
    signal_pack: packForSeller(input.solution_url, input.signal_pack),
    // Present only when the caller chose, so builds that never chose keep the
    // cache entries they already have.
    ...(input.deliverables && !company ? { deliverables: input.deliverables } : {}),
    // A role added to an account with a play is written off that play and
    // against what the other roles are hearing, so it is its own entry.
    ...(agent.id === 'cadence' && input.lock ? { lock: input.lock } : {}),
    // SDR builds differ by how the contact came to us and by the product-led
    // strategies, so they get their own cache entries.
    ...(input.sdr && ['solution', 'pain', 'strategy'].includes(agent.id) ? { sdr: input.sdr } : {}),
    // The solution profile now carries each atom's text (fact_atoms). Entries
    // cached before that have none, so they must not be served for it.
    ...(agent.id === 'solution' ? { fact_atoms: 1 } : {}),
    // A Custom brief changes what is sold, so the solution gets its own entry,
    // and everything downstream follows through its deps.
    ...(agent.id === 'solution' && input.brief ? { brief: input.brief } : {}),
    // Strategy sets cached before the five-strategy rule may hold only two.
    ...(agent.id === 'strategy' ? { five: 1 } : {}),
    // Strategies cached before stem matching lost their second role when the label missed the pain title.
    ...(agent.id === 'cadence' ? { pain_match: 2 } : {}),
    // Direction cached before the sector fallback has none.
    ...(agent.id === 'direction' ? { sector_fallback: 1 } : {}),
    // A card cached before five objections has three.
    ...(agent.id === 'card' ? { objections: 5 } : {}),
  };
}

// Direction as the writers see it: the sector fallback removed, so a guess about
// the sector never reaches an email, and the card's cache key does not depend on it.
function withoutFallback(direction) {
  if (!direction) return null;
  const { fallback, ...rest } = direction;
  return rest;
}

function isOptional(id) {
  return Boolean(AGENTS.find(a => a.id === id)?.optional);
}

/**
 * Hydrate a URL and persist everything, creating the account if it is new.
 * This is what the "paste a URL" button calls.
 */
/**
 * The role a build adds to an account that is already being worked, or null.
 *
 * An account with a play and copy for one role, built again naming a different
 * title, is the same company with a second person in it. That person is
 * written off the play the account already runs, as a role tab, and the first
 * role's copy is left exactly as it was. Null means build as normal: a new
 * account, an account with nothing written, or the same role again.
 */
function roleToAdd(stored, title) {
  const s = stored || {};
  const t = String(title || '').replace(/\s+/g, ' ').trim();
  if (!t || !(s.strategies || []).length) return null;
  const hasCopy = (s.drip || []).length || (s.questions || []).length || (s.calls || []).length
    || s.linkedin_drip || s.linkedin_solo;
  const primary = s.recipient?.title || Object.keys(s.role_arcs || {})[0] || null;
  if (!hasCopy || !primary) return null;
  const same = (a, b) => roleProfile.roleKey(a) === roleProfile.roleKey(b);
  if (same(t, primary)) return null;
  // Spelled the way the account already knows it, so it lands on the same tab.
  const chosen = s.strategies.find(st => st.id === s.chosen_strategy_id) || s.strategies[0];
  const known = [...Object.keys(s.tracks || {}), ...Object.keys(s.linkedin_solo_roles || {}),
    ...Object.keys(s.role_arcs || {}), chosen?.ways_in?.primary?.title, chosen?.ways_in?.secondary?.title].filter(Boolean);
  return known.find(k => same(k, t)) || t;
}

async function hydrateAndStore(input, onProgress) {
  // A new role on an account already being worked: write it off the play the
  // account runs, against what the other roles are hearing.
  let addingRole = null;
  let lock = null;
  if (db.isConfigured() && input.territory_id && input.contact?.title) {
    const prior = (await db.getCadence(db.sdrAccountId(input.territory_id, extractDomain(input.url))))?.cadence || null;
    addingRole = roleToAdd(prior, input.contact.title);
    if (addingRole) {
      lock = {
        chosenStrategy: prior.strategies.find(st => st.id === prior.chosen_strategy_id) || prior.strategies[0],
        strategies: prior.strategies,
        otherRoles: strategyCore.otherRolesFrom(prior, addingRole),
      };
      console.log(`[hydrate] ${extractDomain(input.url)}: adding ${addingRole} to the play already running`);
    }
  }

  const out = await hydrate(lock ? { ...input, lock } : input, onProgress);
  const r = out.results;
  const domain = r.signals?.domain || extractDomain(input.url);

  if (!db.isConfigured()) return { ...out, stored: false, domain };

  const territoryId = input.territory_id;
  const accountId = db.sdrAccountId(territoryId, domain);

  const fit = scoreIcpFit({
    employeeCount: input.employee_count ?? r.identity?.employee_estimate ?? null,
    employeeRange: r.identity?.profile?.employee_range || null,
    openRoles: r.signals?.signals?.open_roles?.payload?.roles || [],
    profile: r.identity?.profile || null,
    signalPack: packForSeller(input.solution_url, input.signal_pack),
  });

  await db.upsertAccounts(territoryId, [{
    domain, company_name: r.identity?.name || null, fit_score: fit.score,
    employee_count: input.employee_count ?? r.identity?.employee_estimate ?? null,
  }]);
  await db.updateAccountFit(accountId, fit.score,
    input.employee_count ?? r.identity?.employee_estimate ?? null);

  for (const [key, sig] of Object.entries(r.signals?.signals || {})) {
    await db.upsertSignal(accountId, key, sig.hash, { label: sig.label, ...sig.payload });
  }
  await db.markAccountPulsed(accountId);

  // The card is written to the account's first role. A role added later does
  // not replace it.
  const keepCard = addingRole && (await db.getCard(accountId))?.card;
  if (r.card && !keepCard) await db.saveCard(accountId, r.card, r.qc || { pass: null, checks: [], issue_count: 0 });
  // Seed the objection library from the card, so predicted objections exist
  // as rows and can start accumulating evidence before a rep types anything.
  await db.seedObjectionsFromCard(accountId, r.card, canonicalHash);
  // The brand rides along in the cadence blob rather than earning its own table
  // — it is one small object read at exactly the same moment.
  if (r.identity || r.cadence || r.brand) {
    const stored = (await db.getCadence(accountId))?.cadence || {};
    const company = r.identity?.profile ? normalizeProfile(r.identity.profile) : null;

    // TDE only establishes what the company's own site states, which is right,
    // and is why a bank's page can come back with no headquarters and no
    // headcount. Those facts exist, just not in that corpus. Look them up in a
    // corpus that states them, and record only what a source says in words.
    if (company) {
      try {
        const found = await firmographics.fill({
          profile: company,
          account: { company_name: company.company_name || input.company_name, domain },
          callLLM: llm.callLLM,
        });
        if (found) {
          Object.assign(company, found.patch);
          // Where each one came from, so a rep can check a number before they
          // say it on a call rather than trusting the page.
          company.fact_evidence = found.evidence;
          company.facts_from_search = found.filled;
          company.status = company.description ? (company.gaps.length ? 'partial' : 'complete') : company.status;
        }
      } catch (e) {
        // A missing field is a worse page. A failed build is no page at all.
        console.warn(`[hydrate] firmographic fill failed for ${domain}: ${e.message}`);
      }
    }
    // ADDING A ROLE. The new role's copy goes under its own tab; the account's
    // first role, its play and its pains are left exactly as they were.
    const c = r.cadence || null;
    const writes = Boolean(c) && (!c.requested || Object.values(c.requested).some(Boolean));
    const added = addingRole && writes ? (c.requested?.linkedin_solo
      ? { linkedin_solo_roles: { ...(stored.linkedin_solo_roles || {}), [addingRole]: c.linkedin_drip || null } }
      : { tracks: { ...(stored.tracks || {}), [addingRole]: {
        role: addingRole,
        strategy_id: c.chosen_strategy_id || null,
        questions: c.questions || [],
        calls: c.calls || [],
        drip: c.drip || [],
        drip_source: c.drip_source || null,
        drip_warnings: c.drip_warnings || [],
        linkedin: c.linkedin || [],
        linkedin_drip: c.linkedin_drip || null,
        facet_map: c.facet_map || null,
        built_at: new Date().toISOString(),
      } } }) : null;
    const saved = cadence.preserveCompanyFields(stored, addingRole ? stored : { ...stored, ...(r.cadence || {}) }, {
      ...(added || {}),
      ...(company ? { profile: company } : {}),
      // Where they said they are going. A property of the COMPANY, not of the
      // play, so it rides in the cadence blob alongside the profile and
      // survives a strategy switch rather than being regenerated for nothing.
      ...(r.direction ? { direction: r.direction } : {}),
      // A research-only build is waiting for a strategy to be picked. Anything an
      // earlier run wrote for this account must not show as if it belonged to the
      // new strategies (ids like s1 can mean a different play each run).
      // When the strategies came from the archive they ARE the same plays, so what
      // was written for them is kept and picking one again costs nothing.
      ...(!addingRole && r.cadence && r.cadence.requested && !Object.values(r.cadence.requested).some(Boolean)
        && out.agents?.strategy?.state !== 'cached'
        ? { linkedin_drip: null, landing: null, tracks: {}, built_strategy_ids: [], strategy_content: {} }
        : {}),
    });
    await db.saveCadence(accountId, {
      ...saved,
      brand: r.brand || stored.brand || null,
      // Who the contact is. Kept from an earlier build when this one found nobody.
      // A role added later is someone else, so the first contact's career stays.
      person: r.person?.found && !(addingRole && stored.person) ? r.person : stored.person || null,
      // What is being sold, by name, for the strip at the top of the lead page.
      solution_name: String(r.solution?.name || '').trim() || stored.solution_name || null,
      // Who they are speaking with, by role. Added to, never replaced: a
      // profile written for another role on this account is still true.
      role_profiles: {
        ...(stored.role_profiles || {}),
        ...Object.fromEntries((Array.isArray(r.role) ? r.role : []).map(x => [roleProfile.roleKey(x.title), x])),
      },
    });
    if (company) await db.upsertSignal(accountId, 'company_profile', canonicalHash(company), {
      label: 'Company profile', profile: company, digest: r.identity.summary,
      atoms: r.identity.atoms || [],
    });
  }

  return { ...out, stored: true, account_id: accountId, domain, fit, ...(addingRole ? { added_role: addingRole } : {}) };
}

module.exports = { hydrate, hydrateAndStore, AGENTS, agentInputs, wantsFrom, agentsFor, roleToAdd };
