// landing.js: the page the prospect reads after the email.
//
// The drip argues in five short pieces spread over three weeks. This is the one
// place the whole argument stands up at once, for the prospect who followed the
// link because something in email two landed. It is written in the VENDOR's
// voice, wearing the vendor's colours, and it exists to earn one thing: a call.
//
// ─── WHY THE SECTIONS COME FROM A FIXED VOCABULARY ───────────────────────────
//
// Every section carries a `role` drawn from ROLES below, and nothing else is
// allowed. That constraint is not tidiness. It is the entire reason the
// engagement tracking is worth collecting.
//
// CSS classes are styling hooks and headings are unique per page by design, so
// neither can join Arctic Wolf's third section to the next vendor's. The role
// can. "Across every page we have shipped, buyers spend three times longer in
// `problem` than in `features`" is only a sayable sentence because the role
// vocabulary is closed. Let the generator invent `the-real-cost` for one vendor
// and that page silently drops out of every rollup it should have been in.
//
// So: the generator chooses WHICH roles to use, HOW MANY, in WHAT ORDER, and
// what goes inside them. It does not choose their names. The variety lives in
// the content, the comparability lives in the vocabulary, and the two do not
// have to be traded against each other.
//
// The vocabulary is deliberately the one already in use by the vendor sub-sites
// (`Vendor-Sub-Sites-v2/parent/sectionRoles.js`), minus `partner-role`, which is
// a reseller's own strip and has no place on an SDR page, plus `why-now`, which
// does: outbound is the one context where the timing of the approach is itself
// part of the argument.
//
// ─── WHAT THIS PAGE IS NOT ALLOWED TO SAY ────────────────────────────────────
//
// consequence.js draws the line between what a scan FOUND and what a rep SAYS,
// and holds the evidence tier back as never-spoken. That line holds here too.
// Writing it down instead of saying it out loud does not make it less of an
// audit of a stranger's department, it makes it a permanent one, on a URL they
// can forward to the person whose department it is.
//
// So the page gets the CONSEQUENCE tier and the trigger's shape, never the
// evidence. It asks, it does not tell. The proof stays back for the call, which
// is also what gives the rep something to be useful with once the call happens.

'use strict';

const sanitize = require('@drix/support/src/sanitize');

// The closed vocabulary. Order here is the natural reading order of a page that
// used all of them; the generator is free to use a subset and to reorder.
const ROLES = [
  'hero',          // the headline read: what this is about, in their terms
  'problem-strip', // one band restating the problem in a line or two
  'problem',       // the problem proper, at length
  'why-now',       // why this arrives today rather than any other day
  'how-it-works',  // the mechanism, if the mechanism is what convinces
  'features',      // what it actually is
  'outcomes',      // what changes
  'onboarding',    // what happens after they buy, if that is the real objection
  'fit',           // honest qualification, including who this is NOT for
  'close',         // the ask
];

const ROLE_SET = new Set(ROLES);

// `hero` and `close` are not optional. A page with no opening read is a wall of
// text, and a page with no ask is a brochure, and a brochure that generated no
// call is indistinguishable from a page nobody opened.
const REQUIRED_ROLES = ['hero', 'close'];

const MAX_SECTIONS = 8;

const PROMPT = `You write a single-page site that one company (the VENDOR) puts in front of one
prospect company. The prospect got a cold email, something in it landed, and they clicked. This
page is the whole argument in one place. It has one job: make a 20-minute call with the vendor's
rep feel like the obvious next step.

Return JSON only:
{
  "headline": "the one-line read at the top. About THEIR situation, not the product.",
  "subhead": "one or two sentences under it",
  "sections": [
    { "role": "<one of the allowed roles>",
      "eyebrow": "2-4 word label above the heading",
      "heading": "the section heading",
      "body": "1-3 short paragraphs, plain prose, no markdown",
      "items": [ { "label": "short", "detail": "one sentence" } ] }
  ],
  "close": { "heading": "the ask", "body": "two sentences at most" }
}

ALLOWED ROLES, and nothing else: ${ROLES.join(', ')}.
Pick the 4 to 6 that make the strongest case FOR THIS VENDOR AND THIS SOLUTION, in the order that
argues best. Different products convince differently: a platform may need "how-it-works" and no
"features"; a service may need "onboarding" because that is the real objection; a category the buyer
already knows may skip "problem" entirely and open on "why-now". Choose deliberately. Do not use a
role you have nothing real to put in. "hero" and "close" are always present and always first and
last. "items" is optional per section: use it only where a list genuinely reads better than prose.

HOW TO WRITE IT:
- The vendor is speaking. First person plural where natural. Never refer to "the vendor".
- Address the reader as a peer with a job to do, not as a lead.
- ASK, DO NOT TELL. You may name a problem that companies like theirs have. You may NOT tell them
  what is wrong at their company, name their tools, their configuration, their staff, or anything
  that reads as an audit of their department. If you find yourself writing "your", check that the
  sentence would survive being read aloud by a stranger on a first call.
- No invented numbers, customer names, logos, awards, or case studies. Nothing that is not in the
  material you were given. If you have no proof, make the argument without proof.
- No superlatives, no "leading", no "best-in-class", no "revolutionary".
- Never use em dashes or en dashes. Use commas, colons, periods or parentheses.
- Plain sentences. Short paragraphs. A reader who is skimming should still get the argument.`;

/**
 * Build the landing page content for one account.
 *
 * Everything it needs is already in hand at cadence time, which is why it is
 * generated there: one more call in a pass that is already making several,
 * rather than a call on the request path. A page read must never wait on a
 * model, and a prospect watching a spinner is a prospect who left.
 *
 * @param context  { vendor, company, industry, role, trigger, pain_points,
 *                   solution_summary, solution_atoms, drip_subjects }
 * @param callLLM  injected, same convention as the rest of cadence.js
 * @returns {Promise<null | object>} null when generation failed. The caller
 *          ships the cadence without a page rather than failing the build.
 */
async function buildLanding(context, callLLM) {
  if (typeof callLLM !== 'function') throw new Error('landing: callLLM must be injected');

  let out;
  try {
    out = await callLLM(PROMPT, JSON.stringify(context), { maxTokens: 2600, temperature: 0.4, retries: 1 });
  } catch (e) {
    console.warn(`[landing] generation failed for ${context?.company}: ${e.message}`);
    return null;
  }

  const page = normalize(out, context);
  if (!page) {
    console.warn(`[landing] unusable output for ${context?.company}`);
    return null;
  }
  return sanitize.scrub(page);
}

/**
 * Coerce the model's output into the shape the renderer needs, dropping
 * anything that would break the tracking contract.
 *
 * An unknown role is DROPPED, never remapped to a neighbour. The vendor
 * sub-sites learned this one the expensive way: a wrong role is worse than a
 * missing one, because it silently pollutes every rollup it lands in while a
 * gap is at least visible when you go looking.
 */
function normalize(out, context = {}) {
  if (!out || typeof out !== 'object') return null;

  const headline = str(out.headline);
  if (!headline) return null;

  const seen = new Set();
  const sections = [];

  for (const raw of Array.isArray(out.sections) ? out.sections : []) {
    const role = str(raw?.role).toLowerCase().trim();
    if (!ROLE_SET.has(role)) {
      if (role) console.warn(`[landing] dropped section with unknown role "${role}"`);
      continue;
    }
    // One section per role, or dwell for that role is the sum of two different
    // things and no longer means what the rollup says it means.
    if (seen.has(role)) continue;

    const body = str(raw?.body);
    const items = (Array.isArray(raw?.items) ? raw.items : [])
      .map(i => ({ label: str(i?.label), detail: str(i?.detail) }))
      .filter(i => i.label || i.detail)
      .slice(0, 8);
    if (!body && !items.length) continue;

    seen.add(role);
    sections.push({ role, eyebrow: str(raw?.eyebrow), heading: str(raw?.heading), body, items });
  }

  const close = {
    heading: str(out.close?.heading) || 'Worth a conversation?',
    body: str(out.close?.body),
  };

  // The hero is the headline block, which the renderer draws from the top-level
  // fields rather than from a section, so the model does not have to duplicate
  // it. Anything it returned under the `hero` role is redundant with that.
  const ordered = sections.filter(s => s.role !== 'hero' && s.role !== 'close');
  if (!ordered.length) return null;
  if (ordered.length > MAX_SECTIONS) ordered.length = MAX_SECTIONS;

  return {
    vendor: context.vendor || null,
    company: context.company || null,
    headline,
    subhead: str(out.subhead),
    sections: ordered,
    close,
    roles_used: ['hero', ...ordered.map(s => s.role), 'close'],
    generated_at: new Date().toISOString(),
  };
}

function str(v) {
  return typeof v === 'string' ? v.trim() : '';
}

// ─── THE LINK IN THE EMAIL ───────────────────────────────────────────────────

const POSTSCRIPT = 'P.S. I put the whole thing on one page, no form to fill in:';

/**
 * The public URL for a slug.
 *
 * The vendor appears in the subdomain, so one deployment serves every vendor
 * and adding one is a row in sdr_territories rather than a route. Note the
 * subdomain is PRESENTATIONAL: the slug alone resolves the vendor, so any host
 * serving /sdr/<slug> would render the same page. It is in the URL so the
 * recipient can see whose page they are opening before they open it.
 *
 * A subdomain rather than a path (itsolutionsdb.com/arcticwolf/...) for a
 * concrete reason: a wildcard leaves the apex alone. Path-based would mean
 * pointing the apex at this app, which is where the solution definitions live.
 *
 * PAGE_DOMAIN is the zone those subdomains hang off. A vendor with no
 * page_host set gets no URL at all rather than a link into whatever the bare
 * domain happens to serve.
 */
function pageUrl(slug, pageHost, domain = process.env.PAGE_DOMAIN || 'itsolutionsdb.com') {
  if (!slug || !pageHost) return null;
  return `https://${pageHost}.${domain}/sdr/${slug}`;
}

/**
 * Put the link at the foot of every email in the drip.
 *
 * A postscript rather than a link in the body, because the body is an argument
 * DRiX Mail wrote to accumulate across five emails and splicing a URL into the
 * middle of it breaks the one thing that engine enforces. A P.S. sits after the
 * argument, is the most-read line in a cold email, and can be added to a
 * finished message without editing a word of it.
 *
 * Idempotent: appending on every cadence rebuild is the normal case, and five
 * stacked postscripts is not.
 */
function withPostscript(drip = [], url) {
  if (!url) return drip;
  return drip.map((e) => {
    const body = String(e.body || '');
    if (!body.trim()) return e;
    if (body.includes(url)) return e;
    // A previous URL for the same slug (the domain moved, the host was renamed)
    // is replaced rather than joined by a second P.S.
    const stripped = body.replace(/\n*P\.S\. I put the whole thing on one page[^\n]*\n?[^\n]*\n?$/i, '').trimEnd();
    return { ...e, body: `${stripped}\n\n${POSTSCRIPT}\n${url}` };
  });
}

module.exports = {
  buildLanding, normalize, pageUrl, withPostscript,
  ROLES, ROLE_SET, REQUIRED_ROLES, MAX_SECTIONS, POSTSCRIPT,
};
