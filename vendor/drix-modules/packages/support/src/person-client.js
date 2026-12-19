// person-client.js: who the named contact is, from their public LinkedIn profile.
//
// Everything else in a build describes the COMPANY. This is the one lookup about
// the PERSON: a name plus the company they work at, resolved to their job
// history, so the copy can be pitched at someone who ran infrastructure for
// thirteen years differently from someone who came up through finance.
//
// THE MATCHING RULE
//
// DRiX keys a company by its URL, and a contact arrives attached to one. So the
// company is never in doubt, and the search is the person's name filtered to
// that company. Exactly one hit is the person. None, or several, is "not found":
// a card about the wrong human is worse than a card with no background at all.
//
// The filter takes the company's NAME. Its domain finds nobody ("ndbt" returned
// zero where "North Dallas Bank & Trust Co." returned the one right profile).
//
// WHERE THE DATA COMES FROM
//
// treg (treg.to) relays two provider calls on one prepaid balance:
//   GET  /call/harvestapi.linkedin.profile.search   name + company → profile URL
//   POST /call/anyapi.linkedin.user.profile.full    profile URL → experience
// About half a cent for both. Never called from the pulse or the sentinel: only
// from a build that was handed a named contact.
//
// A transport failure THROWS, so the hydrate agent fails and nothing is cached.
// "Looked and found nobody" is a real answer and is returned as {found:false}.

'use strict';

const TREG_BASE_URL = (process.env.TREG_BASE_URL || 'https://treg.to').replace(/\/+$/, '');
const TREG_TOKEN    = process.env.TREG_TOKEN || '';
const TREG_TIMEOUT  = Number(process.env.TREG_TIMEOUT_MS || 30000);

function isConfigured() {
  return Boolean(TREG_TOKEN);
}

async function call(method, endpoint, { query = null, body = null } = {}) {
  const qs = query ? `?${new URLSearchParams(query).toString()}` : '';
  const res = await fetch(`${TREG_BASE_URL}/call/${endpoint}${qs}`, {
    method,
    headers: {
      // treg's own header. The same key sent as a Bearer is read as a wallet
      // payment with no account behind it and answers 402.
      'X-Treg-Token': TREG_TOKEN,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(TREG_TIMEOUT),
  });
  if (!res.ok) throw new Error(`treg ${endpoint} answered ${res.status}`);
  return res.json();
}

// "Shane Harkins, CISSP" → { first: 'Shane', last: 'Harkins' }. Anything after a
// comma is a credential, not a name.
function splitName(name) {
  const parts = String(name || '').split(',')[0].trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return null;
  return { first: parts[0], last: parts[parts.length - 1] };
}

function mapProfile(d = {}) {
  return {
    found: true,
    linkedin_url: d.url || null,
    headline: d.headline || null,
    location: d.location || null,
    about: d.about || null,
    employment_history: (d.experience || []).map(e => ({
      title: e.position || null,
      company: e.companyName || null,
      start_date: e.startDate || null,
      end_date: e.endDate || null,
      is_current: e.endDate === 'Present',
      duration: e.duration || null,
      description: e.description || null,
    })),
    education: (d.education || []).map(e => ({
      school: e.school || null,
      degree: e.degree || null,
      field: e.fieldOfStudy || null,
      end_date: e.endDate || null,
    })),
    certifications: (d.certifications || []).map(c => c.title).filter(Boolean),
  };
}

/**
 * Job history for one named person at one company.
 *
 * @param name     the person's full name
 * @param company  the company's NAME as LinkedIn would know it, not its domain
 * @returns { found: true, linkedin_url, headline, employment_history[], ... }
 *          or { found: false, reason }
 */
async function jobHistory({ name, company } = {}) {
  // Nothing to look up, or no key. Not an answer about the person, so it must
  // not be cached as one: setting the key later has to take effect at once.
  if (!isConfigured()) return { found: false, reason: 'not_configured', uncacheable: true };
  const who = splitName(name);
  if (!who || !company) return { found: false, reason: 'no_name_or_company', uncacheable: true };

  const search = await call('GET', 'harvestapi.linkedin.profile.search', {
    query: { firstName: who.first, lastName: who.last, keywordsCompany: company, page: '1' },
  });
  const last = who.last.toLowerCase();
  const hits = (search?.elements || [])
    .filter(e => e.linkedinUrl && String(e.name || '').toLowerCase().includes(last));
  if (hits.length !== 1) {
    return { found: false, reason: hits.length ? 'ambiguous' : 'no_match', candidates: hits.length };
  }

  const profile = await call('POST', 'anyapi.linkedin.user.profile.full', { body: { url: hits[0].linkedinUrl } });
  const data = profile?.output?.data;
  if (!profile?.output?.found || !data) return { found: false, reason: 'profile_unavailable' };
  return mapProfile(data);
}

/**
 * What a writer is shown. Short on purpose: the six most recent roles and the
 * credentials, enough to judge what this person already knows.
 */
function forPrompt(person) {
  if (!person?.found) return null;
  return {
    headline: person.headline,
    roles: person.employment_history.slice(0, 6).map(r => ({
      title: r.title,
      company: r.company,
      from: r.start_date,
      to: r.end_date,
      what_they_did: r.description ? r.description.slice(0, 400) : null,
    })),
    education: person.education.slice(0, 2).map(e => [e.degree, e.field, e.school].filter(Boolean).join(', ')),
    certifications: person.certifications.slice(0, 10),
  };
}

/** The contact, carrying the person's background when one was found. */
function withBackground(contact, person) {
  const background = forPrompt(person);
  return contact && background ? { ...contact, background } : contact || null;
}

/**
 * The background as a writer's prompt receives it. The key carries the rule, the
 * way internal_only_never_speak does: knowing someone's career is for choosing
 * the angle and the vocabulary. Saying it back to them is surveillance.
 */
function backgroundFor(contact) {
  return contact?.background
    ? { career_background_shapes_the_angle_never_recite_it_to_them: contact.background }
    : {};
}

module.exports = { isConfigured, jobHistory, forPrompt, withBackground, backgroundFor, splitName, mapProfile };
