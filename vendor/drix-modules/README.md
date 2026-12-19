# DRiX Modules

One package per capability. Nothing is implemented twice.

**Shared code** (`packages/`, five tiny libraries, no prompts, no business rules): `@drix/contract` (card shape, cited-claim rule, grounded-agent factory, HTTP wrapper), `@drix/cache` (card store), `@drix/tde` (retrieve, warm, TDE result cache), `@drix/fetch` (page text, SSRF-safe page read), `@drix/llm` (OpenRouter client).

**Modules** (`modules/`): each has `contract.json`, `src/index.js` exporting `run(input, deps)`, tests, and a `server.js` + `railway.json` so it can deploy alone.

## Engage's own code, moved as-is (Dec 16)

These modules are DRiX-Engage main's files, lifted unchanged. The only edit allowed is a `require()` path (`./sanitize` becomes `@drix/support/src/sanitize`), and `engage-map.json` lists every file and every edit.

```
ENGAGE_DIR=/path/to/DRiX-Engage node scripts/verify-engage.js $ENGAGE_DIR   # every lifted file == Engage, byte for byte
ENGAGE_DIR=/path/to/DRiX-Engage npm test                                    # plus: same requests, same result, ndbt.com + guardz.com
node scripts/verify-engage.js $ENGAGE_DIR --sync                            # re-lift after Engage changes
```

| Module | Engage code |
|---|---|
| pain-points | vendor pain-intel.js + hydrate.js pain agent |
| strategy | vendor strategy-intel.js + hydrate.js strategy agent |
| question-blocks | vendor discovery-intel.js |
| drip-campaign | drip.js, linkedin.js |
| linkedin-direct | linkedin-solo.js |
| landing-page | landing.js, landing-render.js, landing-tracker.js |
| cadence | cadence.js (buildCadence: questions, drip, LinkedIn, calls, landing, pain tiers, opportunity scoring) |
| role-research | role-profile.js + hydrate.js role agent (agent-cache.js is an adapter, Engage keeps it in Postgres) |
| call-card | plays.js (the card, where Engage writes objection counters) |
| company-research | tde-client.js, company-profile.js, firmographics.js |
| company-signals | pulse.js, signals.js, research-client.js, company-signals.js |
| solution-research | tde-client.js getSolution |
| chat-bot, voice-bot | practice.js, agents.js |
| objections | objection-db.js, pushback.js |
| consequence | consequence.js |
| pipeline | hydrate.js (the build graph) + llm.js, db.js, usage.js, sdr-products.js, agent-cache.js |

`packages/support` holds Engage's shared files (sanitize, complete, strategy-core, person-client, sources, packs, cardqc, mail-client, canonical, brand) and `packages/brain-llm` holds Engage's vendored Brain LLM client.

**Not Engage code** (written fresh, no Engage equivalent; kept untouched until Steve decides): sms, industry-research, subindustry-research, brief, claim-checker, sma, and the Brain-ported vendor-research, reseller-research, individual-research (Engage reads people through person-client/treg instead). The table below describes the older state of those.

### Earlier table (partly superseded by the section above)

| Module | Kind | Origin |
|---|---|---|
| reseller-research, vendor-research, solution-research | research | ported from Brain, behaviour unchanged |
| company-research, company-signals, individual-research | research | ported from Brain (company-signals is the free, no-LLM one) |
| industry-research, subindustry-research, role-research | research | new, cited from TDE atoms |
| pain-points | deliverable, one module for company 6 / sub-industry 4 / industry 2 / role 4 | new |
| strategy | deliverable | ported; now takes the brief's strategy mix |
| question-blocks | deliverable (3 blocks) | ported; its duplicate email drip was removed |
| drip-campaign | deliverable (5 emails + 3 LinkedIn + 2 call scripts, one sequence) | new |
| sms, linkedin-direct, landing-page | deliverable | new, cited playbooks |
| objections | deliverable: writes the 5 counters (`write`), ranks, scores, retires | ported from Engage objection-db, pushback, plays.js |
| consequence | support: what a rep may SAY vs what a scan FOUND; spoken-line and presumption guards | ported from Engage, unchanged |
| chat-bot | practice: text buyer, grading, account chat, strategy partner; prompts shared with voice-bot | ported from Engage practice.js, agents.js |
| voice-bot | practice: ElevenLabs agents (SMA, partner, buyer, account) behind `elevenlabs` and `agentStore` adapters | ported from Engage agents.js, voice-agent.js |
| brief | support (50/35/10/5 weighting, thin-layer rule) | new |
| claim-checker | support (JEV) | new |
| sma | support (Subject Matter Agent v1) | new |

**Not moved yet, and why:** the text practice bot (Engage `practice.js`) and the voice bot / phone-in SMA (`voice-agent.js`, `agents.js`) are tied to Engage's database, plays and ElevenLabs provisioning; moving them means redesigning those seams, not copying. Objection counter *writing* is in Engage `plays.js`. Brain's `email-intel.js`, `recruit-intel.js`, `meeting-analysis.js`, `persona-packs.js` and `pain-intel.js` are intentionally not copied: the first and last are replaced by `drip-campaign` and `pain-points`; the others belong to other products.

**Resolved duplicate:** `company-research` carried its own copies of the email-security, tech-stack and org-signal functions. The `company-signals` versions are identical except the org-signals one also accepts `lean` and `jobsOnly` options (default off, so default behaviour is the same). Kept `company-signals` as the single copy; `company-research` depends on it.

```
npm install
npm test          # all packages and modules, no network
npm run check     # every module has a contract, run(), tests, server, railway.json
```

**Deploy:** one Railway project, one service per module that needs to be called over the network. Service root is the repo; start command `node modules/<name>/server.js`. Env: `OPENROUTER_API_KEY`, `TDE_API_KEY`, `TDE_BASE_URL`, `BRAVE_API_KEY`, `MODULE_API_KEY` (bearer for `/run`), `TYPESAFE_API_KEY` for claim-checker.

**Versioning:** each module's `contract.json` carries a semantic version; consumers pin a git tag. Changing an input or output shape is a major bump.
