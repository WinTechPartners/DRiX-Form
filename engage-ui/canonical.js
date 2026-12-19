// canonical.js — the single source of key truth.
//
// Everything in DRiX is keyed by URL. TDE already works this way: a collection id
// IS the URL, normalised. This file exists so every path in this repo produces
// the SAME key for the same entity — `acme.com`, `www.acme.com` and
// `https://acme.com/careers` must never split into three cache rows, or the
// shared brain stops being shared.
//
// urlToCollectionId is ported verbatim from DRiX-Leads (server.js:552) so the
// keys this service writes and reads line up exactly with the ones Leads,
// Recruit and Pitch use against the same TDE collections.

'use strict';

// TDE's collection id. Strip protocol and www, sanitise, collapse runs of
// underscores, trim to 60 chars.
function urlToCollectionId(url) {
  return (url || '')
    .replace(/^https?:\/\//, '').replace(/^www\./, '')
    .replace(/[^a-zA-Z0-9.-]/g, '_').replace(/_{2,}/g, '_').replace(/_$/, '')
    .substring(0, 60);
}

// Bare hostname, for signal keys and account rows. Tolerates a full URL, a
// hostname, or something with a path already attached.
function canonicalDomain(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return u.hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return raw.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split('/')[0].toLowerCase();
  }
}

// Full URL with a scheme, for entity keys where the path matters.
function canonicalUrl(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw.replace(/^\/+/, '')}`;
  try {
    const u = new URL(withScheme);
    u.hostname = u.hostname.replace(/^www\./i, '').toLowerCase();
    u.hash = '';
    if (u.pathname === '/') u.pathname = '';
    return u.toString().replace(/\/$/, '');
  } catch {
    return withScheme.toLowerCase();
  }
}

module.exports = { urlToCollectionId, canonicalDomain, canonicalUrl };
