// Playbook for SMS content. Every rule carries the source it came from and its
// kind: "law" (a regulation), "vendor_stat" (a figure published by a messaging
// vendor, not independent research) or "design" (our own judgement, uncited).
// Retrieved 2026-12-13. Refresh quarterly: the FCC revocation rules were still
// being finalised (order released 2026-09-09; effective 30 days after Federal
// Register publication, not confirmed in the source).
//
// DRiX never sends. These rules shape the content, and `resellerNote` is what
// the reseller who does send must be told.

'use strict';

const SOURCES = {
  troutman: 'https://www.troutman.com/insights/fcc-revises-tcpa-revocation-of-consent-rules-that-were-set-to-go-into-effect-in-january/',
  cfr: 'https://www.law.cornell.edu/cfr/text/47/64.1200',
  salesmsg: 'https://www.salesmessage.com/sms-marketing-statistics-2026',
};

const rules = [
  { id: 'time-window', kind: 'law', text: 'Send only between 8 a.m. and 9 p.m. in the recipient\'s local time.', source: SOURCES.cfr,
    note: 'The rule text covers telephone solicitations to residential subscribers; we apply it to every recipient as the conservative reading.' },
  { id: 'written-consent', kind: 'law', text: 'Autodialed or prerecorded telemarketing to a mobile number needs prior express written consent: a signed agreement that lists the number and says signing is not a condition of purchase.', source: SOURCES.cfr },
  { id: 'revocation', kind: 'law', text: 'Honor opt-outs by any reasonable means unless an exclusive method is clearly disclosed (standard keywords such as stop, quit, end, revoke, opt-out, cancel, unsubscribe), within 10 business days at most. For telemarketing, one revocation covers all future telemarketing from that sender.', source: SOURCES.troutman,
    note: 'FCC order released 2026-09-09; effective date depends on Federal Register publication.' },
  { id: 'short', kind: 'vendor_stat', text: 'Salesmsg reports messages of 50 to 99 characters drew a 68% response rate against 31% for messages over 500 characters, and that messages under 100 characters get the highest response rates.', source: SOURCES.salesmsg },
  { id: 'followups', kind: 'vendor_stat', text: 'Salesmsg reports 42% of replies come from follow-ups rather than the first text, and gives 4 to 7 messages as the optimal sequence length.', source: SOURCES.salesmsg },
  { id: 'window', kind: 'vendor_stat', text: 'Salesmsg reports 10 a.m. to noon as the fastest-reply window, slowing sharply after 6 p.m. and before 9 a.m.', source: SOURCES.salesmsg },
];

const limits = { hardMaxChars: 160, targetChars: 100, count: 4 };

const resellerNote = 'DRiX supplies message content only and never sends. Before sending, confirm you hold the recipient\'s prior express written consent, send only between 8 a.m. and 9 p.m. in their local time, and honor any opt-out within 10 business days at the latest (sooner is safer). Figures on length and timing come from a messaging vendor\'s own data, not independent research. This is not legal advice.';

module.exports = { rules, limits, resellerNote, SOURCES };
