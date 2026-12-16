// Playbooks for drip email, LinkedIn, phone and landing page. Same convention as
// sms.js: every rule has a kind (law | vendor_stat | design) and a source.
// Retrieved 2026-12-13. Figures are published by vendors who sell in the space
// (Hunter, Expandi/Belkins, Gong, Flint quoting third parties); they are the best
// available evidence, not independent trials. Refresh quarterly.

'use strict';

const S = {
  hunter: 'https://hunter.io/the-state-of-cold-email',
  belkins: 'https://belkins.io/blog/linkedin-outreach-study',
  gong: 'https://www.gong.io/blog/cold-call-opening-lines',
  flint: 'https://www.flint.com/blog/landing-page-conversion-rate-statistics',
};

const linkedin = {
  rules: [
    { id: 'note', kind: 'vendor_stat', source: S.belkins, text: 'Expandi data (11.5M requests, 2025) as reported by Belkins: a personalized note gave 25.3% connection and 8.2% reply vs 27.6% and 5.3% with no note.' },
    { id: 'messenger', kind: 'vendor_stat', source: S.belkins, text: 'Belkins reports messages to already-connected contacts reply at 12.2% vs 7.9% for connector campaigns overall.' },
    { id: 'ai', kind: 'vendor_stat', source: S.belkins, text: 'Belkins reports AI-assisted campaigns replied at 7.3% vs 7.0% without; AI wording alone is not a lift.' },
    { id: 'prefer', kind: 'vendor_stat', source: S.hunter, text: 'Hunter survey: 50.5% of decision makers prefer LinkedIn for outreach vs 25% for email.' },
  ],
  limits: { paired: 3, standalone: 4, noteMaxChars: 300, dmMaxChars: 500 },
  resellerNote: 'DRiX supplies message text only and does not send or automate LinkedIn. Follow LinkedIn\'s User Agreement and your own volume limits.',
};

module.exports = { ...linkedin, SOURCES: S };
