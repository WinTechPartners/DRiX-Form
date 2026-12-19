// usage.js, what each model call actually cost.
//
// WHY THIS EXISTS
//
// The per company cost was estimated by counting call sites and assuming output
// filled 55% of its cap. That produced $0.39, and the honest part of the answer
// was that the assumption was doing most of the work. Nobody should change a
// model on the strength of a guess about output length.
//
// This replaces the guess. Every call reports the tokens the provider actually
// billed, attributed to the call site that made it.
//
// HOW IT CATCHES EVERYTHING
//
// The calls come from three places and only one is ours: llm.js, agents.js
// (a direct fetch, bypassing the wrapper) and the vendored drix-brain, which is
// pinned at a frozen commit and would lose any edit on the next bump. So the
// meter sits at the HTTP layer instead, wrapping global fetch once. A call
// cannot avoid being counted by not knowing about the meter.
//
// Attribution uses AsyncLocalStorage rather than a module level "current
// label". hydrate runs its agents concurrently, so a shared variable would
// credit whichever call happened to finish last, and the numbers would look
// plausible while being wrong.
//
// THE RULE THIS FILE OBEYS
//
// Metering must never break a call. Every path here is wrapped, and any failure
// gives up on the measurement rather than the request. A missing number is a
// missing number; a failed build because the accountant fell over is a bug that
// costs real money.

'use strict';

const { AsyncLocalStorage } = require('async_hooks');

const store = new AsyncLocalStorage();

// Prices per token, refreshed from OpenRouter at boot. Seeded with the values
// live on 2026-09-07 so a cold start with no network still costs correctly
// rather than reporting zero, which reads as free.
const FALLBACK_PRICES = {
  'anthropic/claude-sonnet-4.5': { in: 3.0e-6, out: 15.0e-6 },
  'anthropic/claude-sonnet-4': { in: 3.0e-6, out: 15.0e-6 },
  'openai/gpt-oss-120b': { in: 0.037e-6, out: 0.170e-6 },
  'meta-llama/llama-3.1-70b-instruct': { in: 0.4e-6, out: 0.4e-6 },
  'openai/gpt-4o': { in: 2.5e-6, out: 10.0e-6 },
};

const prices = new Map(Object.entries(FALLBACK_PRICES));
let installed = false;
let sink = null;          // async (row) => void, set by the app to persist
const recent = [];        // in memory ring, so /usage works with no database
const MAX_RECENT = 500;

/** Refresh pricing. Failure is fine: the fallback table is still there. */
async function refreshPrices() {
  try {
    const res = await fetch('https://openrouter.ai/api/v1/models', {
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return false;
    const body = await res.json();
    let n = 0;
    for (const m of (body.data || [])) {
      const p = m?.pricing;
      if (!m?.id || !p) continue;
      const inP = Number(p.prompt);
      const outP = Number(p.completion);
      if (Number.isFinite(inP) && Number.isFinite(outP)) {
        prices.set(m.id, { in: inP, out: outP });
        n += 1;
      }
    }
    console.log(`[usage] priced ${n} models from OpenRouter`);
    return true;
  } catch (e) {
    console.log(`[usage] price refresh failed, using the built-in table: ${e.message}`);
    return false;
  }
}

function priceOf(model) {
  if (!model) return null;
  if (prices.has(model)) return prices.get(model);
  // OpenRouter returns ids like "anthropic/claude-sonnet-4.5" but may echo a
  // variant suffix. Match on the base id before giving up.
  const base = String(model).split(':')[0];
  return prices.get(base) || null;
}

function costOf(model, inTok, outTok) {
  const p = priceOf(model);
  if (!p) return null;
  return inTok * p.in + outTok * p.out;
}

/**
 * Run fn with every model call inside it attributed to `label`.
 * Nests: an inner label wins, so a specific call site beats its build.
 */
function as(label, meta, fn) {
  const parent = store.getStore() || {};
  return store.run({ ...parent, ...(meta || {}), label }, fn);
}

/** Tag the surrounding work, usually an account build, without a call site. */
function forAccount(accountId, fn) {
  const parent = store.getStore() || {};
  return store.run({ ...parent, account_id: accountId }, fn);
}

function record(row) {
  recent.push(row);
  if (recent.length > MAX_RECENT) recent.shift();
  if (typeof sink === 'function') {
    // Never await: a slow write must not slow a rep's page down, and a failed
    // write must not fail their build.
    Promise.resolve(sink(row)).catch(e => console.warn(`[usage] sink failed: ${e.message}`));
  }
}

function setSink(fn) { sink = fn; }

/**
 * Wrap global fetch once. Only OpenRouter completions are inspected; every
 * other request passes through untouched.
 */
function install() {
  if (installed) return false;
  const original = globalThis.fetch;
  if (typeof original !== 'function') return false;

  globalThis.fetch = async function meteredFetch(input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    const isCompletion = url.includes('openrouter.ai') && url.includes('/chat/completions');
    if (!isCompletion) return original(input, init);

    const started = Date.now();
    // Ask OpenRouter to return what it actually billed. Best effort: if the
    // body is not JSON we shipped, leave it exactly as it was.
    let nextInit = init;
    try {
      if (init && typeof init.body === 'string') {
        const parsed = JSON.parse(init.body);
        if (parsed && typeof parsed === 'object' && !parsed.usage) {
          parsed.usage = { include: true };
          nextInit = { ...init, body: JSON.stringify(parsed) };
        }
      }
    } catch { nextInit = init; }

    const res = await original(input, nextInit);

    try {
      const ctx = store.getStore() || {};
      const copy = res.clone();
      // Do not block the caller on reading the copy.
      copy.json().then((body) => {
        const u = body?.usage;
        if (!u) return;
        const inTok = Number(u.prompt_tokens ?? u.input_tokens ?? 0);
        const outTok = Number(u.completion_tokens ?? u.output_tokens ?? 0);
        const model = body?.model || 'unknown';
        // OpenRouter's own figure when it gives one, our table when it does not.
        // Marked either way, because a computed cost and a billed cost are
        // different claims.
        const native = Number(u.cost);
        const billed = Number.isFinite(native) && native > 0;
        record({
          at: new Date().toISOString(),
          label: ctx.label || 'unlabelled',
          account_id: ctx.account_id || null,
          model,
          prompt_tokens: inTok,
          completion_tokens: outTok,
          cost_usd: billed ? native : costOf(model, inTok, outTok),
          cost_source: billed ? 'billed' : (priceOf(model) ? 'computed' : 'unpriced'),
          ms: Date.now() - started,
        });
      }).catch(() => {});
    } catch { /* metering must never break a call */ }

    return res;
  };

  installed = true;
  console.log('[usage] token metering installed');
  return true;
}

// ─── REPORTING ───────────────────────────────────────────────────────────────

/**
 * Group the rows into something answerable: what does a company cost, and
 * which call site is responsible.
 *
 * Every figure carries the number of calls behind it, because a mean over two
 * calls is not a mean.
 */
function summarise(rows = recent) {
  const byLabel = new Map();
  const accounts = new Set();
  let total = 0;
  let unpriced = 0;

  for (const r of rows) {
    const k = r.label || 'unlabelled';
    const e = byLabel.get(k) || { label: k, calls: 0, prompt_tokens: 0, completion_tokens: 0, cost_usd: 0, models: new Set() };
    e.calls += 1;
    e.prompt_tokens += r.prompt_tokens || 0;
    e.completion_tokens += r.completion_tokens || 0;
    e.cost_usd += r.cost_usd || 0;
    e.models.add(r.model);
    byLabel.set(k, e);
    if (r.account_id) accounts.add(r.account_id);
    total += r.cost_usd || 0;
    if (r.cost_source === 'unpriced') unpriced += 1;
  }

  const call_sites = [...byLabel.values()]
    .map(e => ({
      ...e,
      models: [...e.models],
      avg_completion: e.calls ? Math.round(e.completion_tokens / e.calls) : 0,
      avg_cost_usd: e.calls ? e.cost_usd / e.calls : 0,
    }))
    .sort((a, b) => b.cost_usd - a.cost_usd);

  return {
    calls: rows.length,
    accounts: accounts.size,
    total_cost_usd: total,
    // The number the estimate was guessing at. Null rather than zero when no
    // account has been built yet: no data is not the same as free.
    cost_per_account_usd: accounts.size ? total / accounts.size : null,
    unpriced_calls: unpriced,
    call_sites,
  };
}

module.exports = {
  install, as, forAccount, setSink, record, summarise, refreshPrices,
  costOf, priceOf, recent, FALLBACK_PRICES,
};
