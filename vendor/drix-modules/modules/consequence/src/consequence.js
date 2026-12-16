// consequence.js — the layer between what we FOUND and what we SAY.
//
// THE MISTAKE THIS EXISTS TO PREVENT
//
// The pulse detects technical facts: no DMARC, a WordPress header, an open S3
// bucket. Those went straight into the card prompt as the thing to talk about,
// and produced openers like "did you know your website is missing two technical
// things?"
//
// Whoever picks up the phone is not the technical expert. At a 400-person
// company it is an office manager, an ops lead, a founder, or a gatekeeper. Open
// on a DNS record and you have said something they cannot evaluate, cannot act
// on, and did not ask about. The call is over in four seconds.
//
// People take a call about MONEY, RISK, TIME and REPUTATION. They do not take a
// call about SPF alignment.
//
// THE RULE
//
// Every signal carries three separate things, and they are not interchangeable:
//
//   evidence     the technical fact. This is WHY WE CALLED. It is never spoken
//                first, and on most calls it is never spoken at all.
//   consequence  what it costs them, in the language of someone who runs a
//                business. THIS is what gets said out loud.
//   proof        the technical detail, held in reserve. It comes out only if
//                they ask "how would you know that?" — and then it lands hard,
//                because it answers a question they asked.
//
// STRENGTH MATTERS AS MUCH AS FRAMING
//
// A second, quieter failure: DMARC, response headers and tech-stack fingerprints
// resolve for EVERY domain on earth. A queue built on them ranks every account
// identically, because the finding is universal. They are supporting evidence,
// never a reason to call. Only something that happened TO THIS COMPANY —
// a disclosed incident, a security hire, an acquisition — earns a cold open.
//
// So each frame declares what it can carry:
//   'opener'  — specific to this company and recent. Can open a cold call.
//   'support' — true but universal. Use as corroboration AFTER they engage.
//   'never'   — internal only. Informs our positioning, never spoken.

'use strict';

// ─── WHO IS HOLDING THE PHONE ────────────────────────────────────────────────
//
// We have a named contact and their role, so there is no excuse for a
// role-generic call. DRiX-Mail already refuses to write a role-generic drip
// ("Angle the whole drip at what THIS role owns"); the call must obey the same
// rule with the same title, or the two channels contradict each other on day 6.
//
// The same finding lands completely differently depending on who owns what. "No
// DMARC" is a payments problem to a CFO, a reputation problem to an owner, and
// to an IT director it is something they already know — where the live question
// is who gets blamed when a spoofed invoice gets paid.

// Both the abbreviation and the spelled-out title — LinkedIn and ZoomInfo
// disagree about which they export, and "Chief Financial Officer" falling
// through to neutral framing is a silently worse call.
//
// ORDER IS LOAD-BEARING. Security is tested first so "Chief Information
// Security Officer" is not caught by the IT pattern.
const ROLE_PATTERNS = [
  ['security', /\bciso\b|chief information security officer|security (director|manager|lead|officer|engineer|analyst)|head of (information )?security/i],
  ['it',       /\b(cio|cto)\b|chief (information|technology|digital) officer|\bit (director|manager|lead|admin)|sysadmin|system administrator|infrastructure|head of (it|technology)|vp,? (it|engineering|technology)/i],
  ['finance',  /\bcfo\b|chief financial officer|controller|treasur|finance (director|manager|lead)|vp,? finance|accounts payable|\bap\b|bookkeep/i],
  ['ops',      /\bcoo\b|chief operating officer|operations|ops (director|manager|lead)|vp,? operations|general manager|plant manager/i],
  ['owner',    /\bceo\b|chief executive officer|\b(owner|founder|president|principal|proprietor)\b|managing director/i],
];

/** Classify a job title into whose problem this is. 'unknown' → neutral framing. */
function roleOf(title) {
  const t = String(title || '').trim();
  if (!t) return 'unknown';
  for (const [role, re] of ROLE_PATTERNS) if (re.test(t)) return role;
  return 'unknown';
}

// Ordered by strength. `speak` is the neutral fallback, written for a
// non-technical listener in the first ten seconds: no jargon, no acronyms, no
// product. `by_role` overrides it with what that specific title actually owns.
const FRAMES = {

  // ─── OPENERS — something happened to THIS company ────────────────────────

  breach_history: {
    strength: 'opener',
    audience: ['owner', 'finance', 'ops', 'it'],
    speak: 'They have already been through an incident and already know it. The '
      + 'call is not news to them, it is a chance to talk about what it actually '
      + 'cost — which most people never get asked.',
    // The value is entirely in the questions. Never claim we would have stopped it.
    cost_questions: [
      'What did that end up costing you all-in, once you counted the downtime and the people hours?',
      'How long before you were actually back to normal, not just back online?',
      'Did it come up at your cyber insurance renewal?',
      'Did you lose any customers over it, or have to explain it to your biggest ones?',
    ],
    tone: 'Curious, never accusatory. They may still be sore about it. You are '
      + 'asking what it cost, not implying they were careless.',
    // What we actually think is going on, stated as a bet rather than a fact.
    // A rep opening on "there may be something" has nothing to say; a rep
    // opening on a specific guess gets corrected, and being corrected is the
    // fastest discovery there is.
    read: 'Somebody inside that building spent months on the aftermath and has a '
      + 'number in their head for what it cost. That number was almost certainly '
      + 'never written down anywhere, and nobody has asked them for it since.',
    next: 'Get them to say the number out loud. Whatever they answer becomes the '
      + 'budget conversation later, in their words rather than yours.',
    proof: 'The disclosure itself, filing, notification, or news report, with its date.',
  },

  open_roles: {
    strength: 'opener',
    audience: ['owner', 'it', 'ops'],
    speak: 'They are trying to hire security headcount. That means the work already '
      + 'exists and someone is currently absorbing it on top of their real job. '
      + 'The role also takes months to fill and turns over fast.',
    cost_questions: [
      'How long has that req been open?',
      'Who is covering it in the meantime, and what did they stop doing to cover it?',
      'If you filled it tomorrow, is one person actually enough for the hours you need covered?',
    ],
    read: 'A req open this long is not a hiring problem, it is a coverage problem '
      + 'that already has an owner. Somebody is currently absorbing that work on '
      + 'top of their own, and has been for months.',
    next: 'Find out who is carrying it. That person is your champion, because they '
      + 'are the one paying for the gap in evenings.',
    tone: 'Sympathetic to the hiring problem, not gloating about it.',
    proof: 'The posting, its title, and how long it has been up.',
    by_role: {
      owner: {
        speak: 'They are trying to hire for this, which means they have already decided '
          + 'it is a real problem and already agreed to spend money on it. The thing '
          + 'they may not have priced is that one hire does not cover nights, weekends '
          + 'or holidays.',
        cost_questions: [
          'How long has that role been open?',
          'Once you fill it, who covers the hours that one person is not working?',
          'What is that role costing you fully loaded, before you get any coverage at all?',
        ],
      },
      it: {
        speak: 'The req is open, so right now somebody on their team is absorbing that '
          + 'work on top of their actual job. That person is usually the one who picks '
          + 'up the phone.',
        cost_questions: [
          'Who is covering it while the req is open, and what did they stop doing?',
          'How many nights a month is someone getting woken up?',
          'How long has it been open, and how many candidates have you actually liked?',
        ],
      },
      finance: {
        speak: 'They have approved headcount for this. The comparison worth making is '
          + 'fully-loaded cost of the hire against the hours of coverage it actually buys.',
        cost_questions: [
          'What is the fully loaded cost of that role once you add benefits and recruiting?',
          'How many hours a week of actual coverage does that buy you?',
        ],
      },
      ops: {
        speak: 'An open req in a small team is a continuity problem before it is a '
          + 'security one — one person means one point of failure.',
        cost_questions: [
          'What happens to that coverage when they take two weeks off?',
        ],
      },
    },
  },

  news: {
    strength: 'opener',
    audience: ['owner', 'finance', 'ops'],
    speak: 'Something changed at their company recently enough that they are still '
      + 'living it. Lead with the change and what it means for them, not with us.',
    cost_questions: [
      'How much has that changed what your team is dealing with day to day?',
      'What has had to move down the list to make room for it?',
    ],
    read: 'Something changed recently enough that plans made before it are now '
      + 'out of date. Whatever was agreed last quarter is being quietly reopened '
      + 'right now, and nobody has finished deciding what it means.',
    next: 'Ask what it changed internally. You are looking for the decision that '
      + 'is currently unmade, because that is the only one you can influence.',
    tone: 'Interested in their situation. Do not pretend to know more than the headline.',
    proof: 'The article or filing, with its date and source.',
  },

  // ─── SUPPORT — true, but true of everyone ────────────────────────────────

  email_security: {
    strength: 'support',
    audience: ['finance', 'ops', 'owner'],
    // The translation that matters: DMARC is not the point. A paid fake invoice
    // is the point, and finance understands that without a single acronym.
    speak: 'Right now someone outside the company can send an email that looks '
      + 'exactly like it came from one of their own people. The version of this '
      + 'that costs real money is a customer or a supplier paying an invoice they '
      + 'were certain came from the finance team.',
    cost_questions: [
      'Has anyone here ever had a customer pay an invoice that turned out not to be yours?',
      'Who would catch it if a supplier changed their bank details by email?',
      'What is the largest single payment that could go out on an email approval alone?',
    ],
    tone: 'Concrete and money-shaped. Never say DMARC, SPF or DKIM unless they do first.',
    proof: 'The published DNS policy for their domain — readable by anyone, which is the point.',
    by_role: {
      finance: {
        speak: 'Someone outside the company can send an email that looks like it came '
          + 'from your own team. The way it costs money is a supplier "updating" their '
          + 'bank details, or a customer paying an invoice that was never yours.',
        cost_questions: [
          'What is the largest payment that could go out on an email approval alone?',
          'If a supplier emailed new bank details tomorrow, who would check that by phone before it went out?',
          'Has a customer ever told you they paid an invoice you never sent?',
        ],
      },
      owner: {
        speak: 'Anyone can send email that appears to come from your company. When that '
          + 'lands on one of your customers, they do not blame the impersonator — they '
          + 'remember it as something that happened with you.',
        cost_questions: [
          'If one of your bigger customers got a fake invoice with your name on it, who would they call?',
          'How much of your new business comes from referrals from existing customers?',
        ],
      },
      ops: {
        speak: 'Your suppliers and customers can receive email that looks like it came '
          + 'from your team. It usually surfaces as a payment that never arrives and a '
          + 'week of people chasing where it went.',
        cost_questions: [
          'Who would notice if a supplier stopped receiving your invoices?',
          'How long would it take to work out that a payment went somewhere else?',
        ],
      },
      // They already know. Pretending otherwise is condescending, and a cold
      // caller reciting their DNS records to them is the fastest way to lose.
      it: {
        speak: 'They almost certainly know this already. Do not tell them. The live '
          + 'question is ownership and authority: enforcing it breaks somebody\'s '
          + 'mail flow, so it never gets prioritised, and they are the one who gets '
          + 'called when a spoofed invoice gets paid.',
        cost_questions: [
          'Is enforcing that yours to decide, or does it need sign-off from someone who does not want mail to break?',
          'How many outside services send email as your domain right now?',
          'When something does get through, does it land on you regardless of whose decision it was?',
        ],
      },
      security: {
        speak: 'They own this and know the state of it. The useful conversation is not '
          + 'the gap, it is what they are carrying without the headcount to close it.',
        cost_questions: [
          'What is stopping you enforcing it — technical, or organisational?',
          'What else is on that list ahead of it?',
        ],
      },
    },
  },

  security_gaps: {
    strength: 'support',
    audience: ['it', 'ops'],
    speak: 'Corroboration that nobody currently owns this, not a reason to call. '
      + 'It says the gap is real; it does not say why today.',
    cost_questions: [
      'Who owns this today — is it somebody\'s actual job, or is it whoever notices first?',
    ],
    tone: 'Only after they have engaged. Opening here means opening on a technicality.',
    proof: 'What is publicly observable from outside their network.',
  },

  tech_stack: {
    strength: 'never',
    audience: [],
    speak: 'Internal only. Tells us which platform and therefore which risks are '
      + 'plausible. Saying it out loud sounds like we scanned them, because we did.',
    cost_questions: [],
    tone: 'Never spoken.',
    proof: 'Response headers. Do not volunteer this — it makes the call feel invasive.',
  },

  incumbent_vendors: {
    strength: 'never',
    audience: [],
    speak: 'Internal only. Shapes which objection is coming and which battlecard '
      + 'answers it. Naming their vendor unprompted is a losing opening.',
    cost_questions: [
      // Only once THEY raise the vendor.
      'What does that cover after hours and at weekends?',
      'Who is watching it when the alert fires at 2am?',
    ],
    tone: 'Reactive only. Wait for them to bring it up.',
    proof: 'Named in their own job posting or press.',
  },
};

// WHAT EACH SIGNAL CAN BE A REASON FOR.
//
// A signal is only a trigger for a play whose story it belongs to. Arctic Wolf
// hiring a security engineer is a fine trigger for someone selling coverage and
// noise for DRiX arguing that their channel tells one story. The frame copy
// above is written from a coverage seller's chair, so without this the
// strongest signal on the account headlined every play regardless of what the
// play was about, and paid it ten freshness points for the privilege.
//
// Tested against the chosen strategy's own words. `news` has no fixed topic,
// so it must share words with the strategy instead.
const ABOUT = {
  breach_history: /\b(breach|incident|attack|ransom|fraud|compromis|recover|resilien|insur|outage|downtime)/i,
  open_roles: /\b(hir(e|es|ed|ing)\b|headcount|staff|talent|recruit|coverage|capacity|bandwidth|turnover|attrition|understaff|burnout|stretched)/i,
  email_security: /\b(e-?mail|phish|spoof|impersonat|invoice|payment|wire|bec\b|dmarc)/i,
  security_gaps: /\b(securit|exposure|vulnerab|attack surface|patch|complian|audit)/i,
  tech_stack: /\b(stack|platform|tooling|migrat|integrat|consolidat)/i,
  incumbent_vendors: /\b(vendor|incumbent|renewal|contract|switch|replac|displac|consolidat)/i,
};

const STRATEGY_STOPWORDS = new Set(['their', 'there', 'which', 'about', 'would', 'could', 'should', 'these', 'those', 'being', 'other', 'without', 'company']);

/**
 * Does this signal belong to the chosen play's story?
 *
 * @param item      a translated signal ({ signal, evidence }) or a summarized
 *                  one ({ signal, summary })
 * @param strategy  the chosen strategy, or null when nothing has been chosen,
 *                  in which case every signal still qualifies
 */
function fitsStrategy(item, strategy) {
  if (!item) return false;
  if (!strategy) return true;
  const text = [strategy.title, strategy.pain_anchor, strategy.customer_pain, strategy.why]
    .filter(Boolean).join(' ').toLowerCase();
  if (!text) return true;
  const about = ABOUT[item.signal];
  if (about) return about.test(text);
  // No fixed topic: it has to share at least two real words with the play.
  const words = String(item.evidence || item.summary || '').toLowerCase().match(/[a-z]{5,}/g) || [];
  const stems = [...new Set(words.filter(w => !STRATEGY_STOPWORDS.has(w)).map(w => w.slice(0, 5)))];
  return stems.filter(s => text.includes(s)).length >= 2;
}

const STRENGTH_RANK = { opener: 0, support: 1, never: 2 };

/**
 * Translate detected signals into what can actually be said, strongest first.
 *
 * @param summarized  from plays.summarizeSignals() — [{ signal, summary, freshness, age_days }]
 * @returns { openers[], support[], internal[], canColdOpen }
 */
function translate(summarized = [], { title = null } = {}) {
  const role = roleOf(title);

  const framed = summarized
    .map(s => {
      const frame = FRAMES[s.signal];
      if (!frame) return null;
      // The role-specific phrasing when we have one, the neutral fallback when
      // the title is unrecognised. Never a role-generic line when we know better.
      const angled = (frame.by_role && frame.by_role[role]) || null;
      return {
        signal: s.signal,
        strength: frame.strength,
        audience: frame.audience,
        // The evidence stays attached but is explicitly separated from the
        // consequence, so a prompt cannot confuse the two.
        evidence: s.summary,
        consequence: angled?.speak || frame.speak,
        // The educated guess and the move it implies. Separate from the
        // consequence on purpose: the consequence is what is TRUE, the read is
        // what we THINK, and a rep is entitled to know which is which.
        read: angled?.read || frame.read || '',
        next: angled?.next || frame.next || '',
        cost_questions: angled?.cost_questions || frame.cost_questions,
        tone: frame.tone,
        proof_if_asked: frame.proof,
        // True when this frame is aimed at the person we are actually calling —
        // a payments story told to an IT director is a wasted opener.
        owned_by_this_role: frame.audience.includes(role),
        angled_for: angled ? role : null,
        age_days: s.age_days,
        freshness: s.freshness,
      };
    })
    .filter(Boolean)
    .sort((a, b) => (STRENGTH_RANK[a.strength] - STRENGTH_RANK[b.strength])
      // Among equally strong signals, lead with the one this contact actually
      // owns. A payments story is a strong opener for a CFO and a wasted one
      // for an IT director, even though the underlying finding is identical.
      || (Number(b.owned_by_this_role) - Number(a.owned_by_this_role))
      || ((a.age_days ?? 999) - (b.age_days ?? 999)));

  const openers = framed.filter(f => f.strength === 'opener');
  return {
    role,
    openers,
    support: framed.filter(f => f.strength === 'support'),
    internal: framed.filter(f => f.strength === 'never'),
    // The honest answer to "should we cold call this account at all". If nothing
    // company-specific has happened, there is no why-now, and pretending
    // otherwise is what produces a queue where every row looks the same.
    canColdOpen: openers.length > 0,
  };
}

// Dropped into the call-touch prompt. States the rule in the terms the writer
// keeps getting wrong, with the failure spelled out rather than implied.
const CONVERSATION_RULES = `WHO IS ACTUALLY ON THE PHONE

Assume the person who picked up is NOT technical and did not ask to be called.
At this company size it is as likely to be an office manager, an operations lead,
an owner, or someone screening calls as it is anyone in IT. Write every spoken
line so that person can follow it, care about it, and decide to keep listening.

WHAT YOU MAY OPEN WITH

Open on a business consequence: money, disruption, time, reputation, or a
specific thing that recently happened to THEIR company. Never open on a technical
finding. "Your domain has no DMARC record" and "your site is missing two security
headers" are disqualifying openers — they are unanswerable by the person holding
the phone, and they make the call sound like a scan report.

The technical evidence is WHY WE CALLED. It is not WHAT WE SAY.

HOLD THE PROOF BACK

Keep the technical detail in reserve for "how would you know that?" Answered then,
it is credible. Volunteered first, it is creepy.

NO JARGON IN SPOKEN LINES

Never say DMARC, SPF, DKIM, SIEM, EDR, MDR, XDR, SOC, endpoint, posture or
attack surface in the opener or voicemail — unless the prospect says it first.
Say what happens to the business instead. "Someone can send an email that looks
like it came from your CFO" beats "your SPF is not enforced," and it is the same
fact.

WHO YOU ARE, RELATIVE TO WHO YOU ARE CALLING

The rep using this is a working salesperson, not a specialist. The contact may be
a CTO, a CISO or an owner: senior, and in many cases expert in the exact subject
being raised. That asymmetry is
the single easiest thing to get wrong, and getting it wrong does not merely lose
the call: it gets the vendor remembered as arrogant, which costs every future
call into that account.

NEVER ASSERT A JUDGEMENT ABOUT THEIR OWN DOMAIN.

Specifically, never say or imply:
- that you looked at their site, systems or infrastructure and found problems
- that something you observed "signals", "indicates" or "suggests" anything about
  their priorities, their budget, or how their team is run
- that they are missing, lacking or exposed on anything
- their domain name as the object you inspected

This line is disqualifying, and it contains no jargon at all:

  "I noticed a few core web security gaps on ndbt.com that usually signal
   competing IT priorities."

A non-specialist caller has just told a bank's CTO that their own website reveals
dysfunction inside their own department. A CTO would blacklist the vendor for
that, and would be right to.

ASK, DO NOT TELL. The trigger is why YOU called; it is not a verdict on THEM. To
a senior technical contact the honest, respectful move is to ask what they own
and what is on their plate — and to let them tell you what is hard.

YOU ARE HAVING A BUSINESS CONVERSATION, NOT A TECHNICAL ONE

This is the rule the others hang off, and it is the one most often broken while
every other rule is obeyed.

The rep is not their engineer, their consultant or their support team. They are
opening a BUSINESS conversation: what this costs, what it risks, what it does to
the bank's reputation with its own customers, what a regulator would ask about
it, what it takes off the plate of someone senior.

Technical subjects may be NAMED, in passing, as an example of a category. They
may never be the substance, and you may never go a level deeper into them.

  Right: "email security matters to a bank's reputation, the DMARC side of it
          and everything around it"
  Wrong: "you have DMARC reject enforced across your M365 environment"

The second one is disqualifying twice over. It tells them the configuration of
their own estate, which they built and you did not, and it drags a non-specialist caller
into a technical discussion they cannot win with the person who owns it. Being
right does not save it. A prospect who has to correct a vendor's caller
about their own environment has learned something about the vendor, not about
the product.

NEVER DESCRIBE THEIR ENVIRONMENT BACK TO THEM

No product names they run, no configuration state, no architecture, no
deployment detail. Not their M365 tenancy, not their enforcement policy, not
what is or is not "locked down". You were not given it, and where you think you
were, you were given a fact about the outside of their estate, not the inside.

Name the business stake. Then ASK.

SOUND LIKE A PERSON

Under 55 words. Short sentences. No compound consulting constructions, no
"versus" framings, no "bandwidth". If you would not say it out loud to a stranger
without stumbling, rewrite it.

Delivery guidance must never tell the rep to sound like a technical peer. A card
that shipped said "peer-level, inquisitive, like an industry engineer comparing
notes", and a rep who takes that instruction seriously will be found out
in one question. Curious and businesslike is credible and survives contact.
Pretending to expertise you do not have does not.

IF THERE IS NO REAL TRIGGER

Say so plainly in why_now rather than dressing a universal technical finding up
as news. A cold touch honestly labelled is more useful to a rep than a fake
reason to call.`;

// ─── THE GUARD ───────────────────────────────────────────────────────────────
//
// Deterministic, no LLM. A prompt rule is a request; this is a check. The model
// will drift back toward jargon eventually — it always does, because the source
// material is technical — and this fails the card before a rep reads it aloud.

// Matched case-insensitively, on word boundaries so "SOC" does not fire inside
// "social" and "EDR" does not fire inside "ledger".
// Two lists, because "no jargon" is too blunt once we know the role.
//
// Leading with a SCAN RESULT is the actual sin, and it is a sin with everyone —
// worse, not better, with technical people. An IT director who hears a cold
// caller recite their DNS records thinks "no kidding, and who are you?" So these
// are banned in the opener and voicemail regardless of who we are calling.
const SCAN_FINDINGS = [
  'DMARC', 'SPF', 'DKIM', 'DNS', 'MX record', 'TLS', 'SSL',
  'CVE', 'zero-day', 'pen test', 'vulnerability scan', 'security header',
  'attack surface', 'security posture', 'threat vector',
];

// Ordinary vocabulary inside the profession. Meaningless to a CFO or an owner,
// and talking down to a security manager by avoiding them is its own mistake.
const TRADE_VOCABULARY = [
  'SIEM', 'EDR', 'MDR', 'XDR', 'SOAR', 'SOC', 'endpoint',
];

// Roles for whom trade vocabulary is just how they talk.
const TECHNICAL_ROLES = new Set(['it', 'security']);

// ─── THE SIN THE ACRONYM LIST MISSED ─────────────────────────────────────────
//
// Banning DMARC and CSP only bans the vocabulary. This got through:
//
//   "I noticed a few core web security gaps on ndbt.com that usually signal
//    competing IT priorities."
//
// Not one banned word in it, and it is worse than any of them. The rep is
// telling a bank's CTO that their own website reveals dysfunction inside their
// own department — auditing an expert, unsolicited, in the one area they are
// paid to be expert in. The correct response to that call is to blacklist the
// vendor, and a CTO would.
//
// So the guard matches the CONSTRUCTION, not the words:
//
//   1. asserting a deficiency in something they own
//   2. diagnosing their organisation from an external observation
//   3. naming their own property as the thing you inspected
const SCAN_CONSTRUCTIONS = [
  {
    // "I noticed / we saw / I also spotted ... gaps / issues / missing".
    // The optional adverb matters: the line that got through said "I ALSO
    // noticed", and a pattern requiring the verb to follow the pronoun directly
    // missed it entirely.
    re: /\b(?:i|we)\s+(?:\w+\s+){0,2}?(?:noticed|saw|spotted|found|observed|ran|scanned|checked|reviewed)\b[^.?!]{0,90}?(?:gap|gaps|issue|issues|problem|missing|lack|weak|vulnerab|exposure|exposed|risk|misconfig)/i,
    why: 'asserts a deficiency you found in something they own — that is a scan report, and it audits them unsolicited',
  },
  {
    // "...which usually signals / typically indicates..." — about THEM.
    re: /\b(?:usually|typically|often|generally|normally)\s+(?:signals?|indicates?|suggests?|means?|points? to)\b/i,
    why: 'diagnoses their organisation from an outside observation. You are guessing at their internal priorities to their face',
  },
  {
    // "your site / infrastructure / endpoints IS / HAS / LACKS ..."
    re: /\byour\s+(?:site|website|domain|infrastructure|setup|stack|environment|systems?|network|endpoints?|servers?)\b[^.?!]{0,45}\b(?:is|are|has|have|lacks?|missing|shows?|reveals?|indicates?|appears?)\b/i,
    why: 'tells them something about their own property. To a technical contact this is a lecture from someone with no standing in it',
  },
  {
    // "I saw you have DMARC reject enforced across your M365 environment."
    //
    // This shipped, and it is the worst line the product has produced. A non-specialist
    // caller telling a bank's security leadership the configuration of their own
    // estate. Being RIGHT does not save it: they built it, and a prospect who has
    // to hear their own setup described back to them has learned something about
    // the vendor rather than about the product.
    re: /\b(?:i|we)\s+(?:\w+\s+){0,2}?(?:saw|see|noticed|noted|can\s+see|understand)\b[^.?!]{0,60}?\byou(?:'ve|\s+have|\s+are|\s+run|r)\b/i,
    why: 'describes their own environment back to them. They built it, you did not, and being right about it does not make it less presumptuous',
  },
  {
    // Their stack, their tenancy, their enforcement state, asserted at them.
    re: /\byour\s+(?:m365|microsoft\s*365|office\s*365|o365|azure|aws|gcp|okta|google\s+workspace|exchange|tenant|tenancy)\b|\b(?:dmarc|spf|dkim|mfa|sso)\s+(?:is\s+)?(?:reject|enforced|enabled|configured|set\s+to|policy)\b/i,
    why: 'states what they run and how it is configured. The rep was not given this, cannot defend it, and does not need it to have a business conversation',
  },
  {
    // Reading their domain back to them as the thing you inspected.
    re: /\b(?:on|at|across)\s+[a-z0-9][a-z0-9-]*\.(?:com|net|org|io|co|bank|us|ai|dev)\b/i,
    why: 'names their domain as the thing you inspected, which makes the call sound automated and invasive',
  },
];

// An opener a person would actually say out loud. The example that prompted this
// was 58 words in two compound sentences and read like a consulting deck.
const MAX_OPENER_WORDS = Number(process.env.MAX_OPENER_WORDS || 55);

const JARGON = [...SCAN_FINDINGS, ...TRADE_VOCABULARY];

// Only the lines a rep says out loud. Objection counters are exempt: by then the
// prospect has raised the subject themselves, and matching their vocabulary is
// correct rather than alienating.
const SPOKEN_FIELDS = ['opener', 'voicemail'];

// ─── PRESUMPTION ─────────────────────────────────────────────────────────────
//
// A different failure from the vocabulary one above, and the exemption on
// counters does not cover it. The line QC caught on Bank OZK was:
//
//     "A small team can't watch alerts around the clock"
//     "most banks your size have someone"
//
// Neither uses jargon. Both assert a fact about the prospect that nothing
// established: their team size. The rep cannot defend either one, and the
// prospect knows the answer, so the only thing a wrong guess proves is that
// the research was thin.
//
// The repair is never to delete the point, because the point underneath it is
// usually right. It is to move it from an assertion into a pattern: "most
// companies in your position" invites them to confirm or correct, where "your
// small team" invites them to correct you and then stop listening.
//
// Scoped deliberately narrow. These fire on claims about the PROSPECT's own
// staffing, budget, tooling and posture, not on general industry statements,
// because "most regional banks run lean" is a pattern and is allowed.
const PRESUMPTIONS = [
  {
    // "your small team", "a team your size", "banks your size"
    re: /\b(?:your|their)\s+(?:small|lean|tiny|limited|stretched|overworked|understaffed|skeleton)\s+(?:team|staff|crew|group|department)\b|\b(?:a\s+)?(?:team|company|bank|firm|organisation|organization)\s+(?:of\s+)?your\s+size\b|\b(?:banks|companies|firms|teams)\s+your\s+size\b/i,
    why: 'asserts how big their team is. Nobody established it, they know the answer, and a wrong guess ends the credibility of everything after it',
    fix: 'make it a pattern they can confirm or correct: "most companies in your position", then ask',
  },
  {
    // Bare "a small team can't ...". No "your" anywhere, and it still lands as a
    // claim about them, because it is said in answer to their objection. This
    // is the exact line QC caught: "A small team can't watch alerts around the
    // clock". The fix is one word: drop the adjective and the point survives
    // intact, because the point was never about the size.
    re: /\b(?:a|the|their)\s+(?:small|lean|tiny|limited|skeleton|one[\s-]person|two[\s-]person)\s+(?:team|staff|crew|soc|department)\b/i,
    why: 'implies they have a small team. Said in answer to their objection it reads as a claim about them, not a general statement',
    fix: 'drop the size adjective. "A team cannot watch alerts around the clock without dedicated coverage" makes the same point and asserts nothing',
  },
  {
    // "you don't have", "you lack", "you're missing" — about their operation.
    re: /\b(?:you|they)\s+(?:do\s?n[o']t|don't|dont|lack|are\s+missing|have\s+no|haven'?t\s+got)\b[^.?!]{0,40}\b(?:coverage|team|staff|analyst|analysts|tooling|tools|process|monitoring|resources?|budget|capacity)\b/i,
    why: 'tells them what they do not have. If it is true they already know, and if it is false the call is over',
    fix: 'ask whether it is true instead of asserting it',
  },
  {
    // "you're understaffed / stretched thin / short-handed"
    re: /\b(?:you(?:'re|\s+are)|they(?:'re|\s+are))\s+(?:understaffed|short[\s-]?(?:handed|staffed)|stretched(?:\s+thin)?|overwhelmed|struggling|drowning)\b/i,
    why: 'diagnoses their operation to their face from outside it',
    fix: 'name the pattern, then ask whether it holds for them',
  },
  {
    // A specific headcount asserted at them.
    re: /\b(?:your|their)\s+(?:team|staff|soc|department)\s+(?:of|is|has)\s+(?:only\s+)?(?:\d+|one|two|three|four|five|a\s+handful)\b/i,
    why: 'states a headcount. The ground truth marks headcount as never to be stated unless it was detected',
    fix: 'drop the number, or ask how the coverage is split',
  },
];

/**
 * Find assertions about the prospect that nothing established.
 *
 * Runs over any set of named strings, so it covers objection counters and
 * bullet points as easily as a spoken line. Returns what was matched and how to
 * repair it, because "this is wrong" without "here is the shape it should take"
 * produces a second draft with the same problem.
 *
 * @param fields  { name: string | string[] }
 * @returns [{ field, index, term, why, fix, line }]
 */
function checkConstructions(fields = {}) {
  const found = [];
  for (const [field, value] of Object.entries(fields || {})) {
    const items = Array.isArray(value) ? value : [value];
    items.forEach((text, index) => {
      if (typeof text !== 'string' || !text.trim()) return;
      for (const c of SCAN_CONSTRUCTIONS) {
        const m = text.match(c.re);
        if (m) {
          found.push({
            field,
            index: Array.isArray(value) ? index : null,
            term: m[0].trim().slice(0, 60),
            why: c.why,
            line: text.slice(0, 200),
          });
          break;
        }
      }
    });
  }
  return found;
}

function checkPresumptions(fields = {}) {
  const found = [];
  for (const [field, value] of Object.entries(fields || {})) {
    const items = Array.isArray(value) ? value : [value];
    items.forEach((text, index) => {
      if (typeof text !== 'string' || !text.trim()) return;
      for (const p of PRESUMPTIONS) {
        const m = text.match(p.re);
        if (m) {
          found.push({
            field,
            index: Array.isArray(value) ? index : null,
            term: m[0].trim().slice(0, 60),
            why: p.why,
            fix: p.fix,
            line: text.slice(0, 200),
          });
          break;                         // one finding per line is enough to fix it
        }
      }
    });
  }
  return found;
}

/**
 * @returns { pass, violations: [{ field, term, line }] }
 */
function checkSpokenLines(card = {}, { title = null } = {}) {
  const role = roleOf(title);
  const banned = TECHNICAL_ROLES.has(role)
    ? SCAN_FINDINGS                       // they speak the trade; scan results still lose
    : [...SCAN_FINDINGS, ...TRADE_VOCABULARY];

  const violations = [];
  for (const field of SPOKEN_FIELDS) {
    const text = card[field];
    if (typeof text !== 'string' || !text) continue;
    for (const term of banned) {
      const re = new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      if (re.test(text)) {
        violations.push({
          field,
          term,
          line: text.slice(0, 160),
        });
      }
    }
  }
  // Construction checks. These apply to the opener and voicemail for EVERY role,
  // and they are the ones that matter most with a senior technical contact.
  for (const field of SPOKEN_FIELDS) {
    const text = card[field];
    if (typeof text !== 'string' || !text) continue;
    for (const c of SCAN_CONSTRUCTIONS) {
      const m = text.match(c.re);
      if (m) violations.push({ field, term: m[0].trim().slice(0, 60), construction: true, why: c.why, line: text.slice(0, 200) });
    }
  }

  // Length, because "sounds fake" is usually "nobody talks in 58-word sentences".
  const opener = card.opener;
  if (typeof opener === 'string' && opener.trim()) {
    const words = opener.trim().split(/\s+/).length;
    if (words > MAX_OPENER_WORDS) {
      violations.push({
        field: 'opener', term: `${words} words`, construction: true,
        why: `an opener this long is read, not spoken — keep it under ${MAX_OPENER_WORDS} words`,
        line: opener.slice(0, 200),
      });
    }
  }

  return { pass: violations.length === 0, violations, role };
}

module.exports = {
  translate, roleOf, FRAMES, CONVERSATION_RULES, STRENGTH_RANK, fitsStrategy, ABOUT,
  checkSpokenLines, JARGON, SCAN_FINDINGS, TRADE_VOCABULARY, TECHNICAL_ROLES, SPOKEN_FIELDS,
  checkPresumptions, PRESUMPTIONS, checkConstructions,
  SCAN_CONSTRUCTIONS, MAX_OPENER_WORDS,
};
