// mail-client.js — DRiX Mail, the email engine of record.
//
// SDR used to write its own five-email drip inside cadence.js, from Brain's
// emailCampaign. That was a second implementation of a thing that already
// existed, and a weaker one: it had no continuity rule and no grounding gate,
// which is exactly why the emails read as generic and why email four could have
// been email one.
//
// This repo already knew. Two comments cite DRiX Mail as the authority for
// guarantees this repo was not actually getting:
//
//   cadence.js:27      "DRiX-Mail already enforces continuity within..."
//   consequence.js:48  "DRiX-Mail already refuses to write a role-generic drip"
//
// Both are true of DRiX Mail. Neither was true of the drip SDR was shipping,
// because nothing ever called it.
//
// What DRiX Mail enforces, in its own words (campaignPrompt.js):
//
//   "The 5 emails are ONE accumulating case, not five independent pitches that
//    happen to share a pain. Each email after Email 1 must explicitly reference
//    or build on a specific observation, stat, or angle raised in an earlier
//    email in the sequence."
//
//   "Ground specifics in customer.scraped_content / atoms when available...
//    Never invent specific incidents, figures, dates, or systems."
//
// plus a post-generation Grounding Gate that traces every factual claim back to
// the supplied TDE atoms.
//
// We call it in BRING-YOUR-OWN-FACTS mode, which the route was built for and
// names DRiX-Leads as the example caller. SDR is the same shape: it has already
// resolved the customer, the solution, the pain groups and the chosen strategy,
// so DRiX Mail does not re-research anything. It writes.
//
//   POST /generate/campaign   x-api-key header
//   → { campaign_id, email_drip, confidence_note, persona_targeted }
//
// Degrades honestly. No key, no reachable service, or a bad response returns
// null and the caller says so on the page. It never throws into a cadence build.

'use strict';

const MAIL_BASE_URL  = (process.env.MAIL_BASE_URL || 'https://drix-mail-production.up.railway.app').replace(/\/+$/, '');
const MAIL_API_KEY   = process.env.MAIL_API_KEY || '';
const MAIL_TENANT_ID = process.env.MAIL_TENANT_ID || '';
const MAIL_TIMEOUT   = Number(process.env.MAIL_TIMEOUT_MS || 120000);

/**
 * Whose emails these are.
 *
 * DRiX Mail files a campaign under the SENDING company, which is the rep's or
 * reseller's company, never the prospect. sdr_territories has no column for it:
 * it stores the rep's email and the solution they sell, not the company they
 * work for. The rep's own email domain is the honest stand-in, and
 * MAIL_CLIENT_DOMAIN overrides it for a reseller whose mail domain differs from
 * the company the emails should be filed under.
 *
 * This lived in pulse-runner, which is why it worked there and nowhere else.
 * Every path that writes a drip needs it, so it lives with the client now.
 */
function senderDomainFor(territory, repEmail = null) {
  if (process.env.MAIL_CLIENT_DOMAIN) return process.env.MAIL_CLIENT_DOMAIN;
  const email = repEmail || territory?.rep_email || '';
  const at = String(email).lastIndexOf('@');
  return at > -1 ? (String(email).slice(at + 1).toLowerCase() || null) : null;
}

/** Is the email engine wired up? config-check reports this on the banner. */
function isConfigured() {
  return Boolean(MAIL_API_KEY);
}

/**
 * The five emails, written by DRiX Mail.
 *
 * @param account         { domain, company_name }
 * @param senderDomain    whose emails these are. The reseller/rep's company,
 *                        NOT the prospect. DRiX Mail keys its client record on
 *                        this, so getting it wrong files the campaign under the
 *                        wrong company.
 * @param customer        TDE atoms for the prospect
 * @param solution        TDE atoms for what is being sold
 * @param painGroups      the grouped pain, as painIntel produced it
 * @param chosenStrategy  { target_persona, pain_anchor, title, explanation }
 * @param contact         { name, title, email } the named recipient, if known
 * @param repEmail        so DRiX Mail can apply the rep's CPP voice
 * @returns {Promise<null | { drip, campaign_id, confidence_note, persona_targeted }>}
 */
async function generateDrip({
  account, senderDomain, customer = null, solution = null,
  industry = null, subindustry = null,
  painGroups = null, chosenStrategy = null, contact = null, repEmail = null,
} = {}) {
  if (!isConfigured()) {
    console.warn('[mail] MAIL_API_KEY is not set, so the drip falls back to the local writer');
    return null;
  }
  // This returned null in silence, and because only pulse-runner ever supplied
  // a sender, DRiX Mail was never once called from the lead page. The fallback
  // writer wrote every drip a rep has ever seen, and nothing said so.
  if (!senderDomain) {
    console.warn(`[mail] no sender domain for ${account?.domain}, so DRiX Mail was not called. `
      + 'Set MAIL_CLIENT_DOMAIN, or give the territory a rep_email.');
    return null;
  }

  const body = {
    client_domain: senderDomain,
    customer_domain: account?.domain || null,
    solution_domain: solution?.url || solution?.domain || null,
    customer,
    solution,
    industry,
    subindustry,
    painGroups,
    // The whole sequence anchors on this. DRiX Mail's prompt: "if present,
    // ANCHOR all 5 emails on it and do not drift to other personas or pains."
    chosenStrategy,
    recipient_name: contact?.name || null,
    recipient_title: contact?.title || null,
    recipient_email: contact?.email || null,
    rep_email: repEmail || null,
  };
  // A tenant-scoped key carries its own tenant; only send one when we were
  // given it explicitly, or the route rejects the mismatch.
  if (MAIL_TENANT_ID) body.tenant_id = MAIL_TENANT_ID;

  try {
    const res = await fetch(`${MAIL_BASE_URL}/generate/campaign`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': MAIL_API_KEY },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(MAIL_TIMEOUT),
    });

    if (!res.ok) {
      const detail = (await res.text()).slice(0, 300);
      console.warn(`[mail] ${res.status} for ${account?.domain}: ${detail}`);
      return null;
    }

    const out = await res.json();
    const drip = normalizeDrip(out?.email_drip);
    if (!drip.length) {
      console.warn(`[mail] returned no emails for ${account?.domain}`);
      return null;
    }
    return {
      drip,
      campaign_id: out.campaign_id || null,
      confidence_note: out.confidence_note || null,
      persona_targeted: out.persona_targeted || null,
    };
  } catch (e) {
    console.warn(`[mail] failed for ${account?.domain}: ${e.message}`);
    return null;
  }
}

/**
 * DRiX Mail's email shape into the one the Drip panel already renders.
 *
 * Kept deliberately tolerant of both spellings, because this is the seam
 * between two repos and a field rename on the other side must degrade to a
 * missing line rather than a blank panel.
 */
function normalizeDrip(emails) {
  if (!Array.isArray(emails)) return [];
  return emails.map((e, i) => ({
    step: e.step || i + 1,
    label: e.label || `Email ${i + 1}`,
    send_day: e.send_day || e.sendDay || `Day ${[1, 4, 8, 14, 21][i] || (i + 1) * 4}`,
    subject: e.subject || e.subject_line || '',
    body: e.body || e.content || '',
    purpose: e.purpose || '',
    if_no_response: e.if_no_response || '',
    // Which engine wrote this. The page says so, because a rep who is looking
    // at the degraded fallback should know that is what they are looking at.
    source: 'drix-mail',
  }));
}

module.exports = { generateDrip, normalizeDrip, isConfigured, senderDomainFor, MAIL_BASE_URL };
