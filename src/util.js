'use strict';
// Small shared helpers. No dependencies.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// House style: plain words, no em or en dashes in anything we write for a person.
const plain = (s) => String(s ?? '').replace(/[–—]/g, ',');

// A value that ends up in a header or a subject must not carry a line break.
const oneLine = (s) => String(s ?? '').replace(/[\r\n\u2028\u2029]+/g, ' ').trim();

// Personal mail: the address says nothing about the company.
const FREEMAIL = new Set(['gmail.com', 'googlemail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'live.com',
  'msn.com', 'aol.com', 'icloud.com', 'me.com', 'mac.com', 'proton.me', 'protonmail.com', 'gmx.com', 'gmx.net',
  'yandex.com', 'mail.com', 'zoho.com', 'comcast.net', 'att.net', 'verizon.net', 'sbcglobal.net', 'ymail.com',
  'pm.me', 'tutanota.com', 'tuta.io', 'fastmail.com', 'hey.com', 'qq.com', '163.com', '126.com', 'web.de', 'rediffmail.com',
  'mail.ru', 'naver.com', 'cox.net', 'charter.net', 'bellsouth.net', 'rocketmail.com']);
// Country versions of the big providers: yahoo.co.uk, hotmail.fr, outlook.de and so on.
const FREEMAIL_FAMILY = /^(yahoo|hotmail|outlook|live|gmx|aol|yandex|msn)\.[a-z]{2,3}(\.[a-z]{2})?$/;
const isFreemail = (domain) => FREEMAIL.has(domain) || FREEMAIL_FAMILY.test(domain);

/**
 * The company's domain, taken ONLY from the work email. Never guessed from the company name:
 * an earlier run attributed a wrong domain that way. Free mail gives null.
 */
function companyDomain(email) {
  const d = String(email || '').split('@')[1]?.toLowerCase().trim();
  if (!d || isFreemail(d)) return null;
  return d;
}

/** Resolves to the value, or null after ms. Never rejects. */
function capped(promise, ms, onError) {
  let t;
  return Promise.race([
    Promise.resolve(promise).catch((e) => { if (onError) onError(e); return null; }),
    new Promise((r) => { t = setTimeout(() => r(null), ms); t.unref?.(); }),
  ]).finally(() => clearTimeout(t));
}

module.exports = { esc, plain, oneLine, companyDomain, capped, FREEMAIL, isFreemail };
