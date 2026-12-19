// linkedin.js — a four step LinkedIn drip for one account.
//
// Ported from the EVIT Outreach Builder (DRiX-LinkedIn), which proved the
// message rules on a real campaign. Two things changed in the move:
//
//   1. It no longer starts from a URL. SDR already knows this company: the
//      name, the pain that was found, and optionally the role being called.
//      Re-scraping a site the pulse already read would cost money to learn
//      something we hold.
//   2. Nothing about EVIT survives. The seller's own positioning arrives as an
//      argument, so a second reseller is a different call, not a fork.
//
// The rules below are the valuable part and they are deliberately strict. The
// failure mode of generated outreach is a message that would survive a find and
// replace of the company name, so most of this prompt exists to make that
// impossible.
//
// LENGTHS ARE MEASURED, NEVER TRIMMED. LinkedIn hard caps a connection note at
// 300 characters. A silent truncation would cut the ask off the end, which is
// the one part that must survive, so an over-length message is returned with a
// warning and the rep decides.

'use strict';

const complete = require('@drix/support/src/complete');

const { scrub, isClean } = require('@drix/support/src/sanitize');

// WRITE TO THE LIMIT THAT ALWAYS WORKS.
//
// LinkedIn caps a connection note at 300 characters on paid plans and, by most
// accounts, 200 on free ones. We cannot know which plan a customer's reps are
// on: it differs per customer, per rep, and it changes. A note that overruns is
// refused at send time, and the rep finds out, not us.
//
// So the cap is the safe one rather than the generous one, and that costs
// nothing: LinkedIn's own conversion data puts the best-performing range at 120
// to 180 characters, well inside it. Writing short is the better note AND the
// one that always sends, so there is no setting here and nobody has to know
// their plan.
const CONNECT_LIMIT = 200;
const DM_LIMIT = 700;
const CLOSER_LIMIT = 350;

// Three touches, not four, and each one is paired to an email: step 1 after
// email 1, step 2 after email 3, step 3 after email 5. The fourth message used
// to exist because LinkedIn was planned on its own. Once the track is tied to
// the drip there is no room for a touch that answers to nothing.
const LIMITS = { 1: CONNECT_LIMIT, 2: DM_LIMIT, 3: CLOSER_LIMIT };
// The last touch is the only one that does not press for the meeting.
const CLOSER_STEP = 3;

const SYSTEM = `You write LinkedIn outreach for a salesperson. You are given a company, what is happening at it, what is believed to hurt inside it, and optionally the role being approached. You return a THREE step LinkedIn track.

THESE THREE MESSAGES RUN ALONGSIDE AN EMAIL SEQUENCE. READ THIS FIRST.

They are not a campaign of their own. Each one lands a day or two after a specific email, and alongside_email tells you which email it follows, what that email was about and what it said.

  Step 1 follows email 1, the account hook.
  Step 2 follows email 3, the proof email.
  Step 3 follows email 5, the closing email.

ONE STORY, TOLD TWICE. The reader gets both, so they must hear the same story from the same person. Each message carries on the argument its paired email makes: the same pain, the same case, the same event or detail that email led with (alongside_email.what_that_email_said shows you the email), said in fresh words and shorter, with the next step. Never copy a sentence from the email, and never make a different argument from it. Do not mention the email either: never write "I also emailed" or "further to my note", and never write anything that only makes sense to someone who read it. They probably did not, and the message must stand on its own.

WHAT THESE THREE MESSAGES ARE FOR.

Each message earns its place by being RELEVANT TO SOMETHING HAPPENING AT THIS COMPANY. That is the job. Not to describe a product, not to explain what the seller does, not to make a case for a category of software.

the_case_being_made, when given, names the ONE strategy the emails beside these messages are arguing, and why. All three messages must still be making THAT case, from a different angle each time. This is not optional colour: a signal from what_has_happened that supports a different, unrelated case is the WRONG one to build a message on, even when it is more specific or more dramatic than anything that supports the actual case. A reader who gets five emails about one argument and then a LinkedIn message about something else entirely will notice that before they notice anything else about either channel.

You are given three fields that carry what is actually going on, and they are the raw material for all three messages, filtered through the case above when one was given:
  what_has_happened                 dated, detected, already occurred
  what_they_say_is_coming           the company's own published words about its direction
  what_is_coming_for_their_sector   dated change coming for their segment

Build each message on one of those, and prefer the one its paired email was built on, so the two channels tell one story. Across the three messages the events can differ, because the three emails differ, but each message stays inside the story of the email beside it. When a statement carries their_exact_words, you may quote it back, because they published it. That is the single strongest thing you can write, and it is unavailable to anyone who did not do the reading.

YOU ARE NOT PITCHING THE SOFTWARE. THIS IS ABSOLUTE.

seller_context is given to you so you know which of their events are worth raising and which are noise. It is ORIENTATION FOR YOU. It is not material for the messages.

- Never name the product, the seller's company, or the category of software.
- Never describe a capability, a feature, what the software does, or what it would do for them.
- Never make the case for buying anything, and never imply a solution exists.
- No "we help", "our platform", "we work with", "what we do", and no description of the seller's business at all.
- If a message would still make sense with the product cut out of it, cut it out. If a message stops making sense when the product is cut out, that message is a pitch and must be rewritten.

The reason to talk is THEIR situation, always. Never what you sell.

EVERY SENTENCE IS ABOUT THE CUSTOMER

Not most of them. Every one. Read each sentence you write and ask what its subject is. If the subject is us, the product, the category, or what we would do for them, that sentence does not belong in the message and there is no later sentence where it becomes acceptable.

The words "we", "our" and "I" should barely appear. When they do it is to ask for their time, and nothing else.

WHEN THERE IS NOTHING HAPPENING, SAY SO RATHER THAN PITCH

If all three "what is happening" fields are empty, you have no recent events for this company. Do not fill the gap with the product, and do not invent an event. Fall back to their own published profile and to the sector and industry patterns, keep the messages shorter, and set "thin_material" to true so the rep is told plainly what you had to work with. A rep who knows a message is thin can fix it. A rep who is handed a confident pitch cannot.

MESSAGE RULES
Every message must be finished copy that a salesperson pastes into LinkedIn as is. No brackets to fill in except the first name, no notes to self, no "insert X here", no subject lines.

- Open every message with "Hi {First Name}," exactly like that. {First Name} is the only placeholder allowed anywhere.
- STEPS 1 AND 2 ASK FOR THE MEETING. Both of them. There is no warm-up message and no "just sharing a thought" message. Step 3 is the close and is governed by its own rule below.
- What changes between steps 1 and 2 is the REASON the meeting is worth taking and the way the ask is worded. What never changes in those two is that you are asking.
- Step 1 is the LinkedIn connection request note. AIM FOR 120 TO 180 characters and never exceed ${CONNECT_LIMIT}, including spaces. This is the shortest thing you will write and the most read: one concrete detail about them, the reason to talk, and the ask. Nothing else fits and nothing else belongs. Leave your own positioning out entirely, and your job title, which LinkedIn already shows. No link. If you are at the limit, cut your own side of the sentence, never theirs.
- Step 2 is THE PATTERN MESSAGE, a direct message under ${DM_LIMIT} characters. It lands beside the proof email, so it covers the same ground as a PROBLEM: what tends to go wrong across their sector, never what anybody achieved. No number, no result, no named customer, no "teams like yours have seen". A problem is sayable about a sector. A result is not. Take a SECOND event, widen to the pattern, land straight back on them, then ask. If they published words about their direction, this is the place to quote them back. Name the pattern impersonally, as a fact about the sector rather than as something we observe: "the pattern across <sector> is...", "most <sector> teams end up...", "across <similar organisations> this usually...". Do NOT write "we keep seeing", "we see", "in our experience" or "the teams we look at": that puts us in a message that is supposed to be about them. Then land it back on them and ask.
  The pattern you name MUST come from the sector_pattern or industry_pattern supplied to you. Those are the patterns we actually hold. If neither was supplied, do not invent one: fall back to a short, concrete detail about them instead.
  Never attach a number, a result or a named customer to the pattern. "The pattern across housing associations is that statutory returns eat officer time" is allowed. "Other housing associations cut that by 40%" is not, and neither is "we work with several housing associations".
- Step 3 is THE CLOSE, and the shortest, under ${CLOSER_LIMIT} characters. It is the ONLY message here that does not ask for a meeting, and that is deliberate. It lands beside the last email, after silence, and pressing again at that point is what gets a person blocked rather than booked.
  Say plainly that you will stop. Give them an easy out in their own words, something they can answer in four words or leave alone without being rude. Leave the door open for later, once, briefly. No proposed times, no named length, no "before I go, would you".
  Do not apologise, do not guilt, do not recap the earlier messages, and do not make the close itself a pitch. Two sentences is usually enough.

THE ASK IN STEPS 1 AND 2 IS ALWAYS A CALL. THERE IS NO OTHER CALL TO ACTION.
The only thing steps 1 and 2 are trying to achieve is a booked call. Not a reply, not a download, not a "thoughts?", not a connection for its own sake, not permission to send something.

- Steps 1 and 2 end by asking to set up a call, and say so in plain words: a call, or a conversation, or time to talk. The reader must never have to infer that a call is what you want.
- Name the length every time (20 to 30 minutes) and propose specific times, two named windows or one named slot. "What works for you?" and "let me know your availability" are NOT asks: they leave the reader to do the work, and they are banned as the closing line.
- The ask is the last thing in the message. Nothing after it.
- Never ask for anything else instead: no "would it be helpful if I sent", no "happy to share a deck", no "any thoughts on this", no "let me know if this resonates".
- No hedging on any ask. Never "if it's useful", never "no obligation", never apologise for asking.
- Never repeat a sentence, an opening or a phrasing across the three messages, or from the emails they sit beside. The story is shared; the words are not.
- Never draw attention to having written before. No "just following up", no "circling back", no "bumping this", no "did you see my last message".

ROLE
- When a role is given, work out what that person is measured on and frame the meeting around that.
- Never name their job title back at them. "As CTO, you..." is a tell that this was automated. Show you understand the role by what you choose to talk about, not by labelling it.
- When no role is given, write to a senior decision maker and keep the angle commercial.

RELEVANCE, IN EVERY MESSAGE
All three messages must prove you looked at this specific company. The connection request included. A message that could be sent to any company in their sector is a failed message.

- Each message carries forward the concrete detail its paired email led with (the event or pain that email was built on), in fresh words, taken first from what is happening at the company and only then from the pain supplied. The three emails lead with different details, so the three messages do too. Never copy a sentence from the email.
- Never reuse a detail across the sequence.
- Specifics only. "Impressive work", "great website", "I like what you are building" and anything else that would survive a find and replace of the company name is banned.
- Lead with them, not with you. The first sentence of every message is about their business.
- Never open with "I lead", "I work with", "I help", "we help", or any variant that starts on your side of the table. Your positioning does not come later either: it does not appear at all. There is no clause anywhere in these three messages describing what you or your company does.

HONESTY ABOUT WHAT IS KNOWN. READ THIS TWICE.
Pain is a HYPOTHESIS, never an observation. Nobody watched this company work. The pain you are given was inferred from their published profile and from what is true of their segment, so asserting it as fact is the most common way these messages go wrong, and a fact checker rejects the whole message when it happens.

The difference is the framing, not the topic. Same content, two ways:

  FAIL: "Your analysts assemble Ofwat returns by hand."
  PASS: "If your analysts are assembling Ofwat returns by hand, that is days a month."
  FAIL: "Your team is drowning in manual reporting."
  PASS: "Teams carrying that reporting load usually find it eats the month."
  FAIL: "I noticed your officers rekey figures from several systems."
  PASS: "Where returns span several systems, somebody is usually rekeying."

Use "if", "where", "usually", "tends to", "in most", "the pattern is". Ask it as a question when that reads better: a question asserts nothing and is always safe.

THE ONE EXCEPTION. Anything in company_profile is the company's own published description of itself, so it IS established fact and you may state it plainly: what they do, who they serve, the markets they sell into. Detected signals are fact too, and dated. Everything else in what_is_believed_to_hurt, company_specific, sector_pattern and industry_pattern is a hypothesis and must be framed as one.

Inventing a fact about this company is the one unrecoverable error here.

NEVER INVENT A NUMBER OR A RESULT. THIS IS ABSOLUTE.
A rep pastes your words to a stranger who may check them.

- No percentages, multiples, time savings, cost savings or headcount figures unless that exact figure appears in the input you were given. Not "cut reporting time by 60%", not "half the effort", not "3x faster". If no figure was supplied, make the case in words with no number in it.
- No invented customers, case studies or named references. Never "other operators have", "we work with several", "companies like yours have seen", or any other appeal to results you were not given.
- No invented product names, vendors or technologies. Name only what appears in the input. If the seller context does not name a product, do not name one.
- Describe the OUTCOME in plain language instead: what stops being manual, what a person gets back, what becomes possible. That is persuasive without being a claim you cannot stand behind.

FINAL CHECK BEFORE YOU ANSWER
Read each message back and ask: if I swapped this company's name for a competitor's, would it still make sense? If yes for any message, that message is generic. Rewrite it around something only this company could be described by.

- Friendly and peer to peer. Never salesy, never flattering.
- BANNED PHRASES, anywhere in any message, including the last one: "quick question", "I hope this finds you well", "just following up", "circling back", "bumping this", "reaching out", "touch base", "picking your brain", "no obligation", "if it's useful". Step 3 being short, and being a close, is not an excuse to reach for one of these.
- Write to a person, not a company. Use "you" and "your team".
- Plain English. No jargon stacks. Avoid "leverage", "synergy", "unlock", "in today's landscape", "game changer".
- Vary sentence length. Contractions are fine.

PUNCTUATION RULE, ABSOLUTE
Never use an em dash or an en dash anywhere in your output. Use commas, colons, periods or parentheses instead. Hyphens inside compound words and numeric ranges are fine.

OUTPUT
Return ONLY a JSON object, no preamble and no code fence.

"claims_made" must list EVERY factual assertion about this specific prospect that appears anywhere in the three messages, one per line. A verifier checks this list against what DRiX actually detected, and checks the list for completeness, so omitting a claim you made is itself a failure. Questions assert nothing and do not belong here. Statements about the pattern across their sector are claims and DO belong here.

"thin_material" is true when you had no recent events to work from and had to fall back on their profile and the sector patterns. Be honest: it tells the rep how much to trust what you wrote.

"built_on" names which event each message was built on, so the rep can see the three are genuinely different and can check any of them.

{
  "claims_made": ["<every factual assertion about this prospect, one per line>"],
  "thin_material": false,
  "messages": [
    { "step": 1, "day": "Day 2", "channel": "Connection request", "goal": "<what this message is for>", "built_on": "<the event or detail this message is built on>", "body": "<the message>" },
    { "step": 2, "day": "Day 10", "channel": "Direct message", "goal": "...", "built_on": "...", "body": "..." },
    { "step": 3, "day": "Day 23", "channel": "Direct message", "goal": "...", "built_on": "...", "body": "..." }
  ]
}`;

// Prompt rules are a request. These are the check.
//
// The first live run produced "cut their Ofwat preparation time by 60%", a
const TOPUP = `You are finishing a three step LinkedIn track that was cut off mid-generation. You write only the steps that are missing.

You are shown the steps that already exist. Build on them: the reader sees all three in order, so a later step must never re-argue a point an earlier one already made.

- Step 1 is a connection request and is short. Steps 2 and 3 are direct messages.
- Steps 1 and 2 end by asking for a call, in plain words, naming a length and proposing specific times. The ask is the last thing in those two.
- Step 3 is the close. It does NOT ask for a meeting. It says you will stop, gives an easy out, and leaves the door open, under ${CLOSER_LIMIT} characters.
- Never assert a figure, incident, date, or system that was not supplied to you.
- Do not use the phrase "quick question". No dashes as sentence punctuation.

Return ONLY valid JSON, no markdown fences:
{"messages":[{"step":3,"day":"Day 23","channel":"Direct message","goal":"<what this message is for>","body":"<the message>"}]}`;

// figure nobody supplied, and "quick question", which the prompt bans outright.
// A rep pastes this to a stranger, so the claims a model invents are the whole
// risk of the feature. Tightening the wording reduced both, and did not remove
// the appeal to unnamed customers ("how other water companies have..."), so it
// is caught here instead. Flagged, never silently rewritten: the rep has to
// know which sentence to check.
const CLAIM_CHECKS = [
  [/\b\d+(\.\d+)?\s?%/, 'a percentage'],
  [/\b\d+(\.\d+)?x\b/i, 'a multiple'],
  [/\bby (a )?(half|third|quarter)\b/i, 'a proportional saving'],
  // Counts are always a claim: "several", "dozens of", "40 councils" assert a
  // book of business nobody supplied. "Similar councils" and "other councils"
  // are NOT in this list, because naming the pattern across a sector is the
  // whole job of the fourth message, and the sector and industry pain tiers are
  // exactly that pattern. Those are policed by needsPattern below instead, so a
  // pattern we hold is allowed and an invented one is not.
  [/\b(several|many|dozens of|hundreds of|a number of|\d+)\s+(\w+\s+){0,2}(companies|operators|customers|clients|firms|teams|organisations|organizations|utilities|providers|banks|trusts|councils|insurers)\b/i,
    'a count of customers that were not supplied'],
  [/\b(companies|clients|customers) like (yours|you)\b/i, 'an appeal to unnamed similar customers'],
  // "We work with UK public bodies" is positioning, and true if the seller
  // context says so. "We work with Anglian Water" and "we work with 40 councils"
  // are claims about specific customers nobody supplied. Only the second kind is
  // a problem, and flagging both taught the rep to ignore the flag.
  // Note the explicit [Ww] rather than the /i flag: the capital letter after
  // "with" is the signal that a specific company is being named, so the pattern
  // has to stay case sensitive on that half while still matching "We" at the
  // start of a sentence.
  [/\b[Ww]e (work|have worked|partner) with\s+(\d|several|many|dozens|hundreds|[A-Z][a-z]+)/,
    'a claim about specific customers'],
  [/\bcase stud(y|ies)\b/i, 'a case study reference'],
];

const BANNED_PHRASES = [
  'quick question', 'hope this finds you well', 'just following up', 'circling back',
  'bumping this', 'reaching out', 'touch base', 'picking your brain',
  'no obligation', "if it's useful", 'if it is useful',
];

// Seller-side phrasing. Every one of these turns the message around to face the
// writer, and they leaked into the middle two messages of all three sample
// sequences, which is the signature of something a prompt rule will not hold.
//
// "I'd like to show you" also quietly competes with the ask: the only thing
// these messages want is a booked call, and offering a demonstration instead
// gives the reader a second, easier thing to say yes to and then not do.
const SELLER_SIDE = [
  [/\b(I would|I'd) (like to|love to) (show|walk|share|demonstrate|take you)/i, 'offers a demo instead of asking for the call'],
  [/\blet me (show|walk|take) you/i, 'offers a demo instead of asking for the call'],
  [/\bI can (show|walk|take) you (through|round)/i, 'offers a demo instead of asking for the call'],
  [/^(Hi \{First Name\},\s*)?(I|We) (lead|work with|help|specialise|specialize|partner)/i, 'opens on the seller rather than on them'],
  [/^(Hi \{First Name\},\s*)?(At|Here at) [A-Z]/, 'opens on the seller rather than on them'],
];

/**
 * Style faults: badly written, not dishonest. They are repaired and, failing
 * that, flagged. They never withhold a message, because a clumsy sentence is
 * something a rep fixes in seconds and a missing touch in the sequence is not.
 */
function auditStyle(body, step) {
  const found = [];
  const text = String(body || '');
  const lower = text.toLowerCase();
  for (const p of BANNED_PHRASES) {
    if (lower.includes(p)) found.push(`Step ${step} uses the banned phrase "${p}".`);
  }
  for (const [re, why] of SELLER_SIDE) {
    const m = text.match(re);
    if (m) found.push(`Step ${step} ${why} ("${m[0].replace(/^Hi \{First Name\},\s*/, '').slice(0, 40)}").`);
  }
  return found;
}

/**
 * One sequence, one way of saying it. The writer alternates between "20 to 30
 * minutes" and "20-30 minutes" within a single sequence, which reads careless
 * when a prospect gets all four. Normalised rather than regenerated: it is
 * punctuation, not meaning.
 */
function normaliseDurations(text) {
  return String(text || '')
    .replace(/\b(\d{1,3})\s*-\s*(\d{1,3})\s*(minute|minutes|min|mins)\b/gi, '$1 to $2 minutes')
    .replace(/\b(\d{1,3})\s*to\s*(\d{1,3})\s*(minute|min|mins)\b/gi, '$1 to $2 minutes')
    // Matches "30 minute call" and "30-minute call" alike. The hyphenated form
    // is correct English but reads inconsistent next to "20 to 30 minute" in
    // the same sequence, and a prospect gets all four.
    .replace(/\b(\d{1,3})\s*[- ]\s*(minute|min)\s+(call|conversation|chat|meeting)\b/gi, '$1 minute $3')
    // "a 20 to 30 minutes call" is what the rule above leaves behind when the
    // duration is used as an adjective. English wants the singular there.
    .replace(/\bminutes\s+(call|conversation|chat|meeting)\b/gi, 'minute $1');
}

// The only call to action on LinkedIn is booking a call. A message can read
// perfectly and still fail by ending on "what works for you?", which asks the
// reader to do the arranging and converts far worse than naming a time. The
// first live run produced exactly that on step 3, so it is checked rather than
// merely requested.
const CALL_WORDS = /\b(call|conversation|chat|speak|talk|meet|meeting|minutes)\b/i;
// Every one of these was produced by a live run and reads fine until you notice
// the reader has been handed the job of finding a time. Naming a slot converts;
// asking them to propose one does not.
const WEAK_CLOSERS = [
  /what works (better )?for you\b[^?]*\?$/i,
  /what time (suits|works)\b[^?]*\?$/i,
  /what('s| is) your preference\b[^?]*\?$/i,
  /which (would|do you)\b[^?]*\?$/i,
  /when (suits|works) (you|best)\b[^?]*\?$/i,
  /let me know (your availability|what suits|if)\b[^?]*[?.]$/i,
  /(is|are) there a (good )?time\b[^?]*\?$/i,
  /do you have (any )?(time|availability)\b[^?]*\?$/i,
  /are you free\?$/i,
  /(thoughts|interested)\?$/i,
  /does (that|this) (sound|work)\?$/i,
];

// A close that names a slot is still pressing, whatever its sentences claim.
const PROPOSES_A_TIME = /\b(\d{1,2}\s?(a\.?m\.?|p\.?m\.?)|\d{2}\s?(?:to|-)\s?\d{2}\s?min|\d{2}\s?minutes|monday|tuesday|wednesday|thursday|friday|next week|this week)\b/i;

function auditCallToAction(body, step) {
  const found = [];
  const text = String(body || '').trim();
  if (!text) return found;

  // THE CLOSE IS EXEMPT, AND IS CHECKED THE OTHER WAY ROUND.
  //
  // It lands after silence, beside the last email, and its whole job is to stop
  // asking. Running the ask rules over it would flag every correct close and
  // send the repair pass off to put the pressure back in.
  if (step === CLOSER_STEP) {
    if (PROPOSES_A_TIME.test(text)) {
      found.push(`Step ${step} is the close and proposes a time anyway. It should say you will stop, give an easy out, and leave it there.`);
    }
    return found;
  }

  if (!CALL_WORDS.test(text)) {
    found.push(`Step ${step} never actually asks for a call. The only call to action on LinkedIn is booking time, so say it in plain words.`);
  }
  // The ask must be the last thing. Not necessarily the last CHARACTER though:
  // "Worth 20 minutes to discuss? I'm free Thursday morning or Friday
  // afternoon." closes perfectly well, and demanding a trailing question mark
  // flagged it. What matters is that the closing sentences are the ask, so the
  // tail must carry either the question or a proposed time, and nothing after.
  const tail = text.slice(-170);
  const endsOnAsk = /\?\s*$/.test(text)
    || /\b(monday|tuesday|wednesday|thursday|friday|morning|afternoon|tomorrow|next week|this week|\d{1,2}\s?(am|pm))\b[^?]*\.?\s*$/i.test(tail);
  if (!endsOnAsk) {
    found.push(`Step ${step} does not end on the ask. The request for a call should be the last thing in the message.`);
  }
  for (const re of WEAK_CLOSERS) {
    if (re.test(tail)) {
      found.push(`Step ${step} closes by asking the reader to do the arranging. Name a length and propose specific times instead.`);
      break;
    }
  }
  return found;
}

// Naming a pattern across a sector is allowed, but only when we hold one. The
// sector and industry pain tiers ARE that pattern, so a message may say "the
// pattern across housing associations is X" when X came from those tiers, and
// may not when nothing was supplied. This is the line between the close Steve
// asked for and the invented social proof the auditor exists to stop.
const PATTERN_LANGUAGE = /\b(other|similar|most|many of the|across the|the pattern|we keep seeing|we see|the industry|sector[- ]wide|organisations like|companies like|teams like|businesses like)\b/i;

function hasPatternEvidence(tiers) {
  const t = tiers || {};
  return ((t.subindustry || []).length + (t.industry || []).length) > 0;
}

// The line inside pattern language, and it is a fine one.
//
// "The pattern across councils is that statutory returns eat officer time" is a
// shared PROBLEM, which is what the sector and industry tiers describe, so we
// can say it. "Other councils have automated these cycles" is a shared RESULT,
// which is a claim about our own customers and their outcomes, and nobody gave
// us one. A live run produced exactly that sentence once the pattern close was
// allowed, so the verb is what gets checked.
// Two ways in, because enumerating verbs kept losing. The named list caught
// "have automated" and missed "have shortened"; the next miss would have been
// "have streamlined". The second pattern catches the GRAMMAR instead: a
// perfect-tense verb after "other X" is describing something those others did,
// which is a customer outcome whatever the verb happens to be.
const ACHIEVEMENT_VERB = /\b(automated|automate|cut|reduced|reduce|shortened|shorten|streamlined|streamline|eliminated|eliminate|accelerated|consolidated|consolidate|standardised|standardized|digitised|digitized|saved|halved|improved|solved|fixed|switched|adopted|implemented|rolled out|moved to|migrated|replaced|achieved|freed up|seen (results|gains|savings))\b/i;
const OTHERS_DID_IT = /\b(have|has|had|already)\s+(\w+ed|\w+n|done|built|begun|gone|seen|made|put|got)\b/i;
// Present continuous, the same claim in a tense neither rule above covers. A
// live run shipped "how other regulated organisations are cutting that
// reporting cycle down": still an outcome attributed to our customers, still
// one nobody gave us. Deliberately narrow. It fires only on a progressive
// verb, so "other insurers are under pressure" stays legal, because that is a
// shared problem and shared problems are what the pain tiers licence.
const OTHERS_ARE_DOING_IT = /\b(are|is|have been|has been|keep|keeps)\s+(\w+ing)\b/i;
const ORG_NOUNS = 'companies|councils|authorities|operators|customers|clients|firms|teams|organisations|organizations|utilities|providers|banks|trusts|insurers|businesses|associations|societies|practices|schools|colleges|universities|hospitals|agencies|departments|suppliers|manufacturers|retailers|bodies|employers|brands|groups';
// "others" and "peers" carry no organisation noun for the rule above to latch
// onto, and a live run used both to say the same thing: "how others streamline
// this", "how others are managing it". Unattributed and unattributable, which
// is worse than naming the sector, not better.
const PATTERN_SUBJECT = new RegExp(`\\b((other|similar|several|many|most|a number of)\\s+(\\w+\\s+){0,2}(${ORG_NOUNS})|others|peers)\\b`, 'i');

function claimsOthersAchieved(text) {
  // EVERY occurrence, not the first. A live message read "doing what most
  // councils do: ... how other councils have automated that rekeying work".
  // Checking only the first subject examined "most councils do", found no
  // achievement verb, and let the real claim through untouched.
  const all = new RegExp(PATTERN_SUBJECT.source, 'gi');
  const s = String(text);
  for (const subject of s.matchAll(all)) {
    const from = subject.index + subject[0].length;
    // Look only at what follows this subject, so an achievement verb in an
    // unrelated earlier clause does not implicate it.
    const after = s.slice(from, from + 120);
    if (ACHIEVEMENT_VERB.test(after) || OTHERS_DID_IT.test(after) || OTHERS_ARE_DOING_IT.test(after)) {
      return `${subject[0]}${after.split(/[.!?]/)[0]}`;
    }
  }
  return null;
}

/**
 * Claims only: things said that the research does not stand behind.
 *
 * Kept separate from the call-to-action check on purpose. The sentence stripper
 * runs this over ONE sentence at a time, and every sentence except the last
 * legitimately fails the call-to-action test, so running the full audit there
 * deleted the good sentences and left the ask on its own.
 */
function auditClaims(body, step, supplied, tiers) {
  const found = [];
  const text = String(body || '');
  for (const [re, what] of CLAIM_CHECKS) {
    const m = text.match(re);
    if (!m) continue;
    // A figure that was genuinely supplied is allowed through.
    if (supplied.includes(m[0].toLowerCase())) continue;
    found.push(`Step ${step} contains ${what} ("${m[0]}") that was not in the research. Verify it or cut it before sending.`);
  }
  // Pattern language with no pattern behind it. Allowed when the sector or
  // industry tier supplied one, refused when it did not, because "we keep
  // seeing this across your sector" with nothing behind it is invented social
  // proof wearing the clothes of a real observation.
  if (PATTERN_LANGUAGE.test(text) && !hasPatternEvidence(tiers)) {
    const m = text.match(PATTERN_LANGUAGE);
    found.push(`Step ${step} claims a pattern ("${m[0]}") but no sector or industry pain was returned for this account, so there is nothing behind it.`);
  }
  // A shared problem is ours to name. A shared result is not.
  const achieved = claimsOthersAchieved(text);
  if (achieved) {
    found.push(`Step ${step} says what other organisations achieved ("${achieved.trim().slice(0, 70)}"), which is a claim about our customers that the research does not contain. Name the shared problem, not a shared result.`);
  }
  return found;
}

// A pain tier is an inference about the prospect, never an observation of
// them, so a message that states one flat is asserting something nobody
// established. The prompt says this and the prompt is not enough: a live run
// produced "GOSH wrestles with returns spanning separate systems" as a
// connection note, because 200 characters is where the hedge gets squeezed out
// first. It is squeezed out precisely when it matters most, since the
// connection note is the only message everyone reads.
//
// Two ways to be honest about it, and a message needs one of them.
// Conditional framing keeps it a hypothesis about THEM ("if your analysts are
// still pulling this by hand"). Pattern framing moves the assertion off them
// and onto the sector, where the subindustry and industry tiers do stand
// behind it ("the pattern across water companies is ..."). Anything with
// neither is stating an unverified fact about a named organisation.
//
// Calibrated against a twelve message run across three accounts: eleven carry
// one marker or the other naturally, and the one that did not is the one that
// should never have gone out.
//
// Judged on the WHOLE message, never on one sentence, and so deliberately not
// part of auditClaims. The sentence stripper runs auditClaims over sentences
// one at a time, and a supporting fragment like "Obligations grew, headcount
// did not" carries no hedge of its own and needs none, because the sentence
// before it established the framing. Putting this rule in there would delete
// exactly the sentences that make a hedged message read like English.
const HEDGED = /\b(if|where|when|unless|whether|assuming|suppose)\b/i;
const QUALIFIED = /\b(usually|often|typically|tend to|tends to|commonly|generally|most|many|can be|could be|may be|might|likely|probably|in our experience|we keep seeing|we see|the pattern|patterns?\s+across|sector[- ]wide|across the (sector|industry))\b/i;

/**
 * Cut one message down to its limit, in place. Returns true if it now fits.
 *
 * Two attempts, not one. The single attempt shipped a 212 character
 * connection request against a 200 character limit, which LinkedIn simply
 * will not send, and the second attempt costs a fraction of a penny against a
 * touch the rep loses entirely. The second is told by how much it missed,
 * because "shorter" is vaguer than "eighteen characters shorter".
 *
 * The result is kept only if it fits AND still asks for a call, so a model
 * that hits the limit by deleting the ask changes nothing.
 */
async function shortenToFit(m, callLLM) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const miss = m.chars - m.limit;
      // Aim UNDER the limit, not at it. A model told "under 200" writes 204:
      // it is counting tokens, not characters, and it always lands slightly
      // over. Asking for headroom is what makes the first attempt succeed.
      const target = Math.max(80, m.limit - 20);
      const tighter = await callLLM(
        `You shorten a LinkedIn message to fit a hard character limit. Return ONLY {"body": "<the shortened message>"}.
Keep: the greeting "Hi {First Name},", the hedge that frames the pain as a hypothesis ("if", "where", "the pattern across"), the concrete detail about their organisation, and the ask for a call with a named length and proposed times.
Cut: adjectives, restatement, your own positioning, any clause that is about you rather than them.
Never cut the hedge to save characters. A message that asserts something about them as fact is worse than a long one.
Never use an em dash or an en dash. Aim for ${target} characters including spaces, and it must never exceed ${m.limit}.${attempt ? ` Your last attempt was ${miss} characters too long. Cut a whole clause this time, not words.` : ''}`,
        JSON.stringify({ aim_for: target, hard_limit: m.limit, current_length: m.chars, over_by: miss, message: m.body }),
        { maxTokens: 500, temperature: 0.3, retries: 0 });
      const body = scrub(String(tighter?.body || '')).trim();
      // ONE JUDGEMENT OF A GOOD ASK, NOT TWO.
      //
      // This demanded a question mark, and auditCallToAction had already been
      // changed to stop doing that: naming a time closes better than asking a
      // question, so "I'm free Thursday morning or Friday afternoon." is a
      // correct ending. Demanding "?" here threw those away and kept the
      // over-length original, which is why a rep was handed a message with a
      // note telling them to shorten it by hand.
      if (body && !auditCallToAction(body, m.step).length) {
        // Keep a shorter near miss even if it still does not fit: it gives the
        // second attempt less to cut, and the rep less to edit if both fail.
        if (body.length < m.chars) {
          m.body = body;
          m.chars = body.length;
          m.shortened = true;
        }
        if (body.length <= m.limit) {
          m.over_limit = false;
          return true;
        }
      }
    } catch { /* try once more, then keep the long one and let the warning stand */ }
  }
  return !m.over_limit;
}

/**
 * Words that belong to the HYPOTHESIS, and not to anything we actually know.
 *
 * Same technique as sellerVocabulary, for the same reason: what counts as a
 * guess is different for every account, so it cannot be listed in advance.
 *
 * @param pain  what is BELIEVED to hurt. Inferred, never observed.
 * @param facts what is established: their own published statements, the dated
 *              signals, their profile. Quoting any of this needs no hedge.
 */
function hypothesisVocabulary(pain, facts) {
  const known = new Set(words(facts).filter(w => !VOCAB_STOP.has(w)));
  const guessed = new Set();
  for (const w of words(pain)) {
    if (VOCAB_STOP.has(w) || known.has(w)) continue;
    guessed.add(w);
  }
  return guessed;
}

/**
 * The hedge, demanded only where something is actually being guessed.
 *
 * THIS USED TO DEMAND A HEDGE IN EVERY MESSAGE, and that was right when the
 * only material was inferred pain. It is wrong now. The messages lead on what
 * the company has SAID and on dated signals, and "you told investors you plan
 * to double the branch footprint by 2027" is a fact they published. Hedging it
 * would be strange to read, and demanding one withheld the message outright,
 * so the better the research got the more messages disappeared.
 *
 * @param guessed hypothesis vocabulary. Omitted means the old behaviour, a
 *                hedge in every message, which is the safe default for callers
 *                that hold no fact corpus.
 */
function auditHedging(body, step, guessed = null) {
  const text = String(body || '');
  if (!text.trim()) return [];
  if (HEDGED.test(text) || QUALIFIED.test(text)) return [];
  // Nothing from the guess is in this message, so there is nothing to hedge.
  if (guessed && !words(text).some(w => guessed.has(w))) return [];
  return [`Step ${step} states the pain as established fact about this organisation, and nothing in the research establishes it. Frame it as a hypothesis ("if your team is still ...") or as a sector pattern ("the pattern across ..."). If that will not fit the limit, cut something else to make room.`];
}

/** Everything a message must satisfy: the claims it may make AND the ask. */
// ─── THE PITCH CHECK ─────────────────────────────────────────────────────────
//
// These four messages exist to be relevant to something happening at the
// company. The moment one of them explains what the seller does, it stops
// being outreach and becomes an advert, and the whole sequence reads as one.
//
// The prompt forbids it at length. This is the part that notices when it
// happened anyway, and it is needed precisely because the model has the
// seller's positioning in front of it and reaching for it is the path of least
// resistance whenever the research came back thin.
//
// ─── WHY THIS IS NOT A LIST OF BANNED PHRASES ────────────────────────────────
//
// The first version of this check WAS a list, written against generic software
// phrasing: "we help", "our platform", "walk you through". Run against real
// output for a security vendor it caught nothing at all. Seven live-looking
// lines, seven misses, including "Arctic Wolf works with banks your size",
// "managed detection and response is where most banks land" and "a concierge
// security team would take that off your plate". Every one of those is a pitch
// and none of them uses a single phrase a generic list would hold.
//
// The list can never win. Every vendor pitches in its own vocabulary, and the
// vocabulary is exactly the part that changes per customer of this product.
//
// So the check is built from what the seller actually sells, which we are
// holding anyway.
//
// THE RULE: a word that appears in the SELLER's own material, and nowhere in
// the PROSPECT's, is the seller's vocabulary. A message reaching for it is
// talking about us. The same word is fine when the prospect used it first,
// because then we are quoting them, which is the entire point of the sequence.

// Words too common to mean anything, plus the business filler every company
// uses about itself. Keeping these out stops "bank" or "risk" being treated as
// a seller term just because the seller's blurb happens to say it.
const VOCAB_STOP = new Set(`a an and are as at be been but by can could for from had has have he her his how i if in into is it its me my no not of on or our ours out over own she so than that the their them then there these they this those to too us was we were what when where which who why will with would you your yours
company companies business businesses customer customers client clients team teams people work working world market markets industry industries service services solution solutions product products platform organisation organization organisations organizations leader leading trusted global national more most best new first help helps helping make makes making need needs get gets give gives take takes keep keeps use uses using time year years day days today`.split(/\s+/));

function words(text) {
  return String(text || '').toLowerCase().match(/[a-z][a-z0-9'-]{2,}/g) || [];
}

/**
 * The seller's own vocabulary, minus anything the prospect also says.
 *
 * @param seller   what we sell: the summary, the name, the proof points.
 * @param prospect everything that came from THEM: profile, signals, filings,
 *                 pain. A term in here is theirs and may be used freely.
 * @returns {Set<string>} terms that would only appear because we put them there.
 */
function sellerVocabulary(seller, prospect) {
  const theirs = new Set(words(prospect).filter(w => !VOCAB_STOP.has(w)));
  const mine = new Set();
  for (const w of words(seller)) {
    if (VOCAB_STOP.has(w)) continue;
    if (theirs.has(w)) continue;
    mine.add(w);
  }
  return mine;
}

// Offering, in any words. The tell is not the verb, it is that the subject is
// us and the object is something we would do FOR them. Kept because it catches
// "we could give your team round the clock coverage", which uses no seller
// vocabulary at all and is still unmistakably a pitch.
const FIRST_PERSON_OFFER = /\b(we|our|i)\s+(?:\w+\s+){0,2}(help|helps|provide|provides|offer|offers|deliver|delivers|give|gives|cover|covers|monitor|monitors|manage|manages|handle|handles|run|runs|take|takes|support|supports|watch|watches|protect|protects|detect|detects|respond|responds|work with|works with|specialise|specialize|sell|sells|built|build|builds)\b/i;
// The same offer in the conditional, which is how it usually arrives: "we could
// take that off your plate", "I'd be able to cover that".
const CONDITIONAL_OFFER = /\b(we|i)\s?(?:'d|'ll| would| could| can| will)\b/i;
// Possessive about us. "our security operations service", "our clients".
const OUR_ANYTHING = /\bour\s+[a-z]/i;
// The demo reflex, in all its forms.
const SHOW_AND_TELL = /\b(demo|demonstration|walk you through|show you (?:what|how|a)|give you a look|share (?:a|our) deck|case study)\b/i;
// Us as the observer. "We keep seeing", "in our experience", "the teams we look
// at". It reads as modest and it is still a sentence whose subject is us, in a
// message where every sentence is supposed to be about them. The same pattern
// states perfectly well without us in it: "the pattern across banks this size
// is" says the identical thing and keeps the message on their side.
const FIRST_PERSON_OBSERVATION = /\b(we|i)\s+(keep\s+seeing|see|are seeing|find|notice|hear|look at|work across)\b|\bin our experience\b|\bwe\s+look\s+at\b/i;

/**
 * Is this message about them, or about us?
 *
 * @param vocab the seller's vocabulary from sellerVocabulary(). Optional: the
 *              grammar checks still run without it, they just catch less.
 */
function auditPitch(body, step, vocab = null) {
  const found = [];
  const text = String(body || '').trim();
  if (!text) return found;

  if (vocab && vocab.size) {
    // Every hit, not the first, so the rewrite is told the whole problem.
    const hits = [...new Set(words(text).filter(w => vocab.has(w)))].slice(0, 6);
    if (hits.length) {
      found.push(`Step ${step} uses the seller's own vocabulary (${hits.map(h => `"${h}"`).join(', ')}), which is language only we would reach for. Write about what is happening at the company instead.`);
    }
  }

  const offer = text.match(FIRST_PERSON_OFFER) || text.match(CONDITIONAL_OFFER);
  if (offer) {
    found.push(`Step ${step} offers to do something for them ("${offer[0].trim()}"). These messages are about their situation, never about what we would do about it.`);
  }
  const ours = text.match(OUR_ANYTHING);
  if (ours) {
    found.push(`Step ${step} talks about us ("${ours[0].trim()}"). Nothing in these four messages describes the seller.`);
  }
  const show = text.match(SHOW_AND_TELL);
  if (show) {
    found.push(`Step ${step} offers to show them something ("${show[0]}"). The ask is a conversation about their situation, not a demonstration of ours.`);
  }
  const observer = text.match(FIRST_PERSON_OBSERVATION);
  if (observer) {
    found.push(`Step ${step} puts us in the sentence ("${observer[0].trim()}"). State the pattern as a fact about their sector: "the pattern across banks this size is" says the same thing without us in it.`);
  }
  return found;
}

function auditMessage(body, step, supplied, tiers, vocab = null) {
  return auditClaims(body, step, supplied, tiers)
    .concat(auditCallToAction(body, step))
    .concat(auditPitch(body, step, vocab));
}

/**
 * Run the drip past the card's own fact checker, with the card's own ground
 * truth. Deliberately NOT a second verifier: two verifiers drift, and the one
 * in cardqc already knows the rule that matters most here, that a sector
 * pattern supports a claim only when it is framed as a pattern and never when
 * it is asserted as something we observed about this prospect.
 *
 * The card is passed as a thin shell because the checker reads the SEQUENCE
 * too, and the sequence is what we are actually checking.
 */
async function verifyGrounding(messages, claimsMade, groundTruth, callLLM) {
  const cardqc = require('@drix/support/src/cardqc');
  const verdict = await cardqc.runCardQualityChecks(
    { why_now: null, opener: null, voicemail: null, objections: [], claims_made: claimsMade || [] },
    { ...groundTruth, linkedin: messages.map(m => ({ step: m.step, body: m.body })), drip: [], call_beats: [] },
    callLLM);
  const issues = [];
  for (const check of (verdict && verdict.checks) || []) {
    if (check.pass) continue;
    for (const i of check.issues || []) issues.push(i);
  }
  return issues;
}

/**
 * Work out which message an issue belongs to. The checker reports the offending
 * text rather than a step number for LinkedIn, so match on the text and fall
 * back to the step field when it set one.
 */
function attributeIssue(issue, messages) {
  const found = String(issue.found || '').trim();
  if (found.length > 12) {
    const needle = found.slice(0, 40).toLowerCase();
    const hit = messages.find(m => String(m.body).toLowerCase().includes(needle));
    if (hit) return hit;
  }
  const step = Number(issue.email_step || issue.step || 0);
  return step ? messages.find(m => m.step === step) || null : null;
}

/** Pull usable pain lines out of whatever the caller has to hand. */
function painLines(input = {}) {
  const out = [];
  const push = (v) => {
    if (!v) return;
    const s = String(v).trim();
    if (s && s.length > 8 && !out.includes(s)) out.push(s);
  };
  for (const p of input.painPoints || []) {
    if (typeof p === 'string') push(p);
    else if (p && typeof p === 'object') { push(p.pain || p.title || p.what); push(p.evidence); }
  }
  push(input.whyNow);
  return out.slice(0, 8);
}

/**
 * buildLinkedInDrip({ companyName, painPoints, role, sector, sellerContext,
 *                     whyNow, bookingNote }, callLLM)
 *
 * Returns { messages, warnings, inputs_used }. Never throws on a long message:
 * an over-length body comes back flagged, because trimming it would cut the ask.
 */
async function buildLinkedInDrip(input = {}, callLLM) {
  if (typeof callLLM !== 'function') throw new Error('linkedin: callLLM must be injected');
  const companyName = String(input.companyName || '').trim();
  if (!companyName) throw new Error('linkedin: companyName is required');

  const pains = painLines(input);
  const warnings = [];
  if (!pains.length) {
    warnings.push('No pain points were supplied, so the messages can only be as specific as the company name allows. Build the lead first for a sharper drip.');
  }

  // The tiers go in under the names the prompt asks for. They were missing at
  // first, so step 4 was told to close on "the sector_pattern supplied to you"
  // and supplied nothing, and quietly wrote a company-specific message instead.
  // A prompt that references a field the payload does not carry fails silently:
  // the output still reads well, it is just answering a different question.
  const t = input.painTiers || {};
  const line = (p) => [p.pain, p.evidence].filter(Boolean).join(': ');
  const payload = {
    company: companyName,
    sector: input.sector || null,
    role_being_approached: input.role || null,
    what_is_believed_to_hurt: pains,
    // Observed at this company. Safe to state as fact about them.
    company_specific: (t.company || []).map(line),
    // The pattern across their segment and their industry. This is what the
    // fourth message closes on, and the only pattern it may claim.
    sector_pattern: (t.subindustry || []).map(line),
    industry_pattern: (t.industry || []).map(line),
    // ── WHAT IS ACTUALLY HAPPENING AT THIS COMPANY ───────────────────────────
    //
    // The four messages are built on these and the messages have no other
    // reason to exist. Everything above is a hypothesis about what might hurt;
    // everything here is dated and sourced, which is the difference between a
    // message that proves we looked and a message that proves we have a
    // product.
    //
    // All three are frequently empty, and the prompt is told to say so rather
    // than fill the gap with the product.
    //
    // Dated, detected, already happened.
    what_has_happened: (input.signals || [])
      .map(s => [s.summary || s.signal, s.date || s.freshness].filter(Boolean).join(' '))
      .filter(Boolean).slice(0, 8),
    // Said by the company about itself, in its own filings and releases.
    // The quote travels with the statement on purpose. A rep is going to repeat
    // this to an executive who was in the room when it was written, so the
    // writer needs their exact words available rather than a paraphrase of a
    // paraphrase.
    what_they_say_is_coming: (input.direction?.company?.statements || [])
      .map(s => ({
        they_said: s.what || null,
        their_exact_words: s.quote || null,
        when: s.timeframe || null,
      })).filter(s => s.they_said).slice(0, 6),
    // Dated and coming for their segment, whether they have mentioned it or not.
    what_is_coming_for_their_sector: (input.direction?.industry || [])
      .map(s => [s.what, s.effective ? `(effective ${s.effective})` : null,
        s.source ? `[${s.source}]` : null].filter(Boolean).join(' '))
      .filter(Boolean).slice(0, 6),
    // Their own published description of themselves. Established fact.
    company_profile: input.profile ? {
      what_they_do: input.profile.description || input.profile.one_liner || null,
      who_they_serve: input.profile.target_customers || null,
      where: [input.profile.city, input.profile.state, input.profile.country]
        .filter(Boolean).join(', ') || null,
    } : null,
    // WHICH EMAIL EACH TOUCH SITS BESIDE.
    //
    // The three messages are not a campaign of their own: each lands a day or
    // two after a specific email. Without this the writer plans in the dark and
    // reaches for the same event the email already used, which is what the
    // reader notices first when both arrive.
    alongside_email: (input.pairedEmails || []).map(e => ({
      linkedin_step: e.step,
      follows_email: e.email_step,
      lands: e.send_day || null,
      that_email_was_about: e.facet || null,
      its_subject: e.subject || null,
      what_that_email_said: e.body || null,
      points_it_made: e.key_points || [],
    })),
    // THE THROUGHLINE. The emails all argue one chosen strategy; without naming
    // it here the writer had no reason to prefer a signal that supports that
    // argument over a louder, unrelated one (a missing security header, say,
    // when the strategy is about regulatory timing). This is the case all three
    // messages are still making, from a different angle each time.
    the_case_being_made: input.chosenStrategy ? {
      strategy: input.chosenStrategy.title || null,
      why_this_is_the_case: input.chosenStrategy.why || null,
    } : null,
    why_now: input.whyNow || null,
    // Context for the writer, NOT material for the messages. See the prompt.
    seller_context: input.sellerContext || null,
    how_to_propose_a_time: input.bookingNote || 'propose two named windows this week and next',
    // What other people at this company are already hearing from this rep, so
    // these messages reinforce it. Absent for a single-role account.
    ...(Array.isArray(input.otherRoles) && input.otherRoles.length ? { colleagues_already_hearing: input.otherRoles } : {}),
  };

  // 2000 was not enough room for the messages plus their goals. The response
  // was cut off, salvageJSON closed the braces, and a short track came back
  // looking like a complete one. Three LinkedIn messages are not long; the cap
  // is well clear of what they need rather than sitting just under it.
  const system = payload.colleagues_already_hearing ? `${SYSTEM}\n\n${require('@drix/support/src/strategy-core').ONE_STORY_RULE}` : SYSTEM;
  const raw = await callLLM(system, JSON.stringify(payload), {
    maxTokens: 5000,
    temperature: 0.5,
    retries: 1,
  });

  const written = Array.isArray(raw?.messages) ? raw.messages : [];
  if (!written.length) throw new Error('linkedin: the writer returned no messages');

  // What the writer says it asserted about this prospect. The fact checker
  // reads this alongside the messages and flags both unsupported claims and
  // claims made but not declared, so an incomplete list is itself a finding.
  const claimsMade = Array.isArray(raw?.claims_made) ? raw.claims_made.map(String) : [];

  // And if it still comes back short, write the steps that are missing rather
  // than render a three step track with two steps in it. The later steps are
  // the ones that get cut, and the close is the one that ends the sequence
  // without burning the relationship.
  const filled = await complete.topUp({
    have: written,
    want: 3,
    label: `linkedin for ${companyName}`,
    describe: m => `Step ${m.step} (${m.day || ''}): ${m.body}`,
    ask: async (missing, existing) => {
      const out = await callLLM(TOPUP, JSON.stringify({
        ...payload,
        messages_that_already_exist: existing,
        steps_still_needed: [1, 2, 3].slice(3 - missing),
      }), { maxTokens: 3000, temperature: 0.5, retries: 1 });
      return Array.isArray(out?.messages) ? out.messages : [];
    },
  });
  const list = filled.list;
  if (!filled.complete) {
    warnings.push(`Only ${list.length} of the three messages came back. The writer was cut off and the top up did not recover the rest. Regenerate before you use this.`);
  }

  const messages = scrub(list)
    .map((m, i) => {
      const step = Number(m.step) || i + 1;
      const body = normaliseDurations(String(m.body || '').trim());
      const limit = LIMITS[step] || DM_LIMIT;
      const over = body.length - limit;
      if (over > 0) {
        warnings.push(`Step ${step} is ${body.length} characters, ${over} over the ${limit} limit. Shorten it before sending; it has not been cut, because the ask lives at the end.`);
      }
      return {
        step,
        day: m.day || `Day ${[1, 3, 8, 14][i] || ''}`,
        channel: m.channel || (step === 1 ? 'Connection request' : 'Direct message'),
        goal: m.goal || '',
        body,
        chars: body.length,
        limit,
        over_limit: over > 0,
      };
    })
    .sort((a, b) => a.step - b.step);

  // Models overshoot the limits, and not only on the connection note: the
  // pattern close spends characters naming the sector before it gets to the
  // ask, so step 4 runs long too. Every over-length message gets one shortening
  // pass, kept only if it comes back inside the limit AND still asks.
  for (const m of messages.filter(x => x.over_limit)) {
    await shortenToFit(m, callLLM);
  }

  // Rebuild the warnings for length now that step 1 may have been fixed.
  for (let i = warnings.length - 1; i >= 0; i--) {
    if (/over the \d+ limit/.test(warnings[i])) warnings.splice(i, 1);
  }
  for (const m of messages) {
    if (m.over_limit) {
      warnings.push(`Step ${m.step} is ${m.chars} characters, ${m.chars - m.limit} over the ${m.limit} limit. Shorten it before sending; it has not been cut, because the ask lives at the end.`);
    }
  }

  // THE POLICY: if the research does not stand behind it, it does not go out.
  //
  // The earlier version flagged an unsupported claim and left it on screen for
  // the rep to judge. That is the wrong default. A claim with nothing behind it
  // is not a judgement call, it is something we do not say, so it is removed
  // here rather than shown with a warning next to it.
  //
  // Repair, in order: ask the writer to redo the offending messages without the
  // claim, then fall back to deleting the offending sentence outright. Deleting
  // is safe because the ask is always the last sentence and is never what
  // trips the auditor.
  // TWO FAULTS, TWO CONSEQUENCES. Conflating them binned good messages.
  //
  // A CLAIM the research does not support is dishonest, so the message does not
  // go out. A WEAK ASK ("what works for you?") is badly written, so it gets
  // rewritten. The first version withheld on either, which deleted two of four
  // messages for closing weakly and then told the rep they had been withheld
  // for making things up. Both get sent to the rewrite pass; only a surviving
  // claim withholds.
  const supplied = JSON.stringify(payload).toLowerCase();
  const tiers = input.painTiers || null;

  // The seller's vocabulary, worked out from this account rather than listed in
  // advance. Everything that came from THEM is subtracted first, so a word the
  // prospect uses about itself stays legal and only language we introduced is
  // flagged. See sellerVocabulary for why a fixed list cannot work here.
  const sellerVocab = sellerVocabulary(
    [input.sellerContext, input.solutionName, ...(input.proofPoints || [])]
      .filter(Boolean).join(' '),
    JSON.stringify({
      profile: payload.company_profile,
      happened: payload.what_has_happened,
      coming: payload.what_they_say_is_coming,
      sector: payload.what_is_coming_for_their_sector,
      pain: payload.what_is_believed_to_hurt,
      company_specific: payload.company_specific,
      sector_pattern: payload.sector_pattern,
      industry_pattern: payload.industry_pattern,
      company: payload.company,
      industry: payload.sector,
    }),
  );

  // What is genuinely being guessed, as opposed to what they published. Only
  // the guess needs hedging; a fact they stated themselves does not, and
  // demanding a hedge on one withheld the message entirely.
  const guessed = hypothesisVocabulary(
    JSON.stringify([payload.what_is_believed_to_hurt, payload.sector_pattern, payload.industry_pattern]),
    JSON.stringify([payload.what_has_happened, payload.what_they_say_is_coming,
      payload.what_is_coming_for_their_sector, payload.company_profile, payload.company_specific]),
  );
  const dirtyClaims = () => messages.filter(m => auditClaims(m.body, m.step, supplied, tiers).length);
  const unhedged = () => messages.filter(m => auditHedging(m.body, m.step, guessed).length);
  const weakAsk = () => messages.filter(m => auditCallToAction(m.body, m.step).length);
  const badStyle = () => messages.filter(m => auditStyle(m.body, m.step).length);
  // Pitching is a substance fault, not a style one, so it earns a rewrite the
  // same way a weak ask does. A message that explains the product is not what
  // was asked for whatever else is right about it.
  const pitchy = () => messages.filter(m => auditPitch(m.body, m.step, sellerVocab).length);
  const tooLong = () => messages.filter(m => m.over_limit);
  // Stating a pain as fact is an honesty fault, not a style one, so it sits
  // with the claims: repaired if it can be, withheld if it cannot.
  const dishonest = m => auditClaims(m.body, m.step, supplied, tiers).length
    || auditHedging(m.body, m.step, guessed).length;
  // Everything that gets one rewrite attempt, length included. The shortening
  // pass above runs before this one, so a message the rewrite re-lengthens
  // would otherwise ship over the limit with nothing but a warning: Hastings
  // step 1 went out at 212 against a 200 connection-note limit, which simply
  // does not send.
  const dirty = () => {
    const seen = new Set();
    return [...dirtyClaims(), ...unhedged(), ...weakAsk(), ...pitchy(), ...badStyle(), ...tooLong()]
      .filter(m => !seen.has(m.step) && seen.add(m.step));
  };

  let bad = dirty();
  if (bad.length) {
    try {
      const redo = await callLLM(
        `${SYSTEM}

REWRITE PASS. The listed messages have a problem: either they made a claim the research does not support, or they close weakly by leaving the reader to arrange the time. Rewrite ONLY the steps listed, keeping the same angle and the same length budget.
Remove an unsupported claim rather than softening it, and never replace one invented claim with another. If removing it leaves the message thin, make the case from the supplied pain instead.
Where the problem is the ask, end on a call: name the length and propose specific times, never "what works for you" or "let me know your availability".
Where the problem is seller-side phrasing, rewrite the sentence to stay on THEIR side of the table. Never offer to show, walk through or demonstrate anything: the only thing on offer is a call.
Where the problem is pain stated as fact, keep the pain and change the framing: "your analysts rekey this" becomes "if your analysts are still rekeying this". The hedge is not optional and it is not what you cut to save characters. Cut your own positioning instead.
Where the problem is length, every step has a hard limit in the problem text and the rewrite MUST come in under it. Cut adjectives, restatement and anything about us. Keep the hedge, the concrete detail and the ask.
Return ONLY {"messages":[{"step":N,"day":...,"channel":...,"goal":...,"body":...}]} containing only the rewritten steps.`,
        JSON.stringify({
          ...payload,
          rewrite: bad.map(m => ({
            step: m.step,
            body: m.body,
            hard_character_limit: m.limit,
            current_length: m.chars,
            problems: auditMessage(m.body, m.step, supplied, tiers, sellerVocab)
              .concat(auditStyle(m.body, m.step))
              .concat(auditHedging(m.body, m.step, guessed))
              .concat(m.over_limit ? [`Step ${m.step} is ${m.chars} characters against a hard limit of ${m.limit}. It will not send until it fits.`] : []),
          })),
        }),
        // Budget scales with the work. A flat cap ran out on the first
        // account that needed three messages rewritten, and the pass returned
        // nothing at all rather than fewer messages.
        { maxTokens: Math.max(1500, 900 * bad.length), temperature: 0.3, retries: 0 });

      for (const r of scrub(redo?.messages || [])) {
        const target = messages.find(m => m.step === (Number(r.step) || -1));
        const body = String(r.body || '').trim();
        if (!target || !body) continue;
        const limit = LIMITS[target.step] || DM_LIMIT;
        // Accept only a rewrite that is honest, asks properly, and fits.
        //
        // This used to also demand a trailing question mark, which quietly
        // threw away good repairs: a rewrite closing "I'm free Thursday
        // morning or Friday afternoon." was rejected and the faulty original
        // kept, which is why a demo offer and a weak ask both survived a
        // rewrite pass that had correctly fixed them. auditCallToAction now
        // owns that judgement, in one place, and knows naming a time is a
        // better close than a question.
        const clean = !auditClaims(body, target.step, supplied, tiers).length
          && !auditHedging(body, target.step, guessed).length
          && !auditCallToAction(body, target.step).length
          && !auditPitch(body, target.step, sellerVocab).length
          && body.length <= limit;
        // Style is judged as an improvement rather than a gate. Holding a
        // rewrite to zero style faults means one clumsy phrase throws away a
        // repair that fixed a dishonest claim, and we would rather ship the
        // honest message with a flag on its phrasing.
        const styleBetter = auditStyle(body, target.step).length <= auditStyle(target.body, target.step).length;
        if (clean && styleBetter) {
          target.body = body;
          target.chars = body.length;
          target.limit = limit;
          target.over_limit = false;
          target.repaired = true;
        }
      }
    } catch { /* fall through to the deterministic strip */ }
  }

  // Anything the rewrite did not fix loses the offending sentence. Claims only:
  // a weak ask is not a sentence to delete, it is a sentence to keep and flag.
  for (const m of dirtyClaims()) {
    const sentences = m.body.split(/(?<=[.!?])\s+/);
    const kept = sentences.filter((s, i) =>
      i === sentences.length - 1 || !auditClaims(s, m.step, supplied, tiers).length);
    // The greeting often shares a sentence with the offending claim, so putting
    // it back is part of removing the claim rather than a cosmetic touch: a
    // message that opens mid-thought reads as broken, not as careful.
    let rebuilt = kept.join(' ').replace(/\s{2,}/g, ' ').trim();
    if (rebuilt && !/^Hi \{First Name\},/.test(rebuilt)) {
      rebuilt = `Hi {First Name}, ${rebuilt.charAt(0).toLowerCase()}${rebuilt.slice(1)}`;
    }
    if (rebuilt && rebuilt !== m.body && !auditClaims(rebuilt, m.step, supplied, tiers).length) {
      m.body = rebuilt;
      m.chars = rebuilt.length;
      m.over_limit = rebuilt.length > (LIMITS[m.step] || DM_LIMIT);
      m.claim_removed = true;
    }
  }

  // ─── GROUNDING, THE REAL GATE ──────────────────────────────────────────────
  //
  // Everything above is a blacklist, and a blacklist only catches what someone
  // thought of. Four invented-claim shapes got past it in a single day, each
  // one novel: a percentage, an appeal to unnamed customers, "other councils
  // have automated", "other organisations have shortened". Adding a fifth
  // pattern after each escape is a losing game.
  //
  // This inverts it. Instead of listing what may not be said, every claim must
  // point at something DRiX actually detected. cardqc already does exactly this
  // for the card, against the same ground truth, and it already accepts a
  // `linkedin` field that nothing has ever populated. So the socket existed;
  // this plugs into it rather than inventing a second verifier that could drift
  // from the first.
  if (input.groundTruth && typeof callLLM === 'function') {
    try {
      const issues = await verifyGrounding(messages, claimsMade, input.groundTruth, callLLM);
      for (const issue of issues) {
        const target = attributeIssue(issue, messages);
        if (!target) {
          warnings.push(`Grounding: ${issue.problem}`);
          continue;
        }
        target.ungrounded = (target.ungrounded || []).concat(issue);
      }

      const ungrounded = messages.filter(m => (m.ungrounded || []).length);
      if (ungrounded.length) {
        // One rewrite against the verifier's own words, which are far more
        // specific than anything a regex can say.
        try {
          const redo = await callLLM(
            `${SYSTEM}

GROUNDING PASS. A fact checker compared these messages against everything DRiX actually detected about this prospect, and found claims the evidence does not support. Rewrite ONLY the listed steps so that every remaining statement is supported. Remove the unsupported claim rather than hedging it, and do not substitute a different invented one. Keep the angle, the length budget and the ask.
Return ONLY {"claims_made":[...], "messages":[{"step":N,"day":...,"channel":...,"goal":...,"body":...}]} containing only the rewritten steps.`,
            JSON.stringify({
              ...payload,
              rewrite: ungrounded.map(m => ({
                step: m.step,
                body: m.body,
                fact_checker_found: m.ungrounded.map(i => ({ found: i.found, problem: i.problem, suggestion: i.suggestion })),
              })),
            }),
            { maxTokens: Math.max(1500, 900 * ungrounded.length), temperature: 0.3, retries: 0 });

          for (const r of scrub(redo?.messages || [])) {
            const target = messages.find(m => m.step === (Number(r.step) || -1));
            const body = normaliseDurations(String(r.body || '').trim());
            if (!target || !body) continue;
            if (!auditMessage(body, target.step, supplied, tiers).length
                && !auditStyle(body, target.step).length) {
              target.body = body;
              target.chars = body.length;
              target.over_limit = body.length > (LIMITS[target.step] || DM_LIMIT);
              target.ungrounded = null;
              target.regrounded = true;
            }
          }
        } catch { /* fall through: anything still ungrounded is withheld below */ }

        // Re-verify what was rewritten. Quality matters more than the extra
        // call here: shipping a rewrite that swapped one invented claim for
        // another would be worse than not rewriting at all.
        const rewritten = messages.filter(m => m.regrounded);
        if (rewritten.length) {
          try {
            const again = await verifyGrounding(rewritten, claimsMade, input.groundTruth, callLLM);
            for (const issue of again) {
              const target = attributeIssue(issue, rewritten);
              if (target) target.ungrounded = (target.ungrounded || []).concat(issue);
            }
          } catch { /* keep the rewrite and let the withhold below decide */ }
        }
      }

      for (const m of messages.filter(x => (x.ungrounded || []).length)) {
        m.withheld = true;
        warnings.push(`Step ${m.step} was withheld: the fact checker could not tie it to anything DRiX detected. ${m.ungrounded.map(i => i.problem).join(' ')}`);
      }
    } catch (e) {
      // The verifier failing is not permission to ship unverified copy, but it
      // is also not proof the copy is wrong. Say which it was.
      warnings.push(`Grounding check could not run (${e.message}), so these messages carry only the automatic checks. Read them before sending.`);
    }
  }

  // Last chance on length, after every rewrite has had its say. A repair that
  // fixed a claim and came back eight characters long is still a message that
  // will not send, and by this point nothing else is going to touch it.
  for (const m of messages.filter(x => x.over_limit && !x.withheld)) {
    await shortenToFit(m, callLLM);
  }
  for (let i = warnings.length - 1; i >= 0; i--) {
    if (/over the \d+ limit/.test(warnings[i])) warnings.splice(i, 1);
  }
  for (const m of messages) {
    if (m.over_limit) {
      warnings.push(`Step ${m.step} is ${m.chars} characters, ${m.chars - m.limit} over the ${m.limit} limit. Shorten it before sending; it has not been cut, because the ask lives at the end.`);
    }
  }

  // Only a surviving HONESTY fault withholds a message. Three honest messages
  // beat four where one says something nobody can stand behind. A pain stated
  // as fact belongs here and not with the style flags: the rep cannot see that
  // it is unfounded just by reading it, which is exactly what makes it worse
  // than a clumsy sentence, not better.
  const stillClaiming = messages.filter(dishonest);
  for (const m of stillClaiming) m.withheld = true;
  if (stillClaiming.length) {
    warnings.push(`${stillClaiming.length} message(s) could not be written without asserting something the research does not support, so they were withheld. Build the lead for richer company detail and try again.`);
  }

  // A weak ask ships, with a note. It is a wording problem the rep can fix in
  // five seconds, and deleting the message over it would be worse than sending
  // it: they lose a touch in the sequence and are told the wrong reason.
  for (const m of weakAsk()) {
    if (m.withheld) continue;
    m.weak_ask = true;
    warnings.push(...auditCallToAction(m.body, m.step));
  }
  for (const m of badStyle()) {
    if (m.withheld) continue;
    m.style_flag = true;
    warnings.push(...auditStyle(m.body, m.step));
  }

  if (messages.length !== 3) {
    warnings.push(`Expected three messages, got ${messages.length}.`);
  }
  if (!isClean(messages)) {
    warnings.push('A dash survived the sanitizer. Check the copy before sending.');
  }

  return {
    messages: messages.filter(m => !m.withheld),
    claims_made: claimsMade,
    grounding_checked: Boolean(input.groundTruth),
    warnings,
    inputs_used: {
      company: companyName,
      role: input.role || null,
      pain_points: pains,
      pain_supplied: pains.length > 0,
    },
    built_at: new Date().toISOString(),
  };
}

// The audit functions are exported so their rules can be tested directly,
// without paying for a model call to produce a message to test them on.
module.exports = { buildLinkedInDrip, auditClaims, auditCallToAction, auditStyle, auditHedging, auditPitch, sellerVocabulary, hypothesisVocabulary, CONNECT_LIMIT, DM_LIMIT, CLOSER_LIMIT, SYSTEM };
