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

const landing = {
  rules: [
    { id: 'one-cta', kind: 'vendor_stat', source: S.flint, text: 'Flint, quoting third-party benchmarks it does not detail, reports single-CTA pages converting 13.5% vs 10.5% for multi-CTA pages.' },
    { id: 'fields', kind: 'vendor_stat', source: S.flint, text: 'Flint reports 3-field forms near 25% conversion vs under 15% for 7+ fields.' },
    { id: 'personalize', kind: 'vendor_stat', source: S.flint, text: 'Flint reports personalizing by company size and industry cited as a 200%+ lift and custom pages converting 11.6% vs 3.8% for templates.' },
    { id: 'speed', kind: 'vendor_stat', source: S.flint, text: 'Flint reports each extra second of load time cutting conversions 4.42%.' },
  ],
  limits: { maxCtas: 1, maxFields: 4 },
  resellerNote: 'The page is co-branded and served from a domain that is not the vendor\'s; name the publisher plainly. Flint\'s figures are secondhand vendor benchmarks without stated methods.',
};

module.exports = { ...landing, SOURCES: S };
