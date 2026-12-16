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

const drip = {
  rules: [
    { id: 'personalize', kind: 'vendor_stat', source: S.hunter, text: 'Hunter (31M emails) reports 3.6% reply with no personalization vs 5.6% with two custom attributes in the body; manually edited emails 5.2% vs 4.4% fully automated.' },
    { id: 'followups', kind: 'vendor_stat', source: S.hunter, text: 'Hunter reports one message earns 3.3% total replies and three messages 6.8%; sequences with three or more follow-ups performed worse, and four messages per sequence peaked.' },
    { id: 'subject', kind: 'vendor_stat', source: S.hunter, text: 'Hunter reports 5 to 6 word subject lines as the reply sweet spot, and "quick question" subjects underperform (2.5% vs 2.9% reply).' },
    { id: 'length', kind: 'vendor_stat', source: S.hunter, text: 'Hunter reports bodies of 61 to 80 and 181 to 200 words both draw comparatively high reply rates.' },
    { id: 'tracking', kind: 'vendor_stat', source: S.hunter, text: 'Hunter reports 7.4% reply with open tracking off vs 4.4% on. Sender-side setting; passed to the reseller.' },
    { id: 'tone', kind: 'vendor_stat', source: S.hunter, text: 'Hunter survey: 65% of decision makers say cold emails feel too sales-focused and 61% cite irrelevance.' },
  ],
  limits: { count: 5, subjectMaxWords: 8, bodyMaxWords: 200, bodyTargetWords: [60, 120] },
  resellerNote: 'DRiX supplies copy only. Include a working unsubscribe, honor opt-outs promptly, send from your own authenticated domain, and consider turning open tracking off: the vendor data above associates it with lower replies. Figures are from Hunter, a cold email vendor. Not legal advice.',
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

const phone = {
  rules: [
    { id: 'opener', kind: 'vendor_stat', source: S.gong, text: 'Gong (90,380 first-touch cold calls) reports "How have you been?" succeeded 10.01% of the time vs a 1.5% baseline, "How are you?" 5.2%, and "Did I catch you at a bad time?" 0.9%.' },
    { id: 'reason', kind: 'vendor_stat', source: S.gong, text: 'Gong reports "The reason for my call is" lifted success 2.1x.' },
  ],
  limits: { count: 2, bannedOpeners: [/catch you at a bad time/i, /is this a bad time/i] },
  resellerNote: 'Scripts are practice and guidance, not a promise of results. Observe Do Not Call rules and calling-hour limits for your jurisdiction. Gong figures are Gong\'s own data. Not legal advice.',
};

module.exports = { drip, linkedin, phone, SOURCES: S };
