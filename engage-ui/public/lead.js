// lead.js — the lead page's interactive layer.
//
// Every panel renders from the JSON island the server embedded. Nothing here
// fetches anything except the Ask agent, which is the one place a wait is
// honest — the rep asked a question and expects an answer to be composed.
//
// Same rule as everywhere else in this repo: NOTHING FROM THE SERVER IS EVER SET
// AS HTML. Card copy comes from a language model and company names from a pasted
// spreadsheet. Everything goes in through textContent.

'use strict';

const LEAD = JSON.parse(document.getElementById('lead-data').textContent);
// A shared link: read-only, signed out. Everything is shown, nothing can be run.
const SHARED = Boolean(LEAD.shared);

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
function frag(...nodes) {
  const f = document.createDocumentFragment();
  for (const n of nodes) if (n) f.append(n);
  return f;
}
// Talking points, rendered the same way everywhere they appear. A bullet that
// is really a paragraph is marked rather than hidden: the fix is to rebuild
// the card, and a rep should be able to see which lines are stale.
const POINT_MAX_WORDS = 14;
function pointList(points, extraClass) {
  const ul = el('ul', 'dx-points' + (extraClass ? ' ' + extraClass : ''));
  for (const pt of points) {
    const long = String(pt).trim().split(/\s+/).filter(Boolean).length > POINT_MAX_WORDS;
    ul.append(el('li', long ? 'prose' : '', pt));
  }
  return ul;
}

function head(eyebrow, title, lede) {
  const h = el('div', 'p-head');
  h.append(el('p', 'eyebrow', eyebrow), el('h2', '', title));
  if (lede) h.append(el('p', 'lede', lede));
  return h;
}

// A drix-ui section heading: a rule, a label, and an optional count.
function section(label, count) {
  const d = el('div', 'dx-section', label);
  if (count) d.append(el('span', 'dx-section-count', count));
  return d;
}

// ─── REPLY ───────────────────────────────────────────────────────────────────
// What the Reply panel remembers while the rep looks at another panel, so
// leaving and coming back loses nothing they typed or were given.
const REPLY = { title: '', stage: '', sit: '', cta: '', thread: '', read: '', points: null, draft: null };
const REPLY_STAGES = ['Prospecting', 'Meeting set', 'Discovery done', 'Demo or evaluation', 'Proposal', 'Negotiation'];
const REPLY_CTAS = ['Book a meeting', 'Get a reply', 'Get an introduction', 'Get a document or data', 'Agree the next step'];
const REPLY_KIND = { say: 'Say', ask: 'Ask', avoid: 'Avoid' };
const REPLY_BASIS = { fact: 'Backed by research', rep: 'From what you told us', thread: 'From their email', judgment: 'Sales judgment' };

// ─── LINKEDIN DRIP ───────────────────────────────────────────────────────────
//
// Four messages, written from the company and the pain already on this account.
// The role box is optional: with it the angle is aimed at what that person is
// measured on, without it the drip is written to a senior decision maker.
//
// A message over LinkedIn's limit is shown with its count and flagged, never
// trimmed, because the ask lives at the end and trimming would remove it.

async function runLinkedIn(btn, panel, status) {
  btn.disabled = true;
  status.textContent = 'Writing four messages for this company...';
  try {
    const r = await fetch('/api/sdr/linkedin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account_id: LEAD.account_id }),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || `Server returned ${r.status}`);
    status.textContent = '';
    LEAD.linkedin_drip = data;
    renderLinkedIn(panel, data);
  } catch (e) {
    status.textContent = 'Could not write the messages: ' + e.message;
  } finally {
    btn.disabled = false;
  }
}

function renderLinkedIn(panel, data) {
  for (const old of panel.querySelectorAll('.li-out')) old.remove();
  const out = el('div', 'li-out');

  for (const w of data.warnings || []) {
    out.append(el('p', 'li-warn', w));
  }

  for (const m of data.messages || []) {
    const card = el('div', 'li-msg');
    const top = el('div', 'li-msg-head');
    top.append(el('strong', '', `${m.day} · ${m.channel}`));
    const count = el('span', m.over_limit ? 'li-count li-count--over' : 'li-count',
      `${m.chars}/${m.limit}`);
    top.append(count);
    card.append(top);
    if (m.goal) card.append(el('p', 'meta', m.goal));
    const body = el('p', 'li-body', m.body);
    card.append(body);

    const copy = el('button', 'btn-quiet', 'Copy');
    copy.type = 'button';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(m.body);
        copy.textContent = 'Copied';
        setTimeout(() => { copy.textContent = 'Copy'; }, 1500);
      } catch {
        // Clipboard is blocked in some browsers without a user gesture chain.
        // Select the text instead so the rep can copy it by hand rather than
        // being told nothing happened.
        const range = document.createRange();
        range.selectNodeContents(body);
        const sel = window.getSelection();
        sel.removeAllRanges(); sel.addRange(range);
        copy.textContent = 'Selected, press Ctrl C';
        setTimeout(() => { copy.textContent = 'Copy'; }, 2500);
      }
    });
    card.append(copy);
    card.append(respondedButton({ kind: 'linkedin', step: (data.messages || []).indexOf(m) + 1, day: m.day || null, label: `LinkedIn (${m.day || ''})`, subject: '', body: m.body || '' }));
    out.append(card);
  }
  panel.append(out);
}

// One pain, in the shared component's markup. Everything about how this looks
// lives in drix-ui.css; this only decides what goes in it.
function painCard(p) {
  const tier = ['company', 'subindustry', 'industry'].includes(p.tier) ? p.tier : 'company';
  const card = el('div', `dx-pain dx-pain--${tier}`);
  card.append(el('p', 'dx-pain-title', p.title || ''));
  if (p.detail) card.append(el('p', 'dx-pain-desc', p.detail));
  if (p.evidence) card.append(el('p', 'dx-pain-evidence', p.evidence));

  const people = el('div', 'dx-personas');
  const persona = (label, role, why, says, chips, primary) => {
    if (!role) return null;
    const d = el('div', `dx-persona${primary ? ' dx-persona--primary' : ''}`);
    d.append(el('div', 'dx-persona-label', label));
    d.append(el('div', 'dx-persona-role', role));
    if (why) d.append(el('div', 'dx-persona-why', why));
    if (says) d.append(el('div', 'dx-persona-says', says));
    if (chips && chips.length) {
      const c = el('div', 'dx-chips');
      for (const ch of chips) if (ch) c.append(ch);
      d.append(c);
    }
    return d;
  };
  const chip = (text, cls) => (text ? el('span', `dx-chip${cls ? ' ' + cls : ''}`, text) : null);
  const primaryChips = [
    p.urgency ? chip(`urgency: ${p.urgency}`, `dx-chip--urgency-${p.urgency}`) : null,
    p.pull ? chip(`pull: ${p.pull}`) : null,
    p.inertia ? chip(`inertia: ${p.inertia}`, 'dx-chip--plain') : null,
  ];
  const first = persona('Primary owner', p.owner, p.owner_why, p.owner_says, primaryChips, true);
  if (first) people.append(first);
  if (p.also_affected?.owner) {
    const second = persona('Also affected', p.also_affected.owner,
      p.also_affected.why, p.also_affected.says, [], false);
    if (second) people.append(second);
  }
  if (people.children.length) card.append(people);
  return card;
}

// Pains of one tier, or nothing at all. Omitting the whole block is correct
// when a tier is empty: an empty heading reads as a failure.
function painGroup(label, list) {
  if (!list.length) return null;
  const wrap = frag(section(label, String(list.length)));
  const grid = el('div', 'dx-pain-grid');
  for (const p of list) grid.append(painCard(p));
  wrap.append(grid);
  return wrap;
}
function copyButton(getText) {
  const b = el('button', 'copy', 'Copy');
  b.type = 'button';
  b.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(getText());
      b.textContent = 'Copied';
      b.classList.add('done');
      setTimeout(() => { b.textContent = 'Copy'; b.classList.remove('done'); }, 1400);
    } catch { b.textContent = 'Press ⌘C'; }
  });
  return b;
}

// The anchor pill is the one place we build markup as a string, because the
// three spans must touch with no whitespace between them or the pill splits.
function escHtml(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ─── SWITCHING THE PLAY ──────────────────────────────────────────────────────
//
// The questions, the call scripts and the drip all hang off ONE strategy: they
// are that strategy argued out at length. So they cannot be written for five
// strategies up front, and they must not silently belong to a strategy nobody
// chose.
//
// DRiX rates all five and builds the dependent content for the top rated one.
// If a rep prefers another, that one gets built on demand, usually for the
// first time. It takes a minute or so, because it is real generation and not a
// filter over something already written.
async function buildStrategy(st, btn, row) {
  btn.disabled = true;
  btn.textContent = 'Starting...';
  try {
    const r = await fetch('/api/sdr/strategy/select', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account_id: LEAD.account_id, strategy_id: st.id }),
    });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
  } catch (e) {
    btn.disabled = false;
    btn.textContent = st.built ? 'Switch to this play' : 'Choose this strategy';
    row.append(el('p', 'meta warn', `Could not start it: ${e.message}`));
    return;
  }
  watchBuild(st);
}

// ─── WATCHING A STRATEGY BE WRITTEN ──────────────────────────────────────────
//
// Picking a strategy starts a real build that takes a minute or two. The left of
// the page becomes a working view (nothing else is shown there), and the nav on
// the right fills in, one box at a time, as each piece is finished.
const BUILD_QUIPS = [
  'Discombobulating the research...',
  'Recombobulating it into evidence atoms...',
  'Feeding the case through the transmogrifier. Crayon dial set to FACTS...',
  'Consulting the ouija board about the decision makers... it spelled FOLLOW THE MONEY...',
  'Asking the magic eight ball for a second opinion. It concurs...',
  'Shaking the magic eight ball... it says ASK AGAIN AFTER DISCOVERY...',
  'Cross-examining the evidence atoms one at a time...',
  'Reading between the lines, then reading the lines again for receipts...',
  'Drafting emails a human being would actually answer...',
  'Writing five strategies, deleting the two lazy ones, drafting two sharper ones...',
  'Interviewing the pricing page. It is being evasive...',
  'Counting uses of the word synergy and deducting points accordingly...',
  'Running the transmogrifier in reverse to double-check the atoms...',
  'Quick bathroom break. Do not tell the other browser tabs...',
  // Steve's waiting lines (waiting-quotes.js).
  ...(window.WAITING_QUOTES || []),
];
// The order pieces finish in, what each is called while it is being written, and
// which nav boxes it unlocks.
const BUILD_STEPS = [
  { stage: 'questions', doing: 'Writing the discovery questions', opens: ['questions'] },
  { stage: 'drip', doing: 'Writing the email campaign', opens: ['drip'] },
  { stage: 'calls', doing: 'Writing the call material', opens: ['call'] },
  { stage: 'linkedin', doing: 'Writing the LinkedIn messages', opens: ['linkedin', 'linkedin_solo'] },
];

// The pinned strip names the strategy just picked, at once, not after the reload.
function paintStrip(st) {
  const line = $('#playstrip .ps-strategy');
  if (!line || !st) return;
  const link = el('a', 'ps-value ps-link', st.title || '');
  link.href = '#strategies';
  link.addEventListener('click', (e) => { e.preventDefault(); show('strategies'); $('#panel').scrollIntoView({ block: 'start' }); });
  line.replaceChildren(el('span', 'ps-label', 'Strategy'), link);
  if (st.target_persona) line.append(el('span', 'ps-detail', `aimed at ${st.target_persona}`));
  if (st.pain_anchor) line.append(el('span', 'ps-detail', `pain: ${st.pain_anchor}`));
}

function watchBuild(st) {
  paintStrip(st);
  const panel = $('#panel');
  const t0 = Date.now();
  const view = el('div', 'building');
  view.append(el('div', 'bd-spin'), el('h2', 'bd-title', 'Writing it for your strategy'),
    el('p', 'bd-strategy', st.title || ''),
    el('p', 'bd-note', 'This takes a minute or two. The list on the right fills in as each piece is finished.'),
    el('p', 'bd-clock'));
  // The funny line sits in a box labelled with what is really being written.
  const box = el('div', 'bd-box');
  box.append(el('p', 'bd-doing', 'Starting...'), el('p', 'bd-quip'));
  view.append(box);
  panel.replaceChildren(view);
  panel.classList.remove('swap'); void panel.offsetWidth; panel.classList.add('swap');

  // Nothing below the case yet. Each box is hidden on its own, so it can appear alone.
  const BASE = new Set(['brief', 'why', 'pain', 'direction', 'strategies']);
  $$('.navbtn').forEach(b => { if (!BASE.has(b.dataset.panel)) b.hidden = true; });
  $$('.navgroup').forEach(g => { if (!$$('.navbtn', g).some(b => BASE.has(b.dataset.panel))) g.hidden = true; });
  const open = (ids) => ids.forEach((id) => {
    const b = $(`.navbtn[data-panel="${id}"]`);
    if (!b || !b.hidden) return;
    const g = b.closest('.navgroup'); if (g) g.hidden = false;
    b.hidden = false; b.classList.add('pop');
  });
  const lines = { doing: view.querySelector('.bd-doing'), clock: view.querySelector('.bd-clock'), quip: view.querySelector('.bd-quip') };
  let q = -1;
  const quip = () => { let i; do { i = Math.floor(Math.random() * BUILD_QUIPS.length); } while (i === q); q = i; lines.quip.textContent = BUILD_QUIPS[i]; };
  quip();
  const tick = setInterval(() => { lines.clock.textContent = `${Math.round((Date.now() - t0) / 1000)}s`; }, 1000);
  const quipTimer = setInterval(quip, 8000);
  const done = new Set();
  let missed = 0;
  const finish = (fn) => { clearInterval(tick); clearInterval(quipTimer); clearInterval(poll); fn(); };
  const poll = setInterval(async () => {
    let s;
    try { s = await (await fetch(`/api/sdr/strategy/status?account_id=${encodeURIComponent(LEAD.account_id)}`)).json(); }
    catch { return; }
    for (const step of BUILD_STEPS) {
      if ((s.stages || []).includes(step.stage) && !done.has(step.stage)) { done.add(step.stage); open(step.opens); }
    }
    const next = BUILD_STEPS.find(step => !done.has(step.stage));
    lines.doing.textContent = next ? `${next.doing}...` : 'Finishing up...';
    if (s.state === 'done') {
      open(['objections', 'people', 'deals', 'prep', 'vendor', 'ask', 'drip', 'call', 'questions', 'linkedin', 'linkedin_solo', 'flow']);
      const fb = $('.write-fab'); if (fb) fb.hidden = false;
      lines.doing.textContent = 'Done. Opening it...';
      // Open on the Account Overview: the rep starts from who they are, then picks a channel.
      finish(() => setTimeout(() => { history.replaceState(null, '', '#brief'); location.reload(); }, 900));
    } else if (s.state === 'failed') {
      finish(() => {
        view.replaceChildren(el('h2', 'bd-title', 'That did not finish'),
          el('p', 'meta warn', s.error || 'The build failed.'));
        const again = el('button', 'btn btn-primary', 'Back to the strategies'); again.type = 'button';
        again.addEventListener('click', () => location.reload());
        view.append(again);
      });
    } else if (s.state === 'none' && ++missed >= 4) {
      // The server forgot the job (a restart). Whatever finished is saved, so reload and see.
      finish(() => location.reload());
    }
  }, 2000);
}

// ─── SPARRING, AS A PLUG IN ──────────────────────────────────────────────────
//
// Nobody visits a practice tab. So the drill is one press away from the thing
// being practised: a question card, a strategy card, an objection. Pressing it
// opens the buyer inline, under that item, carrying that item's context.
//
// The buyer is this account's persona arguing from the pain they own, not a
// generic roleplay character, which is why the drill is worth doing at all.

// The demo has no account and no model, and "Require account_id" is not what
// you want on screen when showing the product. These are scripted, and the page
// says so rather than letting anyone think a model produced them.
const DEMO_BUYER = {
  objection: [
    "Look, we already pay an MSP for this. What exactly would you be doing that they are not?",
    "Right, but our contract runs another fourteen months. This is not a this-quarter conversation.",
  ],
  question: [
    "Honestly? Whoever is on call picks it up. It is usually Marcus, and he is not a security person.",
    "I would have to check. It is not something we measure, which I suppose is your point.",
  ],
  strategy: [
    "I hear that from everyone. What makes you different from the last three people who called?",
    "Even if that is true, I am not the one who signs for it.",
  ],
  pitch: [
    "Okay. And why is that my problem this quarter rather than next year?",
    "We have heard versions of that pitch before. Be specific.",
  ],
};

function demoBuyerLine(drill, turnCount) {
  const lines = DEMO_BUYER[drill] || DEMO_BUYER.objection;
  return lines[Math.min(turnCount, lines.length - 1)];
}

// The mechanical half of the real grader, run client side. Same two rules the
// server applies, so a demo cannot flatter an answer the product would fail.
const DEMO_JARGON = ['DMARC', 'SPF', 'DKIM', 'SIEM', 'EDR', 'XDR', 'attack surface',
  'security posture', 'threat landscape', 'best-in-class', 'synergy', 'solution provider'];

function demoGrade(answer) {
  const text = String(answer || '');
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  // Double backslash: inside a template literal a single one is a BACKSPACE
  // character, not a word boundary, and the check then silently matches
  // nothing. Four regexes in consequence.js were once broken exactly this
  // way and every one of them passed while checking nothing.
  const hits = DEMO_JARGON.filter(j => new RegExp(`\\b${j}\\b`, 'i').test(text));
  const told = /\byou (?:are|have|do not have|lack|need to)\b/i.test(text)
    || /\bI noticed\b/i.test(text);
  const criteria = [
    { id: 'jargon', kind: 'mechanical', pass: hits.length === 0,
      detail: hits.length ? `Said out loud: ${hits.join(', ')}` : 'No jargon a buyer would not use.' },
    { id: 'ask_dont_tell', kind: 'mechanical', pass: !told,
      detail: told ? 'Told them about their own operation instead of asking.' : 'Asked rather than told.' },
    { id: 'length', kind: 'mechanical', pass: words > 0 && words <= 60,
      detail: `${words} words. Past about sixty and it stops being a reply and starts being a speech.` },
  ];
  const passed = criteria.filter(c => c.pass).length;
  return {
    criteria, passed, of: criteria.length,
    weakest: passed === criteria.length
      ? 'Nothing mechanical failed. On a real lead the model also grades whether you answered what they actually said.'
      : 'Fix the failed check above first.',
    better: null,
    graded_by: 'mechanical only, demo',
  };
}

// ─── DISCUSSING SOMETHING ────────────────────────────────────────────────────
//
// Every drill (a question, an objection, a play, the pitch) can be talked
// through with either of two people: the BUYER who pushes back from the other
// side of the table, or a TEAMMATE on the rep's own side. Same four drills,
// same tone vocabulary (friendly, normal, hostile) either way; only who is
// talking, and what the model is briefed to argue, changes. One button, one
// modal, an audience toggle up top.

const DEMO_PARTNER = {
  hostile: [
    "I am not sold. We are leading with a pain we inferred, not one they told anyone about. Who at the account would actually feel this on a Monday morning?",
    "Fair, but if their MSP already owns this, our first step is a meeting they do not need. What do we offer that the MSP cannot?",
  ],
  normal: [
    "This is credible on the pain, weaker on timing. Nothing says they have to act this quarter. What would make it urgent for them?",
    "Compared with the alternatives, this has the clearest first step. The risk is the person we approach not owning the budget. Do we know who signs?",
  ],
  friendly: [
    "I like this one. The pain is real and the first step is small enough to say yes to. Let us make the opener sharper: what is the one line you would lead with?",
    "Good. Now pair it with the proof point they will ask for. Which customer story do we point to?",
  ],
};

// Voice is switched off everywhere for now (the floating "Let's talk about it",
// the strategy colleague, the drill buyer and the Ask DRiX coach). The code is
// kept so turning this back to true brings it all back. Typing is unaffected.
const VOICE_ON = false;

// Puts an ElevenLabs voice widget into `widget`. One live voice session at a
// time: any other widget on the page is removed first, so its meter stops.
function loadVoiceScript() {
  if (document.querySelector('script[src*="elevenlabs.io/convai-widget"]')) return;
  const sc = document.createElement('script');
  sc.src = 'https://elevenlabs.io/convai-widget/index.js';
  sc.async = true;
  sc.type = 'text/javascript';
  document.body.appendChild(sc);
}

function mountVoiceWidget(widget, agentId, actionText) {
  for (const w of document.querySelectorAll('elevenlabs-convai')) w.remove();
  // The floating "Let's talk about it" call too: one microphone, one voice.
  if (typeof endTalk === 'function') endTalk();
  // The widget is a custom element; the id is server generated, never user text.
  widget.innerHTML = '<elevenlabs-convai agent-id="' + escHtml(agentId) + '"'
    + ' action-text="' + escHtml(actionText) + '" start-call-text="Start talking" end-call-text="Hang up"></elevenlabs-convai>';
  loadVoiceScript();
}

/**
 * The voice agent is ready the moment a window opens, not after a button press.
 * Pressing a button and then waiting for an agent to be built, the script to
 * load and the widget to connect felt endless. Building the agent costs
 * nothing; ElevenLabs bills only once the rep presses Start talking.
 *
 * Returns load(), called on open and again whenever the stance or difficulty
 * changes. A slow earlier load never overwrites a newer one.
 */
function voicePreloader(widget, { url, body, actionText, demoNote,
  readyNote = 'Voice is ready: press Start talking at the bottom right, or just type. Billed only while you are talking.' }) {
  if (!VOICE_ON) return () => {};
  let seq = 0;
  return async function load() {
    const mine = ++seq;
    loadVoiceScript();
    if (LEAD.demo) { widget.replaceChildren(el('p', 'meta', demoNote)); return; }
    widget.replaceChildren(el('p', 'meta', 'Getting the voice ready...'));
    try {
      const r = await fetch(typeof url === 'function' ? url() : url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body()),
      });
      const d = await r.json();
      if (mine !== seq || !widget.isConnected) return;
      if (!r.ok) throw new Error(d.error || r.statusText);
      if (!d.agent_id) throw new Error('No agent came back.');
      mountVoiceWidget(widget, d.agent_id, typeof actionText === 'function' ? actionText() : actionText);
      widget.append(el('p', 'meta', readyNote));
    } catch (e) {
      if (mine !== seq) return;
      widget.replaceChildren(el('p', 'meta warn', `Voice unavailable (${String(e.message).replace(/[.\s]+$/, '')}). Typing still works.`));
    }
  };
}

function discussButton(drill, subjectId, label) {
  const b = el('button', 'btn btn-spar', label || 'Discuss');
  b.type = 'button';
  b.title = 'Talk it through: pick a teammate on your side, or the customer who pushes back.';
  b.addEventListener('click', () => discussModal(drill, subjectId, label || 'Discuss'));
  return b;
}

const AUDIENCES = [
  { id: 'teammate', label: 'Teammate', who: 'Colleague',
    note: 'A colleague on your side. You both want this; the question is whether it holds up.' },
  { id: 'customer', label: 'Customer', who: 'Them',
    note: 'The buyer, on the other side of the table.' },
];

const TONE_FALLBACK = {
  teammate: [
    { id: 'friendly', label: 'Friendly', note: 'On board, and helps you sharpen it.' },
    { id: 'normal', label: 'Normal', note: 'Weighs both sides evenly and asks what would decide it.' },
    { id: 'hostile', label: 'Hostile', note: 'Pushes back hard. Assumes it is wrong until proven otherwise.' },
  ],
  customer: [
    { id: 'friendly', label: 'Friendly', note: 'Engaged, gives you room, asks real questions.' },
    { id: 'normal', label: 'Normal', note: 'Busy and unconvinced. The common case.' },
    { id: 'hostile', label: 'Hostile', note: 'Short, interrupts, wants you off the phone.' },
  ],
};

function discussModal(drill, subjectId, label) {
  // One at a time. Two conversations on screen is nonsense.
  const open = document.querySelector('.spar-modal');
  if (open) open.remove();

  const back = el('div', 'spar-modal');
  const shell = el('div', 'spar-shell');
  const bar = el('div', 'spar-bar');
  bar.append(el('div', 'spar-bar-title', label));
  const x = el('button', 'spar-x', '×');
  x.type = 'button';
  x.title = 'Close (Esc)';
  bar.append(x);

  const box = el('div', 'spar');

  const FALLBACK_BRIEF = {
    question: 'Partially, defensively, or with a question back: the way a real answer comes, from either side of the table.',
    objection: 'The thing raised in its own words. Answer it, or talk through how you would.',
    strategy: 'Does this play get us in? Open on it with the buyer, or talk it through with a colleague.',
    pitch: 'Thirty seconds on what you do and why it matters. No prompt, no warm up.',
  };
  const meta = (LEAD.drills || []).find(d => d.id === drill);
  box.append(el('p', 'spar-brief', (meta && meta.brief) || FALLBACK_BRIEF[drill] || 'Practise this.'));

  // Who are you discussing this with, and how hard are they pushing. Audience
  // decides the endpoint and the character; tone (friendly, normal, hostile)
  // is the same three options either way.
  let audience = drill === 'strategy' ? 'teammate' : 'customer';
  let tone = 'normal';
  let history = [];
  let demoTurn = 0;

  const audNote = el('p', 'spar-brief');
  const setAudNote = () => { audNote.textContent = (AUDIENCES.find(a => a.id === audience) || {}).note || ''; };

  const audRow = el('div', 'row-inline row-wrap');
  for (const a of AUDIENCES) {
    const c = el('button', 'dx-chip spar-diff' + (a.id === audience ? ' sel' : ''), a.label);
    c.type = 'button';
    c.title = a.note;
    c.addEventListener('click', () => {
      if (a.id === audience) return;
      audience = a.id;
      for (const y of audRow.querySelectorAll('.spar-diff')) y.classList.remove('sel');
      c.classList.add('sel');
      setAudNote();
      // A new audience is a new character: the old thread does not carry over.
      history = [];
      demoTurn = 0;
      thread.replaceChildren();
      renderTones();
      loadVoice();
      status.textContent = '';
      if (audience === 'teammate' || drill === 'question' || drill === 'objection') turn(null);
      else status.textContent = 'You open. Say your line.';
    });
    audRow.append(c);
  }
  setAudNote();
  box.append(audRow, audNote);

  const toneRow = el('div', 'row-inline row-wrap');
  const toneNote = el('p', 'meta');
  const tones = () => {
    const src = audience === 'teammate' ? (LEAD.stances || []) : (LEAD.difficulties || []);
    return src.length ? src : TONE_FALLBACK[audience];
  };
  const setToneNote = () => { toneNote.textContent = (tones().find(t => t.id === tone) || {}).note || ''; };
  // Rebuilt on every audience switch: the three ids (friendly, normal,
  // hostile) are the same, but the note text behind each is not.
  const renderTones = () => {
    toneRow.replaceChildren();
    const list = tones();
    if (!list.find(t => t.id === tone)) tone = 'normal';
    for (const t of list) {
      const c = el('button', 'dx-chip spar-diff' + (t.id === tone ? ' sel' : ''), t.label);
      c.type = 'button';
      c.title = t.note;
      c.addEventListener('click', () => {
        if (t.id === tone) return;
        tone = t.id;
        for (const y of toneRow.querySelectorAll('.spar-diff')) y.classList.remove('sel');
        c.classList.add('sel');
        setToneNote();
        // Built for the old tone; load the new one.
        loadVoice();
      });
      toneRow.append(c);
    }
    setToneNote();
  };
  renderTones();
  box.append(toneRow, toneNote);

  const thread = el('div', 'spar-thread');
  const answer = el('textarea', 'dx-textarea');
  answer.placeholder = 'Type your side of it. Enter sends, Shift+Enter for a new line.';
  const send = el('button', 'btn btn-primary', 'Send');
  send.type = 'button';
  const done = el('button', 'btn', 'Done');
  done.type = 'button';
  const status = el('p', 'meta');
  const widget = el('div', 'voice-widget');
  const loadVoice = voicePreloader(widget, {
    url: () => (audience === 'teammate' ? '/api/sdr/discuss/voice' : '/api/sdr/spar/voice'),
    body: () => (audience === 'teammate'
      ? { account_id: LEAD.account_id, drill, subject_id: subjectId, stance: tone }
      : { account_id: LEAD.account_id, drill, subject_id: subjectId, difficulty: tone }),
    actionText: () => (audience === 'teammate' ? 'Talk this through' : 'Call the buyer'),
    readyNote: 'Voice is ready: press Start talking at the bottom right, or just type. Billed only while you are talking.',
    demoNote: 'Demo account, so there is no voice panel. On a real lead one is ready here the moment this opens.',
  });

  const addTurn = (who, text) => {
    const t = el('div', 'spar-turn spar-turn--' + (who === 'rep' ? 'rep' : 'buyer'));
    const whoLabel = who === 'rep' ? 'You' : (AUDIENCES.find(a => a.id === audience) || {}).who || 'Them';
    t.append(el('div', 'spar-who', whoLabel));
    for (const para of String(text).split(/\n{2,}/)) t.append(el('p', '', para));
    thread.append(t);
    t.scrollIntoView({ block: 'nearest' });
  };

  const addGrade = (g) => {
    if (!g) return;
    const card = el('div', 'spar-grade');
    card.append(el('div', 'spar-who', `${g.passed} of ${g.of} checks`));
    for (const c of (g.criteria || [])) {
      if (typeof c.pass !== 'boolean') continue;
      const line = el('div', 'spar-crit ' + (c.pass ? 'ok' : 'no'));
      line.append(el('span', 'spar-crit-id', String(c.id).replace(/_/g, ' ')));
      line.append(el('span', 'spar-crit-detail', c.detail || ''));
      line.append(el('span', 'dx-chip dx-chip--plain', c.kind === 'mechanical' ? 'checked' : 'judged'));
      card.append(line);
    }
    if (g.weakest) card.append(el('div', 'spar-crit-id', 'Fix this first'), el('p', 'meta', g.weakest));
    if (g.better) card.append(el('div', 'spar-crit-id', 'Try'), el('p', 'spar-better', g.better));
    thread.append(card);
    card.scrollIntoView({ block: 'nearest' });
  };

  const turn = async (said) => {
    send.disabled = true;
    status.classList.remove('warn');
    status.textContent = said ? 'Thinking it over...' : 'Setting the scene...';
    if (said && audience === 'teammate') addTurn('rep', said);

    if (LEAD.demo) {
      if (audience === 'teammate') {
        const lines = DEMO_PARTNER[tone] || DEMO_PARTNER.normal;
        addTurn('partner', lines[Math.min(demoTurn, lines.length - 1)]);
        demoTurn += 1;
        status.textContent = 'Demo account, so the colleague is scripted. On a real lead it argues from this account.';
      } else {
        if (said) { addTurn('rep', said); addGrade(demoGrade(said)); }
        demoTurn += 1;
        addTurn('buyer', demoBuyerLine(drill, demoTurn - 1));
        status.textContent = 'Demo account, so the buyer is scripted. On a real lead this is your prospect.';
      }
      history = history.concat(said ? [{ who: 'rep', text: said }] : []);
      send.disabled = false; answer.value = ''; answer.focus();
      return;
    }

    try {
      if (audience === 'teammate') {
        const r = await fetch('/api/sdr/discuss', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            account_id: LEAD.account_id, drill, subject_id: subjectId, stance: tone,
            message: said || '', history,
          }),
        });
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || r.statusText);
        if (said) history.push({ role: 'user', content: said });
        history.push({ role: 'assistant', content: d.reply });
        addTurn('partner', d.reply);
      } else {
        const r = await fetch('/api/sdr/spar', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            account_id: LEAD.account_id, drill, subject_id: subjectId, difficulty: tone,
            history, answer: said || null,
          }),
        });
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || r.statusText);
        if (said) addTurn('rep', said);
        addGrade(d.grade);
        if (d.buyer_said) addTurn('buyer', d.buyer_said);
        history = d.history || history;
      }
      status.textContent = '';
    } catch (e) {
      status.classList.add('warn');
      status.textContent = e.message;
    }
    send.disabled = false;
    answer.value = '';
    answer.focus();
  };

  send.addEventListener('click', () => {
    const v = answer.value.trim();
    if (!v) { status.classList.add('warn'); status.textContent = 'Type something first.'; return; }
    turn(v);
  });
  answer.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send.click(); }
  });

  const controls = el('div', 'row-inline row-wrap');
  controls.append(send, done);
  box.append(thread, answer, controls, status, widget);
  shell.append(bar, box);
  back.append(shell);

  const close = () => {
    // Removing the widget ends the voice session, which stops the meter.
    widget.replaceChildren();
    back.remove();
    document.removeEventListener('keydown', onKey);
    document.dispatchEvent(new CustomEvent('spar:closed'));
  };
  const onKey = (ev) => { if (ev.key === 'Escape') close(); };
  x.addEventListener('click', close);
  done.addEventListener('click', close);
  back.addEventListener('mousedown', (ev) => { if (ev.target === back) close(); });
  document.addEventListener('keydown', onKey);

  document.body.append(back);
  answer.focus();
  // A colleague always opens with a read on the thing under discussion. The
  // buyer opens only for a question or an objection; for a play or the pitch,
  // the rep says the first word.
  loadVoice();
  if (audience === 'teammate' || drill === 'question' || drill === 'objection') turn(null);
  else status.textContent = 'You open. Say your line.';
  return back;
}

// ─── THE VOICE COACH ─────────────────────────────────────────────────────────
//
// provisionSma has existed since the port from Leads, POST /api/sdr/sma/provision
// has worked the whole time, and nothing on this page ever called it. The most
// expensive feature in the product was unreachable.
//
// It is ready the moment the Ask DRiX panel opens, but it never starts talking
// on its own. Conversational voice is billed by the minute by ElevenLabs and is
// the largest variable cost in the product, so the call itself only begins when
// the rep presses Start talking. Building the agent costs nothing, and leaving
// the panel removes the widget, which ends any call.

function voiceCoach() {
  const box = el('div', 'voice');
  const head = el('div', 'voice-head');
  head.append(el('span', 'voice-title', 'Voice coach'));
  box.append(head);

  // The voice lives in the floating "Let's talk about it" button now, ready on
  // every panel, so this panel only points at it rather than building a second,
  // slower agent of its own.
  box.append(el('p', 'voice-note', LEAD.demo
    ? 'Demo account, so there is no voice. On a real lead, press "Let\'s talk about it" at the bottom right: '
      + 'it is ready on every panel and already knows the play, the person, the questions and the emails.'
    : 'Press "Let\'s talk about it" at the bottom right, on any panel. It already knows everything on this '
      + 'page: the play, the person, the questions and the emails. Billed only while you are talking.'));

  return box;
}

// ─── THE MEETING ─────────────────────────────────────────────────────────────
//
// They answered one touch and agreed to meet. The rep marks WHICH touch (every
// email, LinkedIn message and the call carry a "They responded" button) and
// pastes the reply; Engage researches the topic, then writes a rep prep and a
// vendor brief about exactly that angle. It takes several minutes because it
// researches before it writes, so the panel polls until the row is ready.

let pendingTouch = null;   // set by a "They responded" button, read by the form

function allTouches() {
  const T = trackData();
  const out = [];
  for (const e of (T.drip || [])) {
    out.push({ kind: 'email', step: e.step || null, day: e.send_day || null,
      label: `Email ${e.step || ''}${e.send_day ? ` (${e.send_day})` : ''}: ${e.subject || ''}`.trim(),
      subject: e.subject || '', body: e.body || '' });
  }
  const li = (activeRole ? { messages: T.linkedin || [] } : LEAD.linkedin_drip) || {};
  (li.messages || []).forEach((m, i) => {
    out.push({ kind: 'linkedin', step: i + 1, day: m.day || null,
      label: `LinkedIn ${i + 1}${m.day ? ` (${m.day})` : ''}: ${String(m.body || '').slice(0, 60)}`, subject: '', body: m.body || '' });
  });
  const c = (activeRole ? (T.calls || [])[0] : LEAD.call) || {};
  const callText = [
    (c.must_land || []).length ? `Must land: ${(c.must_land || []).join(' ')}` : '',
    (c.beats || []).map((b, i) => `${i + 1}. ${b.beat}${b.exact_words ? ` ("${b.exact_words}")` : ''}`).join('\n'),
    c.opener ? `Opener: ${c.opener}` : '',
  ].filter(Boolean).join('\n');
  if (callText) out.push({ kind: 'call', step: 1, day: null, label: 'The call', subject: '', body: callText });
  return out;
}

function respondedButton(touch) {
  const b = el('button', 'btn btn-responded', 'They responded to this');
  b.type = 'button';
  b.title = 'Build the meeting prep around this touch';
  b.addEventListener('click', () => { pendingTouch = touch; show('prep', true); });
  return b;
}

function angleLine() {
  return LEAD.angle === 'channel'
    ? 'Partner recruitment: the goal is to get them to resell the solution to their own customers.'
    : 'Customer meeting: they would use the solution in their own business.';
}

let meetingPoll = null;
function pollMeeting() {
  if (meetingPoll) return;
  meetingPoll = setInterval(async () => {
    try {
      const r = await fetch(`/api/sdr/meeting/${encodeURIComponent(LEAD.account_id)}`);
      const data = await r.json();
      if (!r.ok) return;
      const was = LEAD.meeting?.topic;
      LEAD.meeting = data.meeting;
      const done = !data.meeting || data.meeting.status !== 'building';
      if (done) { clearInterval(meetingPoll); meetingPoll = null; }
      if ((done || data.meeting?.topic !== was) && (current === 'prep' || current === 'vendor')) show(current, true);
    } catch { /* try again on the next tick */ }
  }, 8000);
}

function meetingForm(open) {
  const wrap = el('details', 'card mtg-form');
  wrap.open = Boolean(open);
  wrap.append(el('summary', '', LEAD.meeting ? 'Log a different response' : 'They responded: build the meeting prep'));

  const touches = allTouches();
  if (!touches.length) {
    wrap.append(el('p', 'meta', 'This lead has no emails, LinkedIn messages or call written yet, so there is nothing to mark as answered.'));
    return wrap;
  }
  const lab = (t, forId) => { const l = el('label', 'mtg-label', t); l.htmlFor = forId; return l; };

  const sel = el('select', 'dx-select'); sel.id = 'mtg-touch';
  touches.forEach((t, i) => {
    const o = el('option', '', t.label); o.value = String(i);
    if (pendingTouch && t.kind === pendingTouch.kind && t.body === pendingTouch.body) o.selected = true;
    sel.append(o);
  });
  // The whole touch, so the rep confirms it is the right one before building.
  const preview = el('div', 'mtg-touch-preview');
  const renderPreview = () => {
    const t = touches[Number(sel.value)];
    preview.replaceChildren();
    if (!t) return;
    if (t.subject) preview.append(el('p', 'mtg-subj', `Subject: ${t.subject}`));
    for (const para of String(t.body || '').split(/\n{2,}/)) if (para.trim()) preview.append(el('p', '', para.trim()));
  };
  sel.addEventListener('change', renderPreview);
  renderPreview();

  const reply = el('textarea', 'dx-textarea'); reply.id = 'mtg-reply';
  reply.placeholder = 'Paste exactly what they wrote back. Their words make the prep sharper.';
  const when = el('input', 'dx-input'); when.id = 'mtg-when'; when.type = 'text';
  when.placeholder = 'e.g. Thu Oct 2, 2:00pm CT';
  const who = el('input', 'dx-input'); who.id = 'mtg-who'; who.type = 'text';
  who.placeholder = 'e.g. Dana Lee (CISO); vendor AE Pat Kim; SE Sam Roe';

  const go = el('button', 'btn btn-primary', 'Build the meeting prep');
  go.type = 'button';
  const status = el('p', 'meta'); status.setAttribute('role', 'status');
  go.addEventListener('click', async () => {
    const touch = touches[Number(sel.value)];
    if (!touch) { status.textContent = 'Pick the touch they responded to.'; return; }
    go.disabled = true; status.textContent = 'Starting...';
    try {
      const r = await fetch('/api/sdr/meeting', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account_id: LEAD.account_id, touch, reply_text: reply.value.trim() || null,
          meeting_at: when.value.trim() || null, attendees: who.value.trim() || null,
          track: activeRole || rolesOnPlay()[0] || 'primary' }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || `Server returned ${r.status}`);
      pendingTouch = null;
      LEAD.meeting = data.meeting;
      show('prep', true);
      pollMeeting();
    } catch (e) {
      status.textContent = 'Could not start the prep: ' + e.message;
      go.disabled = false;
    }
  });

  wrap.append(lab('Which touch did they respond to?', 'mtg-touch'), sel, preview,
    lab('Their reply, word for word', 'mtg-reply'), reply,
    lab('Meeting time', 'mtg-when'), when,
    lab('Who is attending', 'mtg-who'), who,
    go, status);
  return wrap;
}

// Shared by both panels: the state line when a prep is not ready.
function meetingState(out, m) {
  if (m && m.status === 'building') {
    const c = el('div', 'card');
    c.append(el('strong', '', `Researching and writing the prep${m.topic ? ` on "${m.topic}"` : ''}...`));
    c.append(el('p', 'meta', 'Reading what they responded to, pulling the vendor material on that topic, researching any gaps on the web, teaching TDE what it finds, then writing both preps in full. This takes several minutes. You can leave this page; it updates on its own.'));
    out.append(c);
    pollMeeting();
    return true;
  }
  if (m && m.status === 'failed') {
    out.append(starved('the meeting prep', `The last build failed: ${m.error || 'unknown error'}. Try again below.`));
  }
  return false;
}

// Model output is usually an object per item, sometimes a bare string.
const pick = (x, k) => (x && typeof x === 'object' ? x[k] : (k ? null : x));
const asText = x => (x == null ? '' : typeof x === 'string' ? x : Object.values(x).filter(v => typeof v === 'string').join(' '));

function itemCard(title, lines) {
  const d = el('div', 'dx-q');
  d.append(el('p', 'dx-q-ask', title));
  for (const [label, text] of lines) {
    if (!text) continue;
    if (label) d.append(el('div', 'dx-q-label', label));
    d.append(el('p', 'dx-q-text', text));
  }
  return d;
}

// Exactly what they responded to, in full, never a label.
function touchBlock(m, landed) {
  const t = m.touch || {};
  const box = el('div', 'card mtg-touch');
  const kind = t.kind === 'linkedin' ? 'LinkedIn message' : t.kind === 'call' ? 'Call' : 'Email';
  box.append(el('strong', '', `Exactly what they responded to: ${kind}${t.step ? ` ${t.step}` : ''}${t.day ? `, ${t.day}` : ''}`));
  if (t.subject) box.append(el('p', 'mtg-subj', `Subject: ${t.subject}`));
  const body = el('div', 'mtg-touch-preview');
  for (const para of String(t.body || '').split(/\n{2,}/)) if (para.trim()) body.append(el('p', '', para.trim()));
  box.append(body);
  if (landed) { box.append(el('div', 'dx-q-label', 'The line that landed')); box.append(el('p', 'speak', `"${landed}"`)); }
  if (m.reply_text) { box.append(el('div', 'dx-q-label', 'Their reply, word for word')); box.append(el('p', 'speak', `"${m.reply_text}"`)); }
  return box;
}

function sourcesBlock(sources) {
  if (!(sources || []).length) return null;
  const d = el('details', 'card');
  d.append(el('summary', '', `Researched for this prep: ${sources.length} pages`));
  const ul = el('ul', 'dx-points');
  for (const s of sources) {
    const li = el('li');
    const a = el('a', '', s.title || s.url); a.href = s.url; a.target = '_blank'; a.rel = 'noopener';
    li.append(a);
    if (s.vendor_page) li.append(document.createTextNode(' (vendor site, now in TDE)'));
    ul.append(li);
  }
  d.append(ul);
  return d;
}

function briefUrl(m) {
  return m?.brief_path ? `${location.origin}${m.brief_path}` : '';
}

// The whole vendor brief as plain text, for an email body.
function vendorBriefText(m) {
  const b = m.vendor_brief || {};
  const s = b.summary || {};
  const t = m.touch || {};
  const L = [];
  const add = (...xs) => { for (const x of xs) if (x != null && x !== '') L.push(String(x)); };
  const head = title => L.push('', title.toUpperCase());
  const block = (title, items, fmt) => {
    const xs = (items || []).filter(Boolean);
    if (xs.length) { head(title); xs.forEach(x => L.push(`- ${fmt ? fmt(x) : asText(x)}`)); }
  };
  const name = LEAD.account?.company_name || LEAD.account?.domain || '';
  add(`MEETING BRIEF: ${name}`, s.meeting_type, m.meeting_at && `When: ${m.meeting_at}`, m.attendees && `Attending: ${m.attendees}`);
  L.push('');
  add(s.one_line, s.company && `Company: ${s.company}`, s.person && `Person: ${s.person}`,
    s.what_they_responded_to && `They responded to: ${s.what_they_responded_to}`, s.goal && `Goal: ${s.goal}`);
  if (briefUrl(m)) L.push('', `Full brief online: ${briefUrl(m)}`);
  head('Exactly what they responded to');
  add(t.subject && `Subject: ${t.subject}`, t.body);
  if (m.reply_text) L.push('', `Their reply: "${m.reply_text}"`);
  const acc = b.the_account || {};
  head('The account');
  add(acc.overview, acc.what_they_do_and_for_whom, acc.why_now && `Why now: ${acc.why_now}`);
  block('Their pains', acc.pains, x => `${pick(x, 'pain') || asText(x)}: ${pick(x, 'detail') || ''} (${pick(x, 'evidence') || ''})`);
  block('What they said they will do next', acc.direction);
  add(acc.environment && `Environment: ${acc.environment}`);
  block('Not known yet, find out in the meeting', acc.unknowns_to_learn);
  const pd = b.the_person || {};
  head('The person');
  add(pd.who, pd.role_and_authority, pd.what_they_care_about, pd.how_to_engage);
  block('Language that fits', pd.language_to_use);
  block('Language to avoid', pd.language_to_avoid);
  const cv = b.the_conversation || {};
  head('The conversation so far');
  add(cv.what_landed_and_why, cv.what_the_reply_tells_us);
  block('Already said or promised, do not contradict', cv.what_has_been_said);
  block('What they will want to know', b.what_they_will_want_to_know,
    x => `${pick(x, 'question') || asText(x)} Why: ${pick(x, 'why_they_will_ask') || ''} A good answer must cover: ${pick(x, 'what_a_good_answer_must_cover_for_them') || ''}`);
  block('Where to focus', b.where_to_focus, x => `${pick(x, 'focus') || asText(x)}: ${pick(x, 'why_it_matters_to_them') || ''} Connect it to: ${pick(x, 'connect_it_to') || ''}`);
  block('What winning looks like for them', b.their_business_case, x => `${pick(x, 'point') || asText(x)}: ${pick(x, 'detail') || ''} Numbers to get: ${pick(x, 'numbers_to_get') || ''}`);
  if (b.alternatives_they_face) { head('The alternatives they face'); add(b.alternatives_they_face); }
  block('Who does what on the call', b.roles_on_the_call, x => `${pick(x, 'who')}: ${pick(x, 'owns') || ''} ${pick(x, 'key_moments') || ''}`);
  block('Run of show', b.run_of_show, x => `${pick(x, 'minutes') || ''} min, ${pick(x, 'segment') || ''} (${pick(x, 'lead') || ''}): ${pick(x, 'what_happens') || ''}`);
  block('Questions to ask about their business', b.discovery_questions, x => `${pick(x, 'question') || asText(x)} ${pick(x, 'listen_for') ? `(Listen for: ${pick(x, 'listen_for')})` : ''}`);
  if (b.next_step_to_secure) L.push('', `Next step to secure: ${b.next_step_to_secure}`);
  block('Risks and landmines', b.risks_and_landmines, x => `${pick(x, 'risk') || asText(x)} ${pick(x, 'how_to_handle') || ''}`);
  block('Do not', b.do_not, x => `${pick(x, 'item') || asText(x)} ${pick(x, 'why') ? `(${pick(x, 'why')})` : ''}`);
  block('After the meeting', b.after_the_meeting);
  return L.join('\n');
}

// Opens the rep's own mail app with the brief filled in. A mailto link has a
// practical length limit, so a long brief goes in as the summary plus the link,
// and the complete text is put on the clipboard to paste under it.
async function emailBrief(m, status) {
  const name = LEAD.account?.company_name || LEAD.account?.domain || 'the account';
  const subject = `Meeting brief: ${name}${m.topic ? ` (${m.topic})` : ''}`;
  const full = vendorBriefText(m);
  let body = full;
  if (encodeURIComponent(full).length > 1800) {
    const s = m.vendor_brief?.summary || {};
    body = [`MEETING BRIEF: ${name}`, s.meeting_type, m.meeting_at && `When: ${m.meeting_at}`, '',
      s.one_line, s.goal && `Goal: ${s.goal}`, '', `Full brief online: ${briefUrl(m)}`, '',
      '(The complete detailed brief is on my clipboard. Paste it here.)'].filter(x => x != null).join('\n');
    try {
      await navigator.clipboard.writeText(full);
      status.textContent = 'Your mail app is opening. The full brief is on your clipboard: paste it into the email body.';
    } catch {
      status.textContent = 'Your mail app is opening with the summary and link. Use "Copy the full brief" to paste the rest.';
    }
  } else {
    status.textContent = 'Your mail app is opening with the brief filled in.';
  }
  window.location.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

// ─── PANELS ──────────────────────────────────────────────────────────────────

// A panel with nothing in it must say why. "No fresh trigger" is a lie when the
// truth is "I never got to look" — and a confident-looking empty page is how a
// missing API key stays invisible for a day.
function starved(what, reason) {
  const d = el('div', 'starved');
  d.append(el('h3', '', `No ${what} yet`));
  d.append(el('p', 'meta', reason));
  return d;
}

function whyThin() {
  const missing = (LEAD.degraded || []).filter(Boolean);
  if (!missing.length) return null;
  const d = el('div', 'starved');
  d.append(el('h3', '', 'This lead is thin, and here is why'));
  const ul = el('ul');
  for (const m of missing) ul.append(el('li', '', m));
  d.append(ul);
  return d;
}

function researchLink(url, label) {
  try {
    const u = new URL(url);
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return null;
    const a = el('a', '', label); a.href = u.href; a.target = '_blank'; a.rel = 'noopener noreferrer';
    return a;
  } catch { return null; }
}

async function rebuildCompanyLead(button, status, deliverables = null) {
  button.disabled = true;
  status.textContent = 'Requesting company research and rebuilding the lead…';
  try {
    const response = await fetch('/api/sdr/lead', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: LEAD.profile?.website || 'https://' + LEAD.account.domain,
        solution_url: LEAD.solution?.url, territory_id: LEAD.territory_id,
        company_name: LEAD.account.company_name, contact: LEAD.contact,
        ...(deliverables ? { deliverables } : {}) }) });
    const result = await response.json();
    if (!response.ok || !result.job_id) throw new Error(result.error || 'The research request could not start.');
    const deadline = Date.now() + 20 * 60 * 1000;
    while (Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 2000));
      const poll = await fetch('/api/sdr/setup/' + encodeURIComponent(result.job_id));
      const job = await poll.json();
      if (!poll.ok) throw new Error(job.error || 'Could not read progress.');
      status.textContent = job.phase_label || 'Working…';
      if (job.state === 'done') { location.reload(); return; }
      if (job.state === 'failed') throw new Error(job.error || 'Research did not finish. Your saved lead is still available.');
    }
    throw new Error('The lead is still processing. Return to your account list to check progress.');
  } catch (e) { status.textContent = e.message; button.disabled = false; }
}


// ─── WHICH ROLE AM I WRITING TO ──────────────────────────────────────────────
//
// A strategy names two roles and both get worked. The questions, the call, the
// drip and the LinkedIn touches are written per role, so the page has to know
// which track it is showing.
//
// The top-level cadence IS the primary role's track. It was written before
// tracks existed and rewriting it would cost a generation to produce the same
// words, so it stays where it is and only additional roles live in LEAD.tracks.
let activeRole = null;                 // null means the primary track

function trackData() {
  if (!activeRole) return LEAD;
  return LEAD.tracks?.[activeRole] || LEAD;
}

function rolesOnPlay() {
  // The titles the build was handed (top, then secondary) are the two roles.
  const handed = Object.keys(LEAD.role_arcs || {});
  const chosen = (LEAD.strategies || []).find(s => s.id === LEAD.chosen_strategy_id)
    || (LEAD.strategies || [])[0];
  const w = chosen?.ways_in || {};
  const base = handed.length >= 2 ? handed.slice(0, 2) : [w.primary?.title, w.secondary?.title].filter(Boolean);
  // Then every other role this account has been written to off the same play,
  // in the order they were added: a CTO added to a CEO account is a tab too.
  const seen = new Set(base.map(r => r.toLowerCase()));
  for (const r of [...Object.keys(LEAD.tracks || {}), ...Object.keys(LEAD.linkedin_solo_roles || {})]) {
    if (r && !seen.has(r.toLowerCase())) { seen.add(r.toLowerCase()); base.push(r); }
  }
  return base;
}

/**
 * The toggle. Deliberately not a "switch to" control: both roles are worked at
 * the same time, so this says which one you are READING, never which one you
 * have chosen.
 */
function roleSwitcher() {
  // A shared page only offers roles that are written: nobody there can write one.
  const roles = rolesOnPlay().filter((r, i) => !SHARED || i === 0 || LEAD.tracks?.[r]);
  if (roles.length < 2) return null;

  const bar = el('div', 'rolebar');
  // "Written to" said nothing about the relationship between the two. They are
  // not interchangeable: one is the play's target and the other is the second
  // door worked alongside it, so they are named as what they are.
  bar.append(el('span', 'rolebar-label', 'Role'));

  roles.forEach((r, i) => {
    const isPrimary = i === 0;
    const key = isPrimary ? null : r;
    const written = isPrimary || Boolean(LEAD.tracks?.[r]);
    const rank = isPrimary ? 'primary' : 'secondary';
    const b = el('button',
      `rolebtn rolebtn--${rank}${(activeRole || null) === key ? ' on' : ''}`);
    b.type = 'button';
    // The rank first, then the title. A rep scanning this needs to know which
    // door they are reading before they read whose it is.
    b.append(el('span', 'rolebtn-rank', isPrimary ? 'Primary' : i === 1 ? 'Secondary' : 'Also'));
    b.append(el('span', 'rolebtn-title', r));
    if (!written) b.append(el('span', 'rolebtn-new', 'not written yet'));

    // Looking at a role never writes anything. For a role that is not written yet
    // the panel shows a button, and only pressing that starts the generation.
    b.addEventListener('click', () => { activeRole = key !== null ? r : null; show(current, true); });
    bar.append(b);
  });

  bar.append(el('p', 'meta',
    'Both are worked at the same time. This is which one you are reading, not which one you picked.'));
  return bar;
}

// ─── THE OTHER DOORS ─────────────────────────────────────────────────────────
//
// The handoff arrives with a title ladder, and the build writes copy for the
// top one. The rest are not guesses: each carries the angle it owns, the
// objection it will raise and its own five positions, all off the one account
// strategy. They were stored and never shown, so a rep saw one door into an
// account that came with three.
const FACET_LABEL = {
  account_hook: 'The account hook',
  industry_angle: 'The sector angle',
  research_proof: 'Proof',
  customer_validation: 'A customer like them',
  breakup_closer: 'The close',
};

// Who is behind a role, inferred from the role at this kind of company. Used on
// the company card for the role the page is written to, and on each of the
// other doors, so the two always read the same way.
function roleProfileBlock(rp) {
  if (!rp || !rp.headline) return null;
  const block = el('div', 'role-profile');
  block.append(el('p', 'role-profile-headline', rp.headline));
  const grid = el('dl', 'company-snapshot role-profile-grid');
  const cell = (label, value) => {
    const list = Array.isArray(value) ? value.filter(Boolean) : null;
    if (list ? !list.length : !value) return;
    const c = el('div', 'company-fact');
    c.append(el('dt', '', label));
    const dd = el('dd');
    if (list) { const ul = el('ul'); for (const v of list) ul.append(el('li', '', v)); dd.append(ul); }
    else dd.textContent = value;
    c.append(dd); grid.append(c);
  };
  cell('What keeps them up at night', rp.keeps_them_up);
  cell('What gets them promoted', rp.gets_them_promoted);
  cell('What they are responsible for', rp.responsible_for);
  cell('How they are judged', rp.measured_on);
  cell('Who they answer to', rp.reports_to);
  cell('Typical background', rp.background);
  cell('Where their career is headed', rp.career_next);
  cell('How they buy', rp.how_they_buy);
  cell('What earns their time', rp.earns_their_time);
  cell('What loses them', rp.turns_them_off);
  cell('Words they use', rp.their_words);
  block.append(grid);
  const ctx = rp.context || {};
  const shape = [ctx.subindustry || ctx.industry, ctx.size, ctx.country].filter(Boolean).join(', ');
  block.append(el('p', 'meta', 'Inferred from the role' + (shape ? ' at a company like this (' + shape + ')' : '')
    + '. A pattern, not a verified person: confirm what matters on the call.'));
  return block;
}

/** The stored profile for a title, case and spacing ignored (role-profile.js roleKey). */
function profileFor(title) {
  const key = String(title || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return (LEAD.role_profiles || {})[key] || null;
}

function otherDoors() {
  const arcs = LEAD.role_arcs || {};
  const titles = Object.keys(arcs);
  // The first title is the one the page is already written to.
  const others = titles.slice(1);
  if (!others.length) return null;

  const wrap = el('div', 'doors');
  for (const title of others) {
    const arc = arcs[title] || [];
    const role = (arc[0] && arc[0].role) || {};
    const written = Boolean(LEAD.tracks?.[title]);

    const door = el('div', 'door');
    const top = el('div', 'door-top');
    top.append(el('strong', 'door-title', title));
    top.append(el('span', `door-state${written ? ' door-state--written' : ''}`,
      written ? 'Written' : 'Planned, not written'));
    door.append(top);

    if (role.angle) door.append(el('p', 'door-angle', role.angle));
    if (role.owns) door.append(el('p', 'door-owns', 'Owns: ' + role.owns));
    if (role.objection) door.append(el('p', 'door-objection', 'Will raise: ' + role.objection));

    // Who is behind this door. Folded, because a list of doors that each open
    // to eleven boxes would bury the doors themselves.
    const profile = roleProfileBlock(profileFor(title));
    if (profile) {
      const more = el('details', 'door-profile');
      more.append(el('summary', '', "What this person's life looks like"));
      more.append(profile);
      door.append(more);
    }

    const list = el('ol', 'door-arc');
    for (const step of arc) {
      const li = el('li');
      li.append(el('span', 'door-day', step.send_day || `Step ${step.step}`));
      li.append(el('span', 'door-facet', FACET_LABEL[step.facet] || step.facet));
      if (step.value_prop) li.append(el('span', 'door-prop', step.value_prop));
      // The paired LinkedIn touch, named as what it is, so the two channels
      // read as one sequence rather than two lists that happen to coexist.
      if (step.linkedin) li.append(el('span', 'door-li', `LinkedIn ${step.linkedin.send_day}`));
      list.append(li);
    }
    door.append(list);

    if (!written) {
      const b = el('button', 'btn', `Write the sequence for ${title}`);
      b.type = 'button';
      b.addEventListener('click', async () => {
        b.disabled = true;
        b.textContent = 'Writing it...';
        try {
          const res = await fetch('/api/sdr/track/select', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ account_id: LEAD.account_id, role: title }),
          });
          const d = await res.json();
          if (!res.ok) throw new Error(d.error || `Server returned ${res.status}`);
          location.reload();
        } catch (e) {
          b.disabled = false;
          b.textContent = `Write the sequence for ${title}`;
          door.append(el('p', 'meta warn', `Could not write it: ${e.message}`));
        }
      });
      door.append(b);
      door.append(el('p', 'meta',
        'The thinking is done. This writes the five emails and the three LinkedIn touches for this role, which costs a generation.'));
    }
    wrap.append(door);
  }
  return wrap;
}

const PANELS = {

  // DRiX Forms (Engage Lite). Both exist only on a lead that came from a form.
  inquiry() {
    const f = LEAD.forms || {};
    const fields = f.fields || {};
    const t = f.topic || {};
    const out = frag(head('Their inquiry', t.kind === 'specific' ? `They asked about ${t.topic}` : 'A general request to talk',
      t.ask || null));
    const facts = el('dl', 'company-snapshot');
    for (const [label, value] of [['Name', fields.name], ['Title', fields.title], ['Company', fields.company],
      ['Email', fields.email], ['Phone', fields.phone], ['Received', f.received_at ? new Date(f.received_at).toLocaleString() : null]]) {
      if (!value) continue;
      const cell = el('div', 'company-fact');
      cell.append(el('dt', '', label), el('dd', '', value));
      facts.append(cell);
    }
    if (facts.children.length) out.append(facts);
    out.append(section('What they wrote'));
    const msg = el('div', 'about');
    msg.append(el('p', '', fields.message || 'They left no message.'));
    out.append(msg);
    return out;
  },

  also() {
    const a = (LEAD.forms || {}).also || {};
    const items = a.items || [];
    const out = frag(head('Also worth raising', 'Other things this company may need',
      'Only after their own question is answered. Each one is tied to something at this company, and phrased as a question.'));
    if (!items.length) {
      out.append(el('p', 'meta', a.note || 'Nothing else to raise.'));
      return out;
    }
    for (const it of items) {
      const box = el('div', 'about');
      const name = el('h3', '');
      if (it.url) { const link = el('a', '', it.product); link.href = it.url; link.target = '_blank'; link.rel = 'noopener'; name.append(link); }
      else name.textContent = it.product;
      box.append(name);
      for (const [label, value] of [['Why this company', it.why_this_company], ['When to raise it', it.when_to_raise],
        ['How to say it', it.how_to_say ? `"${it.how_to_say}"` : ''], ['Hold back', it.hold_back]]) {
        if (!value) continue;
        const p = el('p', '');
        p.append(el('strong', '', `${label}: `), document.createTextNode(value));
        box.append(p);
      }
      out.append(box);
    }
    return out;
  },

  brief() {
    const p = LEAD.profile || {};
    const a = LEAD.account || {};
    const b = LEAD.brief || {};
    const c = LEAD.contact || {};
    const out = frag(head('Company brief', a.company_name || 'Account', p.one_liner || null));
    const description = p.description || p.summary || b.background;
    if (description && description !== p.one_liner) {
      const about = el('div', 'about');
      about.append(el('p', '', description));
      out.append(about);
    } else if (!description && !p.one_liner) {
      out.append(starved('company description', 'Company research has not returned a usable description. Rebuild this lead to request it from the shared research service.'));
    }
    if (LEAD.research_base) {
      out.append(el('p', 'meta',
        `Research base: ${LEAD.research_base.company_atoms} facts about this company, ${LEAD.research_base.solution_atoms} about what you sell.`));
    }
    const snapshot = el('dl', 'company-snapshot');
    const fact = (label, value, found) => {
      const cell = el('div', 'company-fact');
      cell.append(el('dt', '', label));
      const dd = el('dd', value ? '' : 'unknown');
      if (value instanceof Node) dd.append(value);
      else dd.textContent = value || 'Not established in the available sources';
      // A fact found in a search result is not the same claim as one the
      // company states about itself, so it is labelled and linked. A rep about
      // to say a headcount out loud should be able to see where it came from.
      if (value && found && (p.facts_from_search || []).includes(found)) {
        const ev = (p.fact_evidence || []).find(e => e.fact === found);
        const tag = el('span', 'fact-src', 'from public sources');
        if (ev?.url) {
          const a = el('a', 'fact-src', 'from public sources');
          a.href = ev.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
          if (ev.quote) a.title = ev.quote;
          dd.append(document.createTextNode(' '), a);
        } else {
          dd.append(document.createTextNode(' '), tag);
        }
      }
      cell.append(dd); snapshot.append(cell);
    };
    const asList = values => {
      if (!Array.isArray(values) || !values.length) return null;
      const ul = el('ul');
      for (const value of values) ul.append(el('li', '', value));
      return ul;
    };
    fact('Headquarters', [p.city, p.state, p.country].filter(Boolean).join(', '), 'city');
    fact('Industry', [p.industry, p.subindustry].filter(Boolean).join(' · '));
    fact('Company size', p.employee_estimate ? Number(p.employee_estimate).toLocaleString() + ' employees'
      : p.employee_range ? p.employee_range + ' employees' : null,
      p.employee_estimate ? 'employee_estimate' : 'employee_range');
    fact('Website', researchLink(p.website || (a.domain ? 'https://' + a.domain : null), a.domain || 'Company website'));
    fact('What they offer', asList(p.products_services));
    fact('Who they serve', p.target_customers, 'target_customers');
    if (p.markets_served?.length) fact('Markets served', asList(p.markets_served));
    if (p.partnerships?.length) fact('Partners and alliances', asList(p.partnerships));
    out.append(snapshot);

    out.append(section('Who you are speaking with'));
    const person = el('div', 'company-contact');
    // Three states, not two. A rep who typed "CFO" at build time has told us
    // WHO they are calling, just not their name, and being told "no named
    // contact yet, use the suggested persona" while their own title sits on
    // the page reads as the product ignoring what it was given.
    if (c.name) {
      person.append(el('strong', '', c.name));
      if (c.title) person.append(el('p', '', c.title));
      person.append(el('p', 'meta', 'Contact supplied for this lead. Confirm their role and remit before using it in the conversation.'));
    } else if (c.title) {
      person.append(el('strong', '', c.title));
      person.append(el('p', 'meta', 'The role this lead was written to. No verified person yet: find who holds it before the call, and never present a role as a name.'));
    } else if (LEAD.role_profile?.title) {
      person.append(el('strong', '', LEAD.role_profile.title));
      person.append(el('p', 'meta', 'The role the chosen play is aimed at. No verified person yet: find who holds it before the call, and never present a role as a name.'));
    } else {
      person.append(el('strong', '', 'No contact yet'));
      person.append(el('p', 'meta', 'Use the suggested persona in the strategy to establish who owns this area. A suggested role is not a verified person.'));
    }
    const block = roleProfileBlock(LEAD.role_profile);
    if (block) person.append(block);
    const leaders = (p.leadership || []).filter(x => x.name && x.title);
    if (leaders.length) {
      const details = el('details');
      details.append(el('summary', '', 'Leadership found in company sources'));
      const ul = el('ul');
      for (const leader of leaders) ul.append(el('li', '', leader.name + ' · ' + leader.title));
      details.append(ul); person.append(details);
    }
    out.append(person);

    const doors = otherDoors();
    if (doors) {
      out.append(section('The other doors into this account'));
      out.append(el('p', 'meta',
        'These titles came over with the handoff. The account strategy is the same for all of them: one insight and one lead value prop, a different angle each.'));
      out.append(doors);
    }

    const chosen = (LEAD.strategies || []).find(s => s.id === LEAD.chosen_strategy_id);
    out.append(section('Take this into the conversation'));
    const next = el('div', 'company-next');
    if (chosen) {
      next.append(el('strong', '', chosen.title));
      if (chosen.target_persona) next.append(el('p', 'meta', 'Suggested persona: ' + chosen.target_persona));
      if (chosen.customer_pain) next.append(el('p', '', 'Hypothesis to validate: ' + chosen.customer_pain));
      if (chosen.first_step) next.append(el('p', '', 'First step: ' + chosen.first_step));
    } else next.append(el('p', '', 'Read the company context, confirm who owns the problem, then use the call guide to start the conversation.'));
    const actions = el('div', 'company-actions');
    const prepare = el('button', 'btn btn-primary', 'Prepare the call');
    prepare.type = 'button'; prepare.addEventListener('click', () => show('call'));
    const questions = el('button', 'btn', 'Discovery questions');
    questions.type = 'button'; questions.addEventListener('click', () => show('questions'));
    actions.append(prepare, questions);
    next.append(actions); out.append(next);

    const sources = el('details', 'research-sources');
    sources.append(el('summary', '', LEAD.demo ? 'Illustrative demo · no live research' : 'Research sources and coverage'));
    const date = p.researched_at ? new Date(p.researched_at) : null;
    sources.append(el('p', '', LEAD.demo ? 'The company details on this page are fictional sample data.'
      : 'Company research supplied by the shared DRiX engine.' + (date && Number.isFinite(date.getTime()) ? ' Researched ' + date.toLocaleDateString() + '.' : ' Research date unavailable.')));
    const links = el('ul');
    for (const s of p.sources || []) {
      const a = researchLink(s.url, s.title || s.url);
      if (a) { const li = el('li'); li.append(a); links.append(li); }
    }
    if (links.childNodes.length) sources.append(links);
    else sources.append(el('p', '', 'No source links were retained with this result.'));
    if (p.gaps?.length) sources.append(el('p', '', 'Still to establish: ' + p.gaps.join('; ') + '.'));
    const why = whyThin(); if (why) sources.append(why);
    out.append(sources);

    const events = (b.whats_going_on || []).filter(e => e.what);
    if (events.length) {
      out.append(section('What is happening at this company', 'Confirm the date before you quote it'));
      const grid = el('div', 'dx-pain-grid');
      for (const event of events) {
        const card = el('div', 'dx-pain dx-pain--company');
        card.append(el('p', 'dx-pain-title', event.what));
        if (event.when) card.append(el('p', 'dx-pain-evidence', 'Detected ' + event.when));
        grid.append(card);
      }
      out.append(grid);
    }
    if (!LEAD.demo && LEAD.account_id) {
      const rebuild = el('button', 'btn', 'Rebuild this lead');
      rebuild.type = 'button';
      const status = el('p', 'meta'); status.setAttribute('role', 'status');
      rebuild.addEventListener('click', () => rebuildCompanyLead(rebuild, status));
      out.append(rebuild, status);
    }
    return out;
  },

  why() {
    const w = LEAD.why_now || {};
    const out = frag(head('Why now', w.trigger || 'No reason generated yet'));

    if (!w.trigger) {
      out.append(starved('a reason to call',
        'Neither an event nor a pain point came through, which means the company '
        + 'profile never loaded. Check TDE and rebuild: there is always a reason to '
        + 'call, even if it is only the pattern for their industry.'));
      return out;
    }

    const c = el('div', 'card accent');
    c.append(el('p', 'lede', w.consequence || ''));

    // Our read, said as a bet rather than a fact, with the confidence the
    // opportunity rating already computed. A rep opening on "there may be
    // something here" has nothing to say. A rep opening on a specific guess
    // gets corrected, and being corrected is the fastest discovery there is.
    if (w.read) {
      const r = el('div', 'dx-read');
      const lab = el('div', 'dx-q-label', 'Our read, not a fact');
      if (w.confidence) {
        const band = w.confidence;
        lab.append(el('span',
          `dx-chip dx-chip--urgency-${band === 'call today' ? 'high' : band === 'worth a call' ? 'medium' : 'low'}`,
          band));
      }
      r.append(lab, el('p', 'dx-q-text', w.read));
      if (w.next) {
        r.append(el('div', 'dx-q-label', 'So do this'), el('p', 'dx-q-text', w.next));
      }
      if ((w.confidence_why || []).length) {
        r.append(el('p', 'meta', `Rated on: ${w.confidence_why.join('; ')}`));
      }
      c.append(r);
    }
    // A pattern is a legitimate reason to call, but it must be SAID as a
    // pattern. Dressing "most MSPs your size" up as "I noticed you" is the
    // fastest way to lose the call.
    if (w.is_pattern) {
      const tag = el('p', 'muted', (w.owner ? w.owner + ' typically owns this. ' : '') + (w.how_to_frame || ''));
      c.append(tag);
      if (w.owner_says) c.append(el('p', 'quote', '"' + w.owner_says + '"'));
    }
    out.append(c);

    // ONE EVENT IS NOT THE WHOLE STORY. The main reason above is a single dated
    // event (often a job posting). Everything else that gives a reason to call
    // now sits here: the other signals on the company, what is coming for its
    // industry (regulation and compliance), and what the company has said it
    // will do. Each is labelled as a fact, a pattern or their own words.
    const more = moreReasons(w);
    out.append(more);

    if (w.cost_questions?.length) {
      out.append(el('h2', '', 'Make them quantify it'));
      const ol = el('ol');
      for (const q of w.cost_questions) ol.append(el('li', '', q));
      out.append(ol);
    }
    if (w.proof_if_asked) {
      out.append(el('h2', '', 'If they ask how you know'));
      const p = el('div', 'card');
      p.append(el('p', '', w.proof_if_asked),
        el('p', 'meta', 'Credible when answered. Creepy when volunteered, so do not lead with it.'));
      out.append(p);
    }
    // The reasons, explained. A tier chip and a bare title told a rep nothing:
    // it named the reason without ever saying why it is one. Each of these
    // carries the description, the evidence and the owner's own words, which is
    // the difference between a label and something you can say out loud.
    const r = w.reasons || {};
    // Thin data on the company is expected. Then the segment leads, and the
    // industry follows: both are real reasons to call, said as patterns.
    const thin = (r.company || []).length < 3;
    const groups = [
      ['Why this company', r.company, 'The most specific tier, so it comes first when we have it.'],
      ['Why their segment', r.subindustry, thin
        ? 'Little is known about the company itself, so lead with this. Say "most companies in your position". Never "I noticed".'
        : 'Say "most companies in your position". Never "I noticed".'],
      ['Why their industry', r.industry, thin
        ? 'A real reason to call when company facts are thin, including the regulation and compliance pressure on the whole industry. Say it as a pattern.'
        : 'Strengthens the case once they engage.'],
    ];
    let any = false;
    for (const [label, list, note] of groups) {
      if (!list || !list.length) continue;
      any = true;
      out.append(section(label, String(list.length)));
      out.append(el('p', 'meta', note));
      const grid = el('div', 'dx-pain-grid');
      for (const p of list) grid.append(painCard(p));
      out.append(grid);
    }
    if (!any && w.supporting?.length) {
      // Older cards, built before reasons existed.
      out.append(section('Corroboration'));
      for (const s of w.supporting) {
        const d = el('div', 'dx-pain dx-pain--industry');
        d.append(el('p', 'dx-pain-title', s.consequence || ''));
        out.append(d);
      }
    }
    return out;
  },

  pain() {
    const out = frag(head('Pain points', 'What actually hurts',
      'This company, in its own right. Segment and industry patterns appear only when we could not find enough about the company itself.'));
    const pain = LEAD.pain || [];
    if (!pain.length) {
      out.append(starved('pain points',
        'The pain agent had nothing to work from. That usually means the company profile came back empty, so check that TDE has ingested this domain.'));
      return out;
    }

    const company = pain.filter(p => p.tier === 'company');
    const sub = pain.filter(p => p.tier === 'subindustry');
    const ind = pain.filter(p => p.tier === 'industry');

    // Company pain is the product. Industry pain is what you fall back on when
    // the product did not work, and showing all three side by side every time
    // let a rep open on "companies like yours" while something specific to THIS
    // company was sitting one group below, unread.
    if (company.length) {
      const g = painGroup('This company', company);
      if (g) out.append(g);
      const thinner = sub.length + ind.length;
      if (thinner) {
        const more = el('details', 'dx-fallback');
        more.append(el('summary', 'meta',
          `${thinner} pattern${thinner === 1 ? '' : 's'} for their segment and industry, if you need them`));
        const inner = el('div');
        const g2 = painGroup('Their segment', sub);
        if (g2) inner.append(g2);
        const g3 = painGroup('Their industry', ind);
        if (g3) inner.append(g3);
        more.append(inner);
        out.append(more);
      }
      return out;
    }

    // No company pain at all. Say so plainly rather than quietly serving a
    // pattern as though it were about them: what a rep says out loud has to
    // change, and only this page can tell them that.
    out.append(starved('pain specific to this company',
      'Nothing was found about this company in its own right, so what follows is the pattern for companies like them. '
      + 'Say "most companies in your position", never "I noticed". If this keeps happening, TDE is thin on this domain.'));
    const g2 = painGroup('Their segment', sub);
    if (g2) out.append(g2);
    const g3 = painGroup('Their industry', ind);
    if (g3) out.append(g3);
    return out;
  },

  strategies() {
    const waiting = awaitingStrategy();
    const list = LEAD.strategies || [];
    const matched = list.length === 1 && list[0].id?.startsWith('icp-');
    const out = matched
      ? frag(head('Strategy', 'Selected from the ICP match', 'Engage prepared this lead using the workflow identified in the vendor heads-up.'))
      : frag(head('Strategies', waiting ? 'Pick your strategy' : 'Five ways in',
          waiting
            ? 'Five ways in, each a different persona paired with a different pain. Choose one and DRiX writes the emails, LinkedIn messages, questions and call material for it. The top rated one is marked.'
            : 'Each is a different persona paired with a different pain. The top rated one drives the questions, the call scripts and the drip. Pick another and DRiX builds those for it.'));
    if (!list.length) {
      out.append(starved('strategies',
        'Strategy intel did not run for this account. Rebuild it to populate them.'));
      return out;
    }
    const activeId = LEAD.chosen_strategy_id || list[0]?.id;

    for (const st of list) {
      const chosen = st.id === activeId;
      const card = el('div', `dx-strat${chosen ? ' dx-strat--chosen' : ''}`);
      card.append(el('p', 'dx-strat-title', st.title || ''));

      // Persona x pain, then the force, then this play's own score. The three
      // anchor spans carry no whitespace between them or the pill splits.
      const anchor = el('div', 'dx-anchor');
      anchor.innerHTML =
        `<span class="dx-anchor-persona">${escHtml(st.target_persona || '')}</span>` +
        `<span class="dx-anchor-x">&times;</span>` +
        `<span class="dx-anchor-pain">${escHtml(st.pain_anchor || '')}</span>`;
      if (st.strategy_force) {
        anchor.append(el('span', `dx-force dx-force--${st.strategy_force}`,
          st.strategy_force.replace(/_/g, ' ')));
      }
      if (st.opportunity && typeof st.opportunity.score === 'number'
          && st.opportunity.band !== 'not yet assessed') {
        const band = st.opportunity.band;
        const chip = el('span',
          `dx-play-score dx-play-score--${band === 'call today' ? 'now' : band === 'worth a call' ? 'mid' : 'low'}`,
          `${st.opportunity.score} · ${band}`);
        chip.title = (st.opportunity.why || []).join('\n');
        anchor.append(chip);
      }
      card.append(anchor);
      // SDR builds: which product of the line this strategy leads with.
      if (st.product) card.append(el('p', 'dx-strat-product', `Leads with ${st.product}`));

      if (st.explanation) card.append(el('p', 'dx-strat-explain', st.explanation));

      // Two ways in, on the play rather than on the account, because the
      // pairing changes with the play: a talent angle pairs the security lead
      // with whoever owns hiring, a fraud angle with risk or retail.
      //
      // Neither is a fallback and neither is a messenger. Both are pitched
      // directly, on their own stake, so that when they talk to each other they
      // are already pointing the same way and each hardens the other. A rep who
      // reads this as "try the other one instead", or as "get them to sell it
      // for me", has thrown away the reason it is here.
      const ways = st.ways_in || {};
      if (ways.primary?.title || ways.secondary?.title) {
        card.append(section('Two ways in'));
        const wrap = el('div', 'ways');

        const door = (w, role, note) => {
          const d = el('div', `way way--${role}`);
          const top = el('div', 'row-wrap');
          // Both are "work", deliberately. Labelling one as the target and the
          // other as a route makes the second read as a means to an end.
          // Same words as the role bar, so the two controls describe the same
          // thing. "Work" and "And work" said what to do without saying which
          // door it was.
          top.append(el('span', `way-role way-role--${role}`,
            role === 'primary' ? 'Primary' : 'Secondary'));
          top.append(el('strong', 'way-title', w.title));
          d.append(top);
          if (w.why) d.append(el('p', '', w.why));
          // The play names a role the anchored pain does not, so we have their
          // title and nothing else. Say that, rather than showing a blank card
          // or lending them someone else's words.
          if (w.unresearched) {
            d.append(el('p', 'meta',
              'This play names them, but the pain research did not, so we have no read on what '
              + 'they personally care about here. Ask rather than assume.'));
          }
          if (w.says) {
            const q = el('blockquote', 'said');
            q.append(el('p', '', `"${w.says}"`));
            d.append(q);
          }
          const chips = el('div', 'row-wrap');
          if (w.pull) chips.append(el('span', 'dx-chip', `moved by ${w.pull}`));
          if (w.inertia) chips.append(el('span', 'dx-chip', `held by ${w.inertia}`));
          if (chips.children.length) d.append(chips);
          if (note) d.append(el('p', 'meta', note));
          return d;
        };

        if (ways.primary?.title) wrap.append(door(ways.primary, 'primary', null));
        if (ways.secondary?.title) wrap.append(door(ways.secondary, 'secondary', ways.secondary.goal));
        card.append(wrap);

        if (!ways.secondary?.title && ways.one_door_because) {
          // Two different failures used to render as the same sentence: the
          // pain naming nobody else, and us failing to work out which pain this
          // play came from. The first is a fact about the company. The second
          // is a gap in our matching, and telling a rep it is the company's
          // fact is a lie with their name on it.
          card.append(el('p', 'meta', `Only one way in on this play. ${ways.one_door_because}`));
        }
      }

      const grid = el('div', 'dx-grid4');
      for (const [label, text] of [
        ['Customer pain', st.customer_pain],
        ['You bring', st.sender_contribution],
        ['Solution delivers', st.solution_contribution],
        ['First step', st.first_step],
      ]) {
        if (!text) continue;
        const cell = el('div', 'dx-cell');
        cell.append(el('div', 'dx-cell-label', label), el('div', 'dx-cell-text', text));
        grid.append(cell);
      }
      if (grid.children.length) card.append(grid);

      if (typeof st.confidence === 'number') {
        const conf = el('div', 'dx-conf');
        conf.append(el('span', 'dx-conf-label', `Confidence ${st.confidence}`));
        const track = el('span', 'dx-conf-track');
        const fill = el('span', 'dx-conf-fill');
        fill.style.width = `${Math.max(0, Math.min(100, st.confidence))}%`;
        track.append(fill);
        conf.append(track);
        card.append(conf);
      }

      // Switching the play. The questions, call scripts and drip all hang off
      // ONE strategy, so choosing a different one means building them for that
      // strategy, usually for the first time.
      const row = el('div', 'row-inline row-wrap');
      if (waiting) {
        // Nothing is written yet, so every play gets a Choose button; the top
        // rated one is only marked.
        const b = el('button', 'btn btn-primary', 'Choose this strategy');
        b.type = 'button';
        b.addEventListener('click', () => buildStrategy(st, b, row));
        row.append(b);
        if (chosen) row.append(el('span', 'dx-chip', 'Top rated'));
      } else if (chosen) {
        row.append(el('span', 'dx-chip', 'Driving the questions, calls and drip'));
      } else {
        const b = el('button', 'btn btn-primary', st.built ? 'Switch to this play' : 'Build this play');
        b.type = 'button';
        b.addEventListener('click', () => buildStrategy(st, b, row));
        row.append(b);
        if (!st.built) {
          row.append(el('span', 'meta', 'Questions, call scripts and the drip have not been written for this one yet.'));
        }
      }
      row.append(discussButton('strategy', st.id, 'Discuss this strategy'));
      card.append(row);
      out.append(card);
    }
    return out;
  },

  people() {
    const out = frag(head('Who you know', 'Relationships at this account',
      'Who you are meeting, and who else you know here. The warmest contact is usually not the person to sell to, so DRiX says which one to go after and what the others are for.'));

    const plan = LEAD.relationship_plan;
    const rels = LEAD.relationships || [];

    // ── THE RECOMMENDATION ────────────────────────────────────────────────
    if (plan && plan.target) {
      out.append(section('Go after'));
      const t = el('div', 'dx-pain dx-pain--company');
      t.append(el('p', 'dx-pain-title',
        [plan.target.person_name, plan.target.role].filter(Boolean).join(' · ')));
      if ((plan.target.why || []).length) {
        const c = el('div', 'dx-chips');
        for (const w of plan.target.why) c.append(el('span', 'dx-chip', w));
        t.append(c);
      }
      out.append(t);

      if ((plan.leverage || []).length) {
        out.append(section('Use, do not sell to', String(plan.leverage.length)));
        const grid = el('div', 'dx-pain-grid');
        for (const l of plan.leverage) {
          const card = el('div', 'dx-pain dx-pain--industry');
          card.append(el('p', 'dx-pain-title',
            [l.person_name, l.role].filter(Boolean).join(' · ')));
          card.append(el('p', 'dx-pain-desc', l.use_for));
          grid.append(card);
        }
        out.append(grid);
      }

      // The judgement half, on demand, because it costs a model call and the
      // ranking above is trustworthy without one.
      const adviceBox = el('div');
      const ask = el('button', 'btn', 'How should I use them?');
      ask.type = 'button';
      ask.addEventListener('click', async () => {
        ask.disabled = true; ask.textContent = 'Thinking...';
        try {
          const r = await fetch('/api/sdr/relationship/advise', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ account_id: LEAD.account_id }),
          });
          const d = await r.json();
          if (!r.ok) throw new Error(d.error || r.statusText);
          adviceBox.replaceChildren();
          if (d.advice && d.advice.approach) adviceBox.append(el('p', 'dx-q-tone', d.advice.approach));
          for (const a of ((d.advice && d.advice.asks) || [])) {
            const c = el('div', 'dx-cell');
            c.append(el('div', 'dx-cell-label', a.person || ''), el('div', 'dx-cell-text', a.ask || ''));
            adviceBox.append(c);
          }
          if (!d.advice) adviceBox.append(el('p', 'meta', 'No advice came back. The model may not be configured.'));
          ask.textContent = 'Ask again';
          ask.disabled = false;
        } catch (e) {
          ask.disabled = false; ask.textContent = 'How should I use them?';
          const p = el('p', 'meta warn', e.message);
          adviceBox.append(p);
        }
      });
      const row = el('div', 'row-inline');
      row.append(ask);
      out.append(row, adviceBox);
    }

    // ── RECORDING THEM ────────────────────────────────────────────────────
    out.append(section('Add someone'));
    const form = el('div', 'dx-q');

    const kind = el('select', 'dx-select');
    for (const pair of [['known', 'I know them here'], ['meeting', 'I am meeting them']]) {
      const o = el('option', '', pair[1]); o.value = pair[0]; kind.append(o);
    }

    const nameI = el('input', 'dx-input');
    nameI.type = 'text'; nameI.placeholder = 'Name (optional)';
    const roleI = el('input', 'dx-input');
    roleI.type = 'text'; roleI.placeholder = 'Role, for example CEO or IT Director';

    const strengthS = el('select', 'dx-select');
    const none = el('option', '', 'How well do you know them?'); none.value = ''; strengthS.append(none);
    for (const o of (LEAD.strength_options || [])) {
      const opt = el('option', '', o.label); opt.value = o.id; strengthS.append(opt);
    }

    const save = el('button', 'btn btn-primary', 'Add');
    save.type = 'button';
    const err = el('p', 'meta');
    save.addEventListener('click', async () => {
      if (!nameI.value.trim() && !roleI.value.trim()) {
        err.classList.add('warn');
        err.textContent = 'A name or a role, at least one.';
        return;
      }
      save.disabled = true; save.textContent = 'Adding...';
      try {
        const r = await fetch('/api/sdr/relationship', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            account_id: LEAD.account_id, kind: kind.value,
            person_name: nameI.value.trim(), role: roleI.value.trim(),
            strength: strengthS.value || null,
          }),
        });
        if (!r.ok) throw new Error((await r.json()).error || r.statusText);
        location.reload();
      } catch (e) {
        save.disabled = false; save.textContent = 'Add';
        err.classList.add('warn'); err.textContent = e.message;
      }
    });

    form.append(el('div', 'dx-q-label', 'Who'), kind);
    const r1 = el('div', 'row-inline row-wrap'); r1.append(nameI, roleI);
    const r2 = el('div', 'row-inline row-wrap'); r2.append(strengthS, save);
    form.append(r1, r2, err);
    out.append(form);

    // ── WHAT IS ALREADY RECORDED ──────────────────────────────────────────
    if (rels.length) {
      out.append(section('Recorded', String(rels.length)));
      const grid = el('div', 'dx-pain-grid');
      for (const r of rels) {
        const card = el('div', 'dx-pain dx-pain--' + (r.kind === 'meeting' ? 'company' : 'subindustry'));
        card.append(el('p', 'dx-pain-title',
          [r.person_name, r.role].filter(Boolean).join(' · ')));
        const chips = el('div', 'dx-chips');
        chips.append(el('span', 'dx-chip', r.kind === 'meeting' ? 'meeting them' : 'you know them'));
        if (r.strength) chips.append(el('span', 'dx-chip dx-chip--plain', String(r.strength).replace(/_/g, ' ')));
        card.append(chips);
        grid.append(card);
      }
      out.append(grid);
    } else {
      out.append(starved('relationships recorded here',
        'Add anyone you know at this company. A CEO you have met is not a target, it is air cover, and DRiX will say so.'));
    }
    return out;
  },

  deals() {
    const out = frag(head('Opportunities', 'What came of it',
      'Open a play when it becomes real, and record how it ended. This is the only thing that tells DRiX which plays are any good.'));

    const opps = LEAD.opportunities || [];
    const openOnes = opps.filter(o => !o.outcome);
    const closed = opps.filter(o => o.outcome);

    // Opening one. The play is the point: an outcome with no play attached
    // teaches nothing.
    const opener = el('div', 'node');
    opener.append(el('div', 'coord', 'open'));
    opener.append(el('h3', '', 'Open an opportunity'));
    opener.append(el('p', 'meta', 'Pick the play you are running. It is recorded with the persona, pain and score it was opened on, so a later rebuild cannot rewrite why it was won.'));
    const pick = el('select', 'dx-select');
    for (const st of (LEAD.strategies || [])) {
      const o = el('option', '', `${st.title}${st.opportunity ? ` (${st.opportunity.score})` : ''}`);
      o.value = st.id;
      pick.append(o);
    }
    const openBtn = el('button', 'btn', 'Open it');
    openBtn.type = 'button';
    openBtn.addEventListener('click', async () => {
      openBtn.disabled = true;
      openBtn.textContent = 'Opening...';
      try {
        const r = await fetch('/api/sdr/opportunity', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account_id: LEAD.account_id, strategy_id: pick.value }),
        });
        if (!r.ok) throw new Error((await r.json()).error || r.statusText);
        location.reload();
      } catch (e) {
        openBtn.disabled = false;
        openBtn.textContent = 'Open it';
        opener.append(el('p', 'meta warn', `Could not open it: ${e.message}`));
      }
    });
    if ((LEAD.strategies || []).length) {
      const row = el('div', 'row-inline');
      row.append(pick, openBtn);
      opener.append(row);
    } else {
      opener.append(starved('strategies', 'No plays on this account yet, so there is nothing to open an opportunity against.'));
    }

    const sp = el('div', 'spine swap-in');
    sp.append(opener);

    for (const o of openOnes) sp.append(closeCard(o));

    for (const o of closed) {
      const n = el('div', 'node');
      n.append(el('div', 'coord', 'closed'));
      n.append(el('h3', '', o.strategy_title || 'Untitled play'));
      const tags = el('div');
      tags.append(el('span', `chip ${o.outcome === 'won' ? 'hot' : ''}`, o.outcome.replace(/_/g, ' ')));
      if (o.competitor) tags.append(el('span', 'chip', `lost to ${o.competitor}`));
      if (o.stage_reached) tags.append(el('span', 'chip', `reached ${o.stage_reached.replace(/_/g, ' ')}`));
      if (o.target_persona) tags.append(el('span', 'chip', o.target_persona));
      n.append(tags);
      sp.append(n);
    }

    out.append(sp);
    return out;
  },

  questions() {
    const active = (LEAD.strategies || []).find(x => x.id === LEAD.chosen_strategy_id);
    const out = frag(head('Questions', 'Discovery blocks',
      active ? `Written for: ${active.title}` : 'Ask, then look at the branch they gave you.'));
    const T = trackData();
    const sw = roleSwitcher(); if (sw) out.append(sw);
    if (!(T.questions || []).length) {
      out.append(starved('discovery questions',
        'Discovery intel did not run for this play. Open Strategies and build the one you want.'));
      return out;
    }
    for (const q of T.questions) {
      const card = el('div', 'dx-q');
      if (q.stage) card.append(el('div', 'dx-q-stage', q.stage));
      card.append(el('p', 'dx-q-ask', q.question || ''));
      if (q.purpose) {
        card.append(el('div', 'dx-q-label', 'Purpose, why ask this'), el('p', 'dx-q-text', q.purpose));
      }
      if (q.pain_it_targets) {
        card.append(el('div', 'dx-q-label', 'Pain it targets'), el('p', 'dx-q-text', q.pain_it_targets));
      }
      if (q.tone_guidance) card.append(el('p', 'dx-q-tone', q.tone_guidance));

      // Positive left, pivot and unexpected right. A rep glances left for "this
      // is going well" and right for "recover"; interleaving them costs seconds
      // a live call does not have.
      const branches = el('div', 'dx-branches');
      const left = el('div');
      const right = el('div');
      // What THEY say stays verbatim: it is an example of their words, and a rep
      // recognises the moment by hearing it. What the REP says back is points,
      // for the same reason the objection counters are: you cannot read a
      // sentence and speak at the same time.
      const branch = (kind, label, said, replyLabel, reply, points) => {
        const d = el('div', `dx-branch dx-branch--${kind}`);
        d.append(el('div', 'dx-branch-label', label));
        if (said) d.append(el('p', 'dx-branch-said', `"${said}"`));
        const pts = (points && points.length) ? points : (reply ? [reply] : []);
        if (pts.length) {
          d.append(el('div', 'dx-branch-replylabel', replyLabel));
          d.append(pointList(pts, 'dx-points--tight'));
        }
        return d;
      };
      for (const r of (q.positive_responses || [])) {
        left.append(branch('positive', 'If they say (positive)', r.they_say || r, 'Next', r.you_say || '', r.you_say_points));
      }
      for (const r of (q.negative_responses || [])) {
        right.append(branch('pivot', 'If they say (pivot to recover)', r.they_say || r, 'Pivot', r.you_say || '', r.you_say_points));
      }
      for (const r of (q.unexpected_responses || [])) {
        right.append(branch('unexpected', 'If they say something unexpected', r.they_say || r, 'Pivot', r.you_say || '', r.you_say_points));
      }
      if (left.children.length) branches.append(left);
      if (right.children.length) branches.append(right);
      if (branches.children.length) card.append(branches);
      // One press from the question itself, carrying the pain it targets.
      card.append(discussButton('question', q.question, 'Discuss this question'));
      out.append(card);
    }
    return out;
  },

  // ─── WHERE THEY SAID THEY ARE GOING ────────────────────────────────────────
  //
  // Pain is backward looking. This is forward looking, and it is the safer
  // thing to open on: quoting what a company said on its own earnings call
  // presumes nothing about them, where telling a CTO about their own
  // environment presumes everything.
  //
  // Every statement carries the sentence that said it, because a rep is going
  // to repeat this to someone who was in the room when it was written.
  direction() {
    const d = LEAD.direction || {};
    const out = frag(head('Direction', 'What they said they will do next',
      'Their own public words about their own plans. Safe to quote, because they said it.'));

    const co = d.company || {};
    const ind = d.industry || [];
    // An error reading their documents is not the company saying nothing, and
    // the raw error used to sit exactly where their words belong.
    const unread = co.failed
      ? 'We could not read their documents this time (an error on our side, not the company saying nothing). Rebuild the lead to try again.'
      : null;

    // When nothing public was found, guidance for the sector written from general knowledge. It is
    // labelled as that, because it is not a filing and not a finding about this company.
    const sectorRead = () => {
      const f = d.fallback;
      if (!f || !(f.themes || []).length) return null;
      const box = frag(section('Our read on their sector', String(f.themes.length)));
      box.append(el('p', 'meta',
        'Not from a filing, and not about them. This is general knowledge of companies like them, so check it before you quote it, and ask rather than assert.'));
      for (const t of f.themes) {
        const card = el('div', 'dx-pain dx-pain--industry');
        const top = el('div', 'row-wrap');
        if (t.level) top.append(el('span', 'dx-chip', t.level));
        if (t.timeframe) top.append(el('span', 'dx-chip', t.timeframe));
        card.append(top);
        card.append(el('p', 'dx-pain-title', t.what || ''));
        if (t.why_it_matters) card.append(el('p', 'meta', t.why_it_matters));
        if (t.how_to_raise_it) {
          const ask = el('div', 'said');
          ask.append(el('p', '', t.how_to_raise_it));
          card.append(ask);
        }
        box.append(card);
      }
      return box;
    };

    if (!d.found) {
      // "Nothing found" and "never looked" are different claims and used to
      // render identically. Say which one this is.
      out.append(starved('stated direction',
        unread || d.note || (d.searched === false
          ? 'Public filings have not been searched for this account yet.'
          : 'Nothing found. Rebuild the lead to look again.')));
      const sr = sectorRead(); if (sr) out.append(sr);
      return out;
    }

    if (co.summary) {
      const s = el('div', 'about');
      s.append(el('p', '', co.summary));
      out.append(s);
    }

    // ── What THEY said ──────────────────────────────────────────────────────
    // The strongest tier, and the only one a rep may quote back, so it goes
    // first and the empty case is called out rather than silently skipped.
    if ((co.statements || []).length) {
      out.append(section('What they have said', String(co.statements.length)));
      out.append(el('p', 'meta', 'Public and on the record. Safe to quote back, because they said it.'));
    } else {
      out.append(section('What they have said'));
      out.append(el('p', 'meta', unread || co.note
        || 'Nothing public from the company itself, which is normal for a private company.'));
    }
    for (const st of (co.statements || [])) {
      const card = el('div', 'dx-pain');
      const top = el('div', 'row-wrap');
      top.append(el('span', 'dx-chip', String(st.kind || '').replace(/_/g, ' ')));
      if (st.timeframe) top.append(el('span', 'dx-chip', st.timeframe));
      card.append(top);
      card.append(el('p', 'dx-pain-title', st.what || ''));

      // The quote is the whole point. Marked as theirs so a rep can see at a
      // glance which words are safe to say back.
      if (st.quote) {
        const q = el('blockquote', 'said');
        q.append(el('p', '', `"${st.quote}"`));
        card.append(q);
      }
      if (st.why_a_seller_cares) card.append(el('p', 'meta', st.why_a_seller_cares));
      out.append(card);
    }

    // ── What is coming for their segment ────────────────────────────────────
    // A pattern, never a finding about them. They may already be prepared, or
    // exempt, so each one carries the words that name it and ASK rather than
    // assert. That framing is the difference between a safe opener and being
    // corrected by someone who handled it last year.
    if (ind.length) {
      out.append(section('Coming for their industry', String(ind.length)));
      out.append(el('p', 'meta',
        'Not a finding about them. They may already be ready for it, so name it and ask. Never imply a gap.'));
      for (const c of ind) {
        const card = el('div', 'dx-pain dx-pain--industry');
        const top = el('div', 'row-wrap');
        if (c.effective) top.append(el('span', 'dx-chip', c.effective));
        if (c.jurisdiction) top.append(el('span', 'dx-chip', c.jurisdiction));
        card.append(top);
        card.append(el('p', 'dx-pain-title', c.what || ''));
        if (c.who_it_applies_to) card.append(el('p', 'meta', `Applies to: ${c.who_it_applies_to}`));
        if (c.how_to_raise_it) {
          const ask = el('div', 'said');
          ask.append(el('p', '', c.how_to_raise_it));
          card.append(ask);
        }
        if (c.url) card.append(researchLink(c.url, c.source || 'source'));
        out.append(card);
      }
    } else {
      const sr = sectorRead(); if (sr) out.append(sr);
    }

    if ((co.sources || []).length) {
      out.append(section('Where this came from'));
      const ul = el('ul');
      for (const src of co.sources) {
        const li = el('li');
        li.append(researchLink(src.url, `${src.kind || 'document'}${src.year ? ` ${src.year}` : ''}`));
        ul.append(li);
      }
      out.append(ul);
    }
    return out;
  },

  call() {
    const T = trackData();
    // A track stores calls[]; the top-level cadence exposes the first one as
    // `call` for the page. Read whichever this track has.
    const c = (activeRole ? (T.calls || [])[0] : LEAD.call) || {};
    const out = frag(head('Call sprint', 'When they pick up'));
    // AFTER the fragment exists. This line sat above the declaration and threw
    // ReferenceError on every render, so the panel drew nothing at all and the
    // nav appeared dead when a rep clicked Call sprint.
    const swc = roleSwitcher(); if (swc) out.append(swc);

    // The pitch has no card to hang off, so it sits where a rep is already
    // rehearsing what they will say out loud.
    const pitchRow = el('div', 'row-inline');
    pitchRow.append(discussButton('pitch', 'pitch', 'Discuss your pitch'));
    out.append(pitchRow);
    // Beats, not a script.
    //
    // This panel used to open with the exact words to say. A read script is
    // audible: the pacing goes flat, the rep tracks their place on the page
    // instead of listening, and the prospect hears all of it. It also breaks
    // the moment the prospect interrupts, which is the normal case.
    //
    // So the rep gets what to GET ACROSS and the phrases worth keeping, and
    // says it in their own words. The word for word version is still here, at
    // the bottom, labelled as a reference rather than a line to perform.
    const beats = c.beats || [];
    if (beats.length) {
      if ((c.must_land || []).length) {
        const ml = el('div', 'must-land');
        ml.append(el('h3', '', (c.must_land.length > 1 ? 'If nothing else lands, these do' : 'If nothing else lands, this does')));
        ml.append(pointList(c.must_land));
        out.append(ml);
      }

      out.append(el('h2', '', 'What to get across'));
      out.append(el('p', 'meta', 'In your own words. The order is deliberate, the wording is yours.'));

      let n = 0;
      for (const b of beats) {
        n += 1;
        const card = el('div', 'beat');
        const top = el('div', 'beat-head');
        top.append(el('span', 'beat-n', String(n)));
        top.append(el('span', 'beat-what', b.beat || ''));
        card.append(top);
        if (b.why) card.append(el('p', 'meta', b.why));

        // The customer's own language, and the terms worth getting right.
        if ((b.key_phrases || []).length) {
          const row = el('div', 'phrases');
          for (const k of b.key_phrases) row.append(el('span', 'phrase', k));
          card.append(row);
        }

        // A claim is the one thing said word for word. Improvising near a proof
        // point is how a rep over-claims, and on this account the QC already
        // caught one doing exactly that.
        if (b.exact_words) {
          const ex = el('div', 'exact');
          ex.append(el('span', 'exact-tag', 'say this part exactly'));
          ex.append(el('p', 'speak', b.exact_words));
          card.append(ex);
        }
        out.append(card);
      }

      if ((c.avoid || []).length) {
        const av = el('div', 'avoid');
        av.append(el('h3', '', 'Do not say'));
        av.append(pointList(c.avoid));
        out.append(av);
      }
    }

    // The verbatim version, last, and framed for what it is.
    if (c.opener) {
      // Declared HERE, where it is used. It used to be declared at the top of
      // the panel, forty lines before its first use, which read as dead and
      // was deleted as dead while fixing an unrelated fault in this function.
      const opener = el('div', 'card');
      out.append(el('h2', '', beats.length ? 'One way it could sound' : 'The opener'));
      if (beats.length) {
        out.append(el('p', 'meta',
          'A reference, not a line to read. Reading is audible, and this breaks the '
          + 'moment they interrupt. Use it to hear what hitting the beats sounds like, then say it your way.'));
      }
      opener.append(el('p', 'speak', c.opener));
      if (c.tone) opener.append(el('p', 'tone', c.tone));
      opener.append(copyButton(() => c.opener || ''));
      out.append(opener);
    }

    out.append(el('h2', '', 'If it goes to voicemail'));
    const vm = el('div', 'card');
    vm.append(el('p', 'speak', c.voicemail || ''), copyButton(() => c.voicemail || ''));
    out.append(vm);

    if (c.attempt_two) {
      out.append(el('h2', '', `Attempt two · ${c.attempt_two.when || ''}`));
      const a2 = el('div', 'card');
      a2.append(el('p', '', c.attempt_two.approach || ''));
      out.append(a2);
    }
    const callTouch = allTouches().find(t => t.kind === 'call');
    if (callTouch && !LEAD.demo) {
      const bit = el('div', 'card');
      bit.append(el('strong', '', 'They agreed to meet on the call?'));
      bit.append(el('p', 'meta', 'Log it and Engage writes the rep prep and the vendor brief around what landed.'));
      bit.append(respondedButton(callTouch));
      out.append(bit);
    }
    return out;
  },

  objections() {
    const out = frag(head('Objections', 'What they say, what you say back',
      'Ranked by how often each comes up for this role. Untested lines are marked.'));
    if (!(LEAD.objections || []).length) {
      out.append(starved('objections',
        'The card has not predicted any yet. Anything a rep types into Push Back becomes one.'));
      return out;
    }
    for (const o of (LEAD.objections || [])) {
      const d = el('div', 'dx-q');
      d.append(el('p', 'dx-q-ask', `"${o.canonical || ''}"`));
      // What they said is rarely why they said it. Naming the real reason is
      // the difference between answering the sentence and answering the person.
      if (o.really_means) {
        d.append(el('div', 'dx-q-label', 'What that usually means'),
          el('p', 'dx-q-text', o.really_means));
      }
      // Bullets, not a script. A rep glances at these with a prospect on the
      // line and says it in their own words; nobody reads a paragraph out loud,
      // and thirty reps reciting the same sentence is its own tell.
      const points = o.counter_points || (o.counter ? [o.counter] : []);
      if (points.length) {
        d.append(el('div', 'dx-q-label', 'Have these ready'));
        d.append(pointList(points));
      }
      if (o.then_ask) {
        d.append(el('div', 'dx-q-label', 'Then ask'), el('p', 'dx-q-text', o.then_ask));
      }
      // Knowing when to stop is part of handling it. A rep who argues does not
      // get called back; one who loses gracefully does.
      const holdPoints = o.if_they_hold_points || (o.if_they_hold ? [o.if_they_hold] : []);
      if (holdPoints.length) {
        d.append(el('div', 'dx-q-label', 'If they hold'));
        d.append(pointList(holdPoints));
      }

      const stats = el('div', 'dx-chips');
      const s = o.counter_stats || {};
      // An untested line says so. A confidence number over four calls is not a
      // confidence number, and dressing it up is how a rep stops trusting all
      // of them.
      if (o.unproven || !s.trusted) {
        stats.append(el('span', 'dx-chip dx-chip--urgency-medium',
          `untested · ${s.trials || 0} calls`));
      } else {
        stats.append(el('span', 'dx-chip dx-chip--urgency-low',
          `${Math.round((s.confidence || 0) * 100)}% over ${s.trials} calls`));
      }
      if (o.heard_here) stats.append(el('span', 'dx-chip dx-chip--urgency-high', 'heard at this account'));
      if (s.served_as === 'challenger') stats.append(el('span', 'dx-chip', 'being tested'));
      d.append(stats);
      // The drill that matters most: the objection that actually kills deals.
      d.append(discussButton('objection', o.canonical, 'Discuss this objection'));
      out.append(d);
    }
    return out;
  },

  drip() {
    const T = trackData();
    const src = T.drip_source || 'none';
    const out = frag(head('Drip', 'The five emails',
      src === 'drix-mail'
        ? 'Written by DRiX Mail: one accumulating case across five emails, every claim traced to something we actually found. Shown so the call and the emails agree.'
        : 'Shown so the call and the emails agree.'));
    // Say which engine wrote these. The fallback writer has neither the
    // continuity rule nor the grounding gate, so a rep should know before they
    // send five emails that could have been sent to anyone.
    if (src.includes('top-up')) {
      out.append(el('p', 'meta',
        'The writer was cut off part way through, so the emails it did not reach were written in a '
        + 'second pass that was shown the ones that already existed. They still build on each other. '
        + 'Read them in order before sending.'));
    }
    if (T.drip_complete === false) {
      out.append(starved('part of the drip',
        'Fewer than five emails came back and the second pass did not recover the rest. Rebuild this lead before you use the sequence.'));
    }
    // What the continuity and grounding checks caught. Advisory, because a
    // flagged drip a rep can read and fix beats no drip, but never hidden.
    const swd = roleSwitcher(); if (swd) out.append(swd);
    for (const w of (T.drip_warnings || [])) out.append(el('p', 'li-warn', w));
    if (src.startsWith('fallback')) {
      out.append(starved('the email engine',
        'DRiX Mail could not be reached, so these came from the local fallback writer. It does not enforce '
        + 'that the five build on each other, and it has no grounding gate, so expect them to read generic. '
        + 'Set MAIL_API_KEY and rebuild.'));
    }
    if (LEAD.drip_confidence_note) out.append(el('p', 'meta', LEAD.drip_confidence_note));
    if (!(T.drip || []).length) {
      out.append(starved('emails',
        'No emails came back at all. DRiX Mail did not answer and the fallback writer was cut off before it '
        + 'reached the drip, which is the last thing it writes. Rebuild this lead.'));
      return out;
    }
    // Shown open, in full, as paragraphs.
    //
    // These were collapsed <details>, so the panel showed five run-on summary
    // lines and nothing else: "Day 1Your fraud warning caught my eyeInitial
    // Outreach". The emails behind them were 100 to 150 words each, quoting the
    // company's own site and building on one another, and not one word of that
    // was on screen. It read as bullet points because every body was hidden
    // behind a disclosure triangle nobody was going to click.
    //
    // A rep reads this panel to decide whether to send it. You cannot judge an
    // email you cannot see, so the email IS the panel now, and the sequence
    // reads top to bottom the way the prospect will receive it.
    const sp = el('div', 'spine swap-in');
    for (const e of (T.drip || [])) {
      const wrap = el('div', 'node');
      wrap.append(el('div', 'coord', e.send_day || `Day ${e.step}`));

      const card = el('article', 'email');
      const top = el('div', 'email-head');
      top.append(el('span', 'day', e.send_day || `Day ${e.step}`));
      if (e.label) top.append(el('span', 'lbl', e.label));
      card.append(top);

      // The subject is the half that decides whether the other half is ever
      // read, so it is a heading, not a fragment of a run-on summary line.
      card.append(el('h3', 'subj', e.subject || '(no subject)'));

      // Paragraphs, not one <pre> slab. The writer puts real breaks between the
      // greeting, the case and the ask, and a monospace block threw them away.
      const body = el('div', 'email-body');
      for (const para of String(e.body || '').split(/\n{2,}/)) {
        const t = para.trim();
        if (!t) continue;
        const node = el('p');
        const bits = t.split(/\n/);
        bits.forEach((line, i) => {
          node.append(document.createTextNode(line));
          if (i < bits.length - 1) node.append(document.createElement('br'));
        });
        body.append(node);
      }
      card.append(body);

      // Why this email exists and what follows it. For the rep, never for the
      // prospect, so it sits under the email and is styled to look different.
      const notes = el('div', 'email-notes');
      if (e.purpose) notes.append(el('p', 'meta', `Why this one: ${e.purpose}`));
      if (e.builds_on) notes.append(el('p', 'meta', `Builds on: ${e.builds_on}`));
      if (e.if_no_response) notes.append(el('p', 'meta', `If no response: ${e.if_no_response}`));
      notes.append(copyButton(() => `${e.subject}\n\n${e.body}`));
      notes.append(respondedButton({ kind: 'email', step: e.step || null, day: e.send_day || null, label: `Email ${e.step || ''}: ${e.subject || ''}`, subject: e.subject || '', body: e.body || '' }));
      card.append(notes);

      wrap.append(card);
      sp.append(wrap);
    }
    out.append(sp);

    // The page the drip links to. It has been generated on every build since
    // the drip existed and was never shown anywhere, so "where is the landing
    // page" was a fair question with a bad answer. Three honest states:
    // published with a link, generated but unpublished, or not generated.
    const lp = LEAD.landing;
    out.append(section('The page the emails link to'));
    const land = el('div', 'card');
    if (lp?.url) {
      land.append(el('strong', '', lp.headline || 'Landing page'));
      const a = el('a', '', lp.url);
      a.href = lp.url; a.target = '_blank'; a.rel = 'noopener';
      land.append(a);
      land.append(el('p', 'meta', 'Live. The emails carry this link as a postscript, and visits are tracked against this account.'));
      land.append(copyButton(() => lp.url));
    } else if (lp?.headline) {
      land.append(el('strong', '', lp.headline));
      land.append(el('p', 'meta', 'Written and stored, but not published: this territory has no page host configured, so there is no public URL to give it. Set page_host on the territory and rebuild to publish.'));
    } else {
      land.append(el('strong', '', 'No landing page yet'));
      land.append(el('p', 'meta', 'The landing generation did not produce a usable page on the last build. It never fails the build; rebuild to try again.'));
    }
    out.append(land);
    return out;
  },

  // LinkedIn sits beside the email drip, not underneath it. Both are trying to
  // do the same job, get the meeting, so a rep picks email, LinkedIn, or both.
  // It used to render "the touches between the emails", which framed LinkedIn
  // as support for the email sequence rather than an alternative to it.
  linkedin() {
    const T = trackData();
    const drip = (activeRole ? { messages: T.linkedin || [] } : LEAD.linkedin_drip) || null;
    // Standalone when it was written that way, or when LinkedIn only was asked for
    // and nothing has been written yet (so the heading never promises three).
    const solo = Boolean((drip && drip.mode === 'standalone') || (LEAD.requested && LEAD.requested.linkedin_solo));
    const out = frag(solo
      ? head('LinkedIn', 'Four direct messages, every one asking for the call',
        'Written to be used on their own, instead of the email campaign, so this person hears one consistent story from you.')
      : head('LinkedIn', 'Three LinkedIn DMs to support the email drip',
        'Each one follows an email (1, 3 and 5) and picks up what it said, so both channels tell the same story. Doing LinkedIn without the emails? Use LinkedIn only, in the same list, for four direct messages.'));

    const swl = roleSwitcher(); if (swl) out.append(swl);
    const panel = el('div', 'li-drip');
    out.append(panel);

    if (drip && (drip.messages || []).length) {
      renderLinkedIn(panel, drip);
      const again = el('button', 'btn', 'Write them again');
      again.type = 'button';
      const status = el('p', 'meta'); status.setAttribute('role', 'status');
      again.addEventListener('click', () => runLinkedIn(again, panel, status));
      panel.append(again, status);
      return out;
    }

    if (LEAD.demo || !LEAD.account_id) {
      panel.append(el('p', '', SHARED ? 'The LinkedIn messages have not been written for this company yet.'
        : 'The LinkedIn sequence is written from this account’s own research, so it is not available on a demo lead.'));
      return out;
    }

    const go = el('button', 'btn btn-primary', 'Write the LinkedIn messages');
    go.type = 'button';
    const status = el('p', 'meta'); status.setAttribute('role', 'status');
    const role = (LEAD.contact && LEAD.contact.title) || null;
    panel.append(el('p', '', role
      ? `Written for ${role}, the role on this account.`
      : 'No role is recorded on this account, so these are written to a senior decision maker.'));
    go.addEventListener('click', () => runLinkedIn(go, panel, status));
    panel.append(go, status);
    return out;
  },

  // The whole sequence on one canvas: a lane per channel, a column per day, each
  // touch numbered in the order it goes out. Read-only. A touch opens the panel
  // that holds its words. Drawn from LEAD.timeline (cadence.weave), which is the
  // primary role's sequence: role tracks do not carry a timeline.
  flow() {
    const LANES = [
      { id: 'email', label: 'Email', panel: 'drip' },
      { id: 'linkedin', label: 'LinkedIn', panel: 'linkedin' },
      { id: 'call', label: 'Call', panel: 'call' },
    ];
    const touches = (LEAD.timeline || [])
      .filter(t => t && LANES.some(l => l.id === t.channel) && Number.isFinite(t.day) && t.day < 999)
      .map((t, i) => ({ ...t, n: i + 1 }));
    const out = frag(head('Sequence map', 'Every touch, in order',
      'Email, LinkedIn and calls on one canvas, numbered in the order they go out. Select a touch to open what it says.'));
    if (!touches.length) {
      out.append(starved('sequence', 'Nothing has been written for this account yet. Once a strategy is built, its emails, LinkedIn touches and calls appear here in order.'));
      return out;
    }
    const days = [...new Set(touches.map(t => t.day))].sort((a, b) => a - b);
    const lanes = LANES.filter(l => touches.some(t => t.channel === l.id));
    const count = id => touches.filter(t => t.channel === id).length;
    out.append(el('p', 'meta',
      `${touches.length} touches over ${days[days.length - 1]} days: `
      + LANES.map(l => `${count(l.id)} ${l.label}`).join(', ') + '.'));

    // Days run down, channels run across: three columns fit any screen, and a
    // longer sequence only adds rows, so the canvas never scrolls sideways.
    const canvas = el('div', 'flow-canvas');
    canvas.style.gridTemplateColumns = `4.5rem repeat(${lanes.length}, minmax(0, 1fr))`;
    canvas.append(el('div', 'flow-corner'));
    for (const lane of lanes) canvas.append(el('div', `flow-lane flow-lane--${lane.id}`, lane.label));
    const label = t => {
      if (t.channel === 'linkedin') return String(t.label || 'Touch').replace(/^\w/, c => c.toUpperCase());
      if (t.channel === 'email') return t.label || `Email ${t.step || ''}`.trim();
      return t.label || 'Call';
    };
    for (const d of days) {
      canvas.append(el('div', 'flow-day', `Day ${d}`));
      for (const lane of lanes) {
        const cell = el('div', `flow-cell flow-cell--${lane.id}`);
        for (const t of touches.filter(x => x.channel === lane.id && x.day === d)) {
          const node = el('button', `flow-node flow-node--${lane.id}`);
          node.type = 'button';
          node.title = `Open ${lane.label}`;
          node.append(el('span', 'fn-num', String(t.n)), el('span', 'fn-label', label(t)));
          if (t.subject) node.append(el('span', 'fn-sub', t.subject));
          node.addEventListener('click', () => { show(lane.panel); $('#panel').scrollIntoView({ block: 'start' }); });
          cell.append(node);
        }
        canvas.append(cell);
      }
    }
    out.append(canvas);
    return out;
  },

  // LinkedIn INSTEAD of the email campaign: four direct messages that stand alone.
  // Stored apart from the three that support the drip, so neither replaces the other.
  linkedin_solo() {
    const out = frag(head('LinkedIn only', 'Four direct messages, every one asking for the call',
      'For a rep working LinkedIn without the email campaign. Four messages that stand on their own, so this person hears one consistent story from you. If you are sending the email drip, use the LinkedIn box above instead: those three follow the emails.'));
    // Same role tabs as the other panels written to a person. The secondary
    // role's four are stored apart, keyed by its title.
    const sw = roleSwitcher(); if (sw) out.append(sw);
    const panel = el('div', 'li-drip');
    out.append(panel);
    const role = activeRole;
    const drip = role ? (LEAD.linkedin_solo_roles || {})[role] || null
      : LEAD.linkedin_solo || ((LEAD.linkedin_drip && LEAD.linkedin_drip.mode === 'standalone') ? LEAD.linkedin_drip : null);
    const status = el('p', 'meta'); status.setAttribute('role', 'status');
    const run = async (btn) => {
      btn.disabled = true; status.textContent = `Writing four direct messages${role ? ` for ${role}` : ' for this company'}...`;
      try {
        const r = await fetch('/api/sdr/linkedin', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account_id: LEAD.account_id, solo: true, ...(role ? { role } : {}) }) });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || `Server returned ${r.status}`);
        if (role) LEAD.linkedin_solo_roles = { ...(LEAD.linkedin_solo_roles || {}), [role]: data };
        else LEAD.linkedin_solo = data;
        // Only redraw if the rep is still looking at this panel: it can finish while they are elsewhere.
        if (current === 'linkedin_solo') show('linkedin_solo', true);
      } catch (e) { LEAD._soloAuto = false; status.textContent = 'Could not write the messages: ' + e.message; btn.disabled = false; }
    };
    if (drip && (drip.messages || []).length) {
      renderLinkedIn(panel, drip);
      const again = el('button', 'btn', 'Write them again'); again.type = 'button';
      again.addEventListener('click', () => run(again));
      panel.append(again, status);
      return out;
    }
    if (LEAD.demo || !LEAD.account_id) {
      panel.append(el('p', '', SHARED ? 'These have not been written for this company yet.'
        : 'These are written from this account’s own research, so they are not available on a demo lead.'));
      return out;
    }
    const go = el('button', 'btn btn-primary', 'Write the four direct messages'); go.type = 'button';
    go.addEventListener('click', () => run(go));
    if (role) {
      // Looking at a role never writes anything: the rep presses the button.
      panel.append(el('p', '', `Nothing is written for ${role} yet. This writes four LinkedIn direct messages to that role from the same facts, which takes a minute.`), go, status);
      return out;
    }
    panel.append(el('p', '', 'Writing four LinkedIn direct messages from the facts we found, without the email campaign. This takes a minute. The button is here if it fails.'), go, status);
    // Written as soon as the panel opens, once. A failure puts the button back.
    if (!LEAD._soloAuto) { LEAD._soloAuto = true; run(go); }
    return out;
  },

  // They responded. The prep is about the one angle that landed.
  prep() {
    const m = LEAD.meeting;
    const out = frag(head('The meeting', 'Rep prep', angleLine()));
    if (LEAD.demo || !LEAD.account_id) {
      out.append(el('p', '', 'Meeting prep is written from this account’s own research and the reply you log, so it is not available on a demo lead.'));
      return out;
    }
    if (meetingState(out, m)) return out;
    const r = m?.status === 'ready' ? m.rep_prep : null;
    if (!r) { out.append(meetingForm(true)); return out; }

    const w = r.what_they_responded_to || {};
    const top = el('div', 'must-land');
    top.append(el('h3', '', r.headline || 'What this meeting is about'));
    top.append(pointList([m.meeting_at && `When: ${m.meeting_at}`, m.attendees && `Attending: ${m.attendees}`].filter(Boolean)));
    out.append(top);
    out.append(touchBlock(m, w.the_line_that_landed));
    if (w.why_it_landed || w.what_it_signals) out.append(itemCard('Why it landed', [['', w.why_it_landed], ['What their reply signals', w.what_it_signals]]));
    if (r.evidence_note) out.append(el('p', r.evidence_thin ? 'li-warn' : 'meta', r.evidence_note));

    // They asked something. Answer it first, with what is known and what is not.
    const aq = r.answer_their_question || {};
    if (aq.their_question) {
      out.append(section('Their question, answered'));
      out.append(itemCard(`"${aq.their_question}"`, [
        ['What we know', aq.what_we_know], ['Not known yet, find out before the meeting', aq.what_we_do_not_know_yet],
        ['How to handle it in the room', aq.how_to_handle_it_in_the_room],
      ]));
    }

    const op = r.open_the_meeting || {};
    if (op.first_minute) {
      out.append(section('Open the meeting'));
      const c = el('div', 'card');
      c.append(el('p', 'speak', op.first_minute));
      if (op.why_this_opening) c.append(el('p', 'meta', op.why_this_opening));
      out.append(c);
    }

    const caps = r.how_solution_addresses_it || [];
    if (caps.length) {
      out.append(section('How the solution addresses it', String(caps.length)));
      for (const c of caps) {
        out.append(itemCard(pick(c, 'capability') || asText(c), [
          ['How it works', pick(c, 'how_it_works')], ['Why it matters to them', pick(c, 'why_it_matters_to_them')],
          ['Say it like this', pick(c, 'talk_track')], ['Show', pick(c, 'what_to_show')], ['Proof', pick(c, 'proof')], ['Source', pick(c, 'source')],
        ]));
      }
    }
    const bc = r.business_case || [];
    if (bc.length) {
      out.append(section(LEAD.angle === 'channel' ? 'What is in it for the partner' : 'What is in it for them', String(bc.length)));
      for (const x of bc) out.append(itemCard(pick(x, 'point') || asText(x), [['Put a number on it', pick(x, 'how_to_quantify')]]));
    }
    const qs = r.questions_to_confirm_the_pain || [];
    if (qs.length) {
      out.append(section('Questions that confirm and size the pain', String(qs.length)));
      for (const q of qs) {
        out.append(itemCard(pick(q, 'question') || asText(q), [
          ['Why ask', pick(q, 'why_ask')], ['Listen for', pick(q, 'listen_for')],
          ['Then ask', pick(q, 'follow_up')], ['If the answer is weak', pick(q, 'if_weak')],
        ]));
      }
    }
    const tc = r.topics_to_cover || [];
    if (tc.length) {
      out.append(section('Cover before the meeting ends', String(tc.length)));
      for (const x of tc) out.append(itemCard(pick(x, 'topic') || asText(x), [['Why', pick(x, 'why')]]));
    }
    const dn = r.do_not_lead_with || [];
    if (dn.length) {
      out.append(section('Do not lead with'));
      for (const x of dn) out.append(itemCard(pick(x, 'item') || asText(x), [['Why', pick(x, 'why')], ['When it becomes useful', pick(x, 'when_it_becomes_useful')]]));
    }
    const obs = r.likely_objections || [];
    if (obs.length) {
      out.append(section('Objections on this topic', String(obs.length)));
      for (const o of obs) {
        out.append(itemCard(`"${pick(o, 'objection') || asText(o)}"`, [
          ['What it really means', pick(o, 'what_it_really_means')], ['What to say', pick(o, 'response')], ['Proof', pick(o, 'proof')],
        ]));
      }
    }
    const ag = r.agenda || [];
    if (ag.length) {
      out.append(section('A 30 minute agenda'));
      for (const a of ag) {
        out.append(itemCard(`${pick(a, 'minutes') ? `${pick(a, 'minutes')} min: ` : ''}${pick(a, 'item') || asText(a)}`, [
          ['Say or ask', pick(a, 'what_to_say_or_ask')], ['Goal', pick(a, 'goal')],
        ]));
      }
    }
    const ask = r.the_ask;
    if (ask) {
      out.append(section('The ask'));
      if (typeof ask === 'string') out.append(itemCard(ask, []));
      else out.append(itemCard(ask.primary || '', [['If they will not commit', ask.fallback], ['Bring next time', ask.who_else_should_join_next_time]]));
    }
    if ((r.before_the_meeting || []).length) {
      out.append(section('Before the meeting'));
      out.append(pointList(r.before_the_meeting.map(asText)));
    }
    const fe = r.follow_up_email;
    if (fe && (fe.subject || fe.body)) {
      out.append(section('Follow-up email, send within the hour'));
      const c = el('div', 'card');
      if (fe.subject) c.append(el('p', 'mtg-subj', `Subject: ${fe.subject}`));
      for (const para of String(fe.body || '').split(/\n{2,}/)) if (para.trim()) c.append(el('p', '', para.trim()));
      c.append(copyButton(() => `${fe.subject || ''}\n\n${fe.body || ''}`));
      out.append(c);
    }
    const src = sourcesBlock(r.sources); if (src) out.append(src);
    out.append(meetingForm(false));
    return out;
  },

  // For the vendor's own sales and technical people joining the call. They
  // know their product; this is about the prospect and the conversation.
  vendor() {
    const m = LEAD.meeting;
    const out = frag(head('The meeting', 'Vendor brief', angleLine()));
    if (LEAD.demo || !LEAD.account_id) {
      out.append(el('p', '', 'The vendor brief is written from this account’s own research, so it is not available on a demo lead.'));
      return out;
    }
    if (meetingState(out, m)) return out;
    const b = m?.status === 'ready' ? m.vendor_brief : null;
    if (!b) {
      out.append(el('p', '', 'The vendor brief is written when you log which touch they responded to. Start it on Rep prep.'));
      const go = el('button', 'btn btn-primary', 'Go to Rep prep');
      go.type = 'button';
      go.addEventListener('click', () => show('prep'));
      out.append(go);
      return out;
    }

    // Share it: a link, the rep's own mail app, or the text.
    const share = el('div', 'card');
    share.append(el('strong', '', 'Send this to the vendor team'));
    const url = briefUrl(m);
    if (url) {
      const a = el('a', '', url); a.href = url; a.target = '_blank'; a.rel = 'noopener';
      share.append(a);
    }
    const row = el('div', 'row-inline');
    const status = el('p', 'meta'); status.setAttribute('role', 'status');
    const mail = el('button', 'btn btn-primary', 'Email it from my mail app');
    mail.type = 'button';
    mail.addEventListener('click', () => emailBrief(m, status));
    row.append(mail);
    if (url) { const cl = copyButton(() => url); cl.textContent = 'Copy the link'; row.append(cl); }
    const ct = copyButton(() => vendorBriefText(m)); ct.textContent = 'Copy the full brief';
    row.append(ct);
    share.append(row, status);
    out.append(share);

    const s = b.summary || {};
    const sum = el('div', 'must-land');
    sum.append(el('h3', '', s.one_line || 'Summary'));
    sum.append(pointList([
      s.meeting_type, s.company && `Company: ${s.company}`, s.person && `Person: ${s.person}`,
      s.what_they_responded_to && `They responded to: ${s.what_they_responded_to}`, s.goal && `Goal: ${s.goal}`,
    ].filter(Boolean)));
    out.append(sum);
    out.append(touchBlock(m, m.rep_prep?.what_they_responded_to?.the_line_that_landed));

    const acc = b.the_account || {};
    out.append(section('The account'));
    for (const para of String(acc.overview || '').split(/\n{2,}/)) if (para.trim()) out.append(el('p', '', para.trim()));
    if (acc.what_they_do_and_for_whom) out.append(itemCard(LEAD.angle === 'channel' ? 'Their business and their clients' : 'Their business', [['', acc.what_they_do_and_for_whom]]));
    if (acc.why_now) out.append(itemCard('Why now', [['', acc.why_now]]));
    for (const x of (acc.pains || [])) out.append(itemCard(pick(x, 'pain') || asText(x), [['', pick(x, 'detail')], ['Where this comes from', pick(x, 'evidence')]]));
    if ((acc.direction || []).length) { out.append(el('h3', '', 'What they said they will do next')); out.append(pointList(acc.direction.map(asText))); }
    if (acc.environment) out.append(itemCard('Their environment', [['', acc.environment]]));
    if ((acc.unknowns_to_learn || []).length) { out.append(el('h3', '', 'Not known yet, find out in the meeting')); out.append(pointList(acc.unknowns_to_learn.map(asText))); }

    const pd = b.the_person || {};
    if (pd.who || pd.what_they_care_about) {
      out.append(section('The person'));
      out.append(itemCard(pd.who || '', [['Role and authority', pd.role_and_authority], ['What they care about', pd.what_they_care_about],
        ['How to engage', pd.how_to_engage], ['Language that fits', (pd.language_to_use || []).join('; ')], ['Language to avoid', (pd.language_to_avoid || []).join('; ')]]));
    }
    const cv = b.the_conversation || {};
    out.append(section('The conversation so far'));
    if (cv.what_landed_and_why) out.append(itemCard('What landed, and why', [['', cv.what_landed_and_why]]));
    if (cv.what_the_reply_tells_us) out.append(itemCard('What their reply tells us', [['', cv.what_the_reply_tells_us]]));
    if ((cv.what_has_been_said || []).length) { out.append(el('h3', '', 'Already said or promised, do not contradict')); out.append(pointList(cv.what_has_been_said.map(asText))); }

    const wk = b.what_they_will_want_to_know || [];
    if (wk.length) {
      out.append(section('What they will want to know', String(wk.length)));
      for (const q of wk) out.append(itemCard(pick(q, 'question') || asText(q), [['Why they will ask', pick(q, 'why_they_will_ask')], ['A good answer must cover, for them', pick(q, 'what_a_good_answer_must_cover_for_them')]]));
    }
    const wf = b.where_to_focus || [];
    if (wf.length) {
      out.append(section('Where to focus', String(wf.length)));
      for (const f of wf) out.append(itemCard(pick(f, 'focus') || asText(f), [['Why it matters to them', pick(f, 'why_it_matters_to_them')], ['Connect it to', pick(f, 'connect_it_to')]]));
    }
    const bc = b.their_business_case || [];
    if (bc.length) {
      out.append(section(LEAD.angle === 'channel' ? 'What winning looks like for the partner' : 'What winning looks like for them', String(bc.length)));
      for (const x of bc) out.append(itemCard(pick(x, 'point') || asText(x), [['', pick(x, 'detail')], ['Numbers to get', pick(x, 'numbers_to_get')]]));
    }
    if (b.alternatives_they_face) { out.append(section('The alternatives they face')); out.append(el('p', '', b.alternatives_they_face)); }
    if ((b.roles_on_the_call || []).length) {
      out.append(section('Who does what on the call'));
      for (const x of b.roles_on_the_call) out.append(itemCard(pick(x, 'who') || asText(x), [['Owns', pick(x, 'owns')], ['Key moments', pick(x, 'key_moments')]]));
    }
    if ((b.run_of_show || []).length) {
      out.append(section('Run of show'));
      for (const x of b.run_of_show) out.append(itemCard(`${pick(x, 'minutes') ? `${pick(x, 'minutes')} min: ` : ''}${pick(x, 'segment') || ''}`, [['Leads', pick(x, 'lead')], ['', pick(x, 'what_happens')]]));
    }
    const dq = b.discovery_questions || [];
    if (dq.length) {
      out.append(section('Questions to ask about their business', String(dq.length)));
      for (const q of dq) out.append(itemCard(pick(q, 'question') || asText(q), [['Why', pick(q, 'why')], ['Listen for', pick(q, 'listen_for')]]));
    }
    if (b.next_step_to_secure) out.append(itemCard('Next step to secure', [['', b.next_step_to_secure]]));
    if ((b.risks_and_landmines || []).length) {
      out.append(section('Risks and landmines'));
      for (const x of b.risks_and_landmines) out.append(itemCard(pick(x, 'risk') || asText(x), [['How to handle it', pick(x, 'how_to_handle')]]));
    }
    if ((b.do_not || []).length) {
      out.append(section('Do not'));
      for (const x of b.do_not) out.append(itemCard(pick(x, 'item') || asText(x), [['Why', pick(x, 'why')]]));
    }
    if ((b.after_the_meeting || []).length) { out.append(section('After the meeting')); out.append(pointList(b.after_the_meeting.map(asText))); }
    return out;
  },

  // They wrote back. Not the drip: a person is waiting on an answer. The rep
  // says where it stands, gets a checklist of what the reply needs, and the
  // email is written only if they ask for it.
  reply() {
    const out = frag(head('Write an email', 'One email, from the facts',
      'Tell us who it is to, where the deal is, what is going on and what you want them to do. You get what the email needs first, with the facts behind each point, and we write it only if you ask. If they wrote back, paste their message in.'));
    if (LEAD.demo) {
      out.append(el('div', 'card', 'This is demo data, so replies are not wired up here. On a real lead this reads what DRiX found on the account and writes from it.'));
      return out;
    }

    const R = REPLY;
    const form = el('div', 'card mtg-form rp-form');
    const lab = (t, forId) => { const l = el('label', 'mtg-label', t); l.htmlFor = forId; return l; };
    const keep = (node, key) => { node.value = R[key]; node.addEventListener('input', () => { R[key] = node.value; }); return node; };

    const title = keep(el('input', 'dx-input'), 'title'); title.id = 'rp-title'; title.type = 'text';
    if (!R.title) { title.value = R.title = (typeof activeRole === 'string' && activeRole) || ''; }
    title.placeholder = 'e.g. VP of IT';
    // The two roles this account is worked through, one press each.
    const rolePicks = el('div', 'row-inline row-wrap');
    rolesOnPlay().forEach((r, i) => {
      const b = el('button', 'btn', `${i === 0 ? 'Top title' : i === 1 ? 'Secondary title' : 'Also'}: ${r}`); b.type = 'button';
      b.addEventListener('click', () => { title.value = R.title = r; title.focus(); });
      rolePicks.append(b);
    });

    const stage = el('select', 'dx-select'); stage.id = 'rp-stage';
    stage.append(el('option', '', 'Pick a stage'));
    for (const s of REPLY_STAGES) { const o = el('option', '', s); o.value = s; stage.append(o); }
    stage.value = R.stage; stage.addEventListener('change', () => { R.stage = stage.value; });

    const sit = keep(el('textarea', 'dx-textarea'), 'sit'); sit.id = 'rp-sit'; sit.rows = 5;
    sit.placeholder = 'They came back asking about pricing for 400 seats. Their CFO is now on the thread. I want to keep it moving without discounting yet.';
    const status = el('p', 'meta'); status.setAttribute('role', 'status');

    const cta = keep(el('input', 'dx-input'), 'cta'); cta.id = 'rp-cta'; cta.type = 'text';
    cta.placeholder = 'e.g. Agree to a 30 minute call with their CFO';
    const picks = el('div', 'row-inline row-wrap');
    for (const t of REPLY_CTAS) {
      const b = el('button', 'btn', t); b.type = 'button';
      b.addEventListener('click', () => { cta.value = R.cta = t; cta.focus(); });
      picks.append(b);
    }

    const thread = keep(el('textarea', 'dx-textarea'), 'thread'); thread.id = 'rp-thread'; thread.rows = 6;
    thread.placeholder = 'Paste their last message, or the whole thread.';

    const result = el('div', 'rp-result');
    const go = el('button', 'btn btn-primary', 'Give me the talking points'); go.type = 'button';

    // A dead session is not a failed model: say so, with the way back.
    const post = async (url, body) => {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (r.status === 401) throw new Error('Your session has expired. Sign in again, then come back to this page. Nothing here is lost.');
      if (!r.ok) throw new Error(d.error || `Server returned ${r.status}`);
      return d;
    };
    const payload = () => ({ account_id: LEAD.account_id, title: R.title.trim(), stage: R.stage,
      situation: R.sit.trim(), cta: R.cta.trim(), thread: R.thread.trim() });

    go.addEventListener('click', async () => {
      const p = payload();
      const missing = [!p.stage && 'the stage', !p.situation && 'what is going on', !p.cta && 'what you want them to do next'].filter(Boolean);
      if (missing.length) { status.textContent = 'Still needed: ' + missing.join(', ') + '.'; return; }
      go.disabled = true; status.textContent = 'Checking what we know about them...';
      try {
        const d = await post('/api/sdr/reply/points', p);
        R.read = d.read || ''; R.points = d.points || []; R.draft = null;
        status.textContent = '';
        drawResult(result);
      } catch (e) { status.textContent = e.message; }
      go.disabled = false;
    });

    form.append(lab('Who is this email to? (title)', 'rp-title'), title, rolePicks,
      lab('Where is the deal?', 'rp-stage'), stage,
      lab('What is going on? The more you tell us, the better this gets.', 'rp-sit'), sit,
      lab('What do you want them to do next?', 'rp-cta'), cta, picks,
      lab('The email thread so far (optional, paste it in)', 'rp-thread'), thread,
      go, status);
    out.append(form, result);

    // Step 2 and the draft. Redrawn from REPLY so leaving the panel loses nothing.
    function drawResult(box) {
      box.replaceChildren();
      if (!R.points || !R.points.length) return;
      box.append(section('What this email needs', String(R.points.length)));
      const card = el('div', 'card');
      if (R.read) card.append(el('p', 'rp-read', R.read));
      R.points.forEach((pt) => {
        const row = el('div', 'rp-pt');
        const cb = el('input'); cb.type = 'checkbox'; cb.checked = pt.keep !== false;
        cb.setAttribute('aria-label', 'Keep this point');
        const txt = el('input', 'dx-input'); txt.type = 'text'; txt.value = pt.text;
        txt.addEventListener('input', () => { pt.text = txt.value; });
        cb.addEventListener('change', () => { pt.keep = cb.checked; row.classList.toggle('off', !cb.checked); });
        if (pt.keep === false) row.classList.add('off');
        const body = el('div');
        body.append(txt);
        const facts = (pt.facts || []).filter(f => f && f.text);
        const det = el('details');
        det.append(el('summary', '', (REPLY_BASIS[pt.basis] || REPLY_BASIS.judgment) + (facts.length ? ` (${facts.length})` : '')));
        for (const f of facts) det.append(el('p', 'meta', f.text));
        body.append(det);
        row.append(cb, el('span', 'chip rp-' + (pt.kind || 'say'), REPLY_KIND[pt.kind] || 'Say'), body);
        card.append(row);
      });
      card.append(el('p', 'meta', 'Untick what you do not want and edit any line. Then write it yourself, or let us.'));
      const write = el('button', 'btn btn-primary', 'Write it for me'); write.type = 'button';
      const wstatus = el('p', 'meta'); wstatus.setAttribute('role', 'status');
      write.addEventListener('click', async () => {
        const kept = R.points.filter(p => p.keep !== false && String(p.text).trim()).map(p => ({ kind: p.kind, text: p.text.trim() }));
        if (!kept.length) { wstatus.textContent = 'Keep at least one point and we will write from it.'; return; }
        write.disabled = true; wstatus.textContent = 'Writing...';
        try {
          const d = await post('/api/sdr/reply/write', { ...payload(), points: kept });
          R.draft = { subject: d.email.subject || '', body: d.email.body || '', facts: d.email.facts_used || [], warnings: d.warnings || [] };
          drawResult(box);
        } catch (e) { wstatus.textContent = e.message; write.disabled = false; }
      });
      card.append(write, wstatus);
      box.append(card);

      if (R.draft) {
        const dr = R.draft;
        box.append(section('Your draft'));
        const dc = el('div', 'card mtg-form');
        for (const w of dr.warnings) dc.append(el('p', 'rp-warn', w + ' Check it before you send.'));
        const sub = el('input', 'dx-input'); sub.id = 'rp-dsub'; sub.type = 'text'; sub.value = dr.subject;
        sub.addEventListener('input', () => { dr.subject = sub.value; });
        const bod = el('textarea', 'dx-textarea'); bod.id = 'rp-dbody'; bod.rows = 12; bod.value = dr.body;
        bod.addEventListener('input', () => { dr.body = bod.value; });
        dc.append(lab('Subject', 'rp-dsub'), sub, lab('Email', 'rp-dbody'), bod);
        const facts = dr.facts.filter(f => f && f.text);
        if (facts.length) {
          const det = el('details'); det.append(el('summary', '', 'Facts this email relies on'));
          for (const f of facts) det.append(el('p', 'meta', f.text));
          dc.append(det);
        }
        const copy = el('button', 'btn btn-primary', 'Copy email'); copy.type = 'button';
        const again = el('button', 'btn', 'Write it again'); again.type = 'button';
        const cstatus = el('p', 'meta'); cstatus.setAttribute('role', 'status');
        copy.addEventListener('click', async () => {
          try { await navigator.clipboard.writeText(`Subject: ${dr.subject}\n\n${dr.body}`); cstatus.textContent = 'Copied.'; }
          catch { cstatus.textContent = 'Could not copy. Select the text and press Ctrl+C.'; }
        });
        again.addEventListener('click', () => write.click());
        const acts = el('div', 'row-inline row-wrap'); acts.append(copy, again);
        dc.append(acts, cstatus);
        box.append(dc);
      }
    }
    drawResult(result);
    return out;
  },

  ask() {
    const out = frag(head('Ask DRiX', 'Anything the panels do not cover',
      'Answered from what DRiX actually found on this account, not from general knowledge.'));
    // The voice coach, which had a working route and no UI at all.
    if (VOICE_ON) out.append(voiceCoach());

    const log = el('div', 'chat');
    const form = el('form', 'askbox');
    // A textarea, not a one-line input. The questions a rep actually types here
    // are a paragraph of what just happened on a call, and a single line box
    // tells them to write less than they need to.
    const input = el('textarea');
    input.rows = 4;
    input.placeholder = 'They said their MSP already does this, and the CFO went quiet when I mentioned the renewal. What do I say on the follow up?';
    const send = el('button', '', 'Ask');
    send.type = 'submit';
    // Enter sends, shift+enter breaks the line. Anything else and a multi-line
    // box makes sending feel like a hunt for the button.
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); form.requestSubmit(); }
    });
    form.append(input, send);

    const history = [];
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const message = input.value.trim();
      if (!message) return;
      input.value = '';
      log.append(el('div', 'msg me', message));
      const pending = el('div', 'msg it pending', 'Thinking…');
      log.append(pending);

      if (LEAD.demo) {
        pending.className = 'msg it';
        pending.textContent = 'This is demo data, so the agent is not wired up here. On a real lead '
          + 'this answers from the signals and card DRiX generated for this account.';
        return;
      }
      try {
        const r = await fetch('/api/sdr/ask', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account_id: LEAD.account_id, message, history }),
        });
        const d = await r.json();
        // A DEAD SESSION IS NOT A FAILED AGENT.
        //
        // This page is server rendered, so it keeps looking perfectly healthy
        // long after the session behind it has expired. The chat is the only
        // thing on it that calls the API, so it is the only thing that finds
        // out, and it used to report the server's raw sign-in error inside a
        // chat bubble as though the model had refused to answer. The rep has
        // no way to read that as "your twelve hour session ended".
        if (r.status === 401) {
          pending.className = 'msg it';
          pending.textContent = 'Your session has expired. ';
          const a = el('a', '', 'Sign in again');
          a.href = `/login?next=${encodeURIComponent(location.pathname)}`;
          pending.append(a);
          pending.append(document.createTextNode(', then come back to this page. Nothing here is lost.'));
          return;
        }
        if (!r.ok) throw new Error(d.error || 'Agent failed');
        pending.className = 'msg it';
        pending.textContent = d.reply;
        history.push({ role: 'user', content: message }, { role: 'assistant', content: d.reply });
      } catch (err) {
        pending.className = 'msg it';
        pending.textContent = err.message;
      }
    });

    out.append(log, form);
    return out;
  },
};

// More reasons to call now, beyond the one headline event on Why now.
function moreReasons(main) {
  const wrap = el('div', 'more-reasons');
  const d = LEAD.direction || {};
  const mainText = String(main?.trigger || '').toLowerCase();
  // 1. Other things going on at the company (every signal except the headline).
  const going = (LEAD.brief?.whats_going_on || []).filter(g => g.what && !mainText.includes(String(g.what).toLowerCase().slice(0, 40)));
  // 2. What is coming for their industry: regulation, compliance, dated changes.
  const ind = d.industry || [];
  // 3. What the company itself has said it will do.
  const said = (d.company && d.company.statements) || [];

  wrap.append(el('h2', '', 'More reasons to call now'));
  if (!going.length && !ind.length && !said.length) {
    wrap.append(el('p', 'meta',
      'No other dated events were found. The case for why this company, its segment and its industry need this is below, ranked, with the regulation that applies. Open Direction for what they have said publicly.'));
    return wrap;
  }

  if (going.length) {
    wrap.append(el('h3', '', 'Also going on at the company'));
    const ul = el('ul');
    for (const g of going) ul.append(el('li', '', `${g.when ? g.when + ': ' : ''}${g.what}`));
    wrap.append(ul);
  }
  if (ind.length) {
    wrap.append(el('h3', '', 'What is changing in their industry'));
    wrap.append(el('p', 'meta', 'A pattern for their segment, not a finding about them. Name it and ask; never say they are behind.'));
    for (const c of ind) {
      const card = el('div', 'dx-pain dx-pain--industry');
      const top = el('div', 'row-wrap');
      if (c.effective) top.append(el('span', 'dx-chip', c.effective));
      if (c.jurisdiction) top.append(el('span', 'dx-chip', c.jurisdiction));
      card.append(top, el('p', 'dx-pain-title', c.what || ''));
      if (c.how_to_raise_it) { const ask = el('div', 'said'); ask.append(el('p', '', c.how_to_raise_it)); card.append(ask); }
      wrap.append(card);
    }
  }
  if (said.length) {
    wrap.append(el('h3', '', 'What they have said they will do'));
    wrap.append(el('p', 'meta', 'Public and on the record, so safe to quote back.'));
    for (const st of said.slice(0, 4)) {
      const card = el('div', 'dx-pain');
      card.append(el('p', 'dx-pain-title', st.what || ''));
      if (st.quote) { const q = el('blockquote', 'said'); q.append(el('p', '', `"${st.quote}"`)); card.append(q); }
      wrap.append(card);
    }
  }
  return wrap;
}

// ─── NAV ─────────────────────────────────────────────────────────────────────

let current = null;

// WHAT WAS ASKED FOR. A build that only wrote some of the kit is not a build
// that failed: the rest is greyed out and offered, never shown as an error.
const ASKABLE = {
  drip: { label: 'the email campaign', has: r => r.drip },
  linkedin: { label: 'the LinkedIn messages', has: r => r.linkedin || r.linkedin_solo },
  call: { label: 'the call sprint', has: r => r.calls },
  questions: { label: 'the discovery questions', has: r => r.questions },
};
// A research-only build: the company, the pain and the five strategies are done,
// and nothing is written until the rep picks a strategy.
const awaitingStrategy = () => Boolean(LEAD.requested && !Object.values(LEAD.requested).some(Boolean));
const notAsked = (id) => Boolean(LEAD.requested && ASKABLE[id] && !ASKABLE[id].has(LEAD.requested));

// The panels that are written TO a person, so they differ per role.
const ROLE_PANELS = new Set(['drip', 'linkedin', 'call', 'questions']);
const roleUnwritten = (id) => Boolean(activeRole && ROLE_PANELS.has(id) && !LEAD.tracks?.[activeRole]);

// Shown instead of a role's panel until that role has been written. Nothing is
// generated by looking at it: the rep presses the button to ask.
function roleOfferCard(role) {
  const out = el('div', 'notasked');
  out.append(el('h2', '', `Nothing is written for ${role} yet`));
  out.append(el('p', 'meta', 'The thinking is done. Writing it takes a minute or two and uses the same strategy and facts as the main role: the emails, LinkedIn messages, questions and call material for this person.'));
  out.append(el('p', 'meta', `Do you want us to create it for ${role}?`));
  const b = el('button', 'btn btn-primary', `Yes, create it for ${role}`);
  b.type = 'button';
  const status = el('p', 'meta');
  b.addEventListener('click', async () => {
    b.disabled = true; b.textContent = 'Writing...';
    try {
      const res = await fetch('/api/sdr/track/select', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account_id: LEAD.account_id, role }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || `Server returned ${res.status}`);
      location.reload();
    } catch (e) {
      b.disabled = false; b.textContent = `Yes, create it for ${role}`;
      status.textContent = `Could not write it: ${e.message}`;
    }
  });
  const back = el('button', 'btn', 'No, back to the main role'); back.type = 'button';
  back.addEventListener('click', () => { activeRole = null; show(current, true); });
  const row = el('div', 'row-inline row-wrap'); row.append(b, back);
  out.append(row, status);
  return out;
}

function notAskedCard(id) {
  const out = el('div', 'notasked');
  if (awaitingStrategy()) {
    out.append(el('h2', '', 'Choose a strategy first'));
    out.append(el('p', 'meta', `${ASKABLE[id].label[0].toUpperCase()}${ASKABLE[id].label.slice(1)} is written for the strategy you pick, so it comes after that choice.`));
    const go = el('button', 'btn btn-primary', 'Show me the five strategies');
    go.type = 'button';
    go.addEventListener('click', () => show('strategies'));
    out.append(go);
    return out;
  }
  out.append(el('h2', '', 'You did not ask for this one'));
  out.append(el('p', 'meta', `It was not written, because you chose what to create and ${ASKABLE[id].label} was not part of it. That is not an error.`));
  out.append(el('p', 'meta', 'Want us to write it now?'));
  const b = el('button', 'btn btn-primary', 'Yes, write it');
  b.type = 'button';
  const status = el('p', 'meta');
  b.addEventListener('click', () => {
    const r = LEAD.requested || {};
    const kit = { drip: !!r.drip, questions: !!r.questions, linkedin: !!r.linkedin, calls: !!r.calls, card: !!r.card, landing: !!r.landing, linkedin_solo: !!r.linkedin_solo };
    if (id === 'drip') { kit.drip = true; kit.linkedin_solo = false; }          // email campaign and LinkedIn only are either/or
    if (id === 'linkedin') { if (kit.drip) kit.linkedin = true; else kit.linkedin_solo = true; }
    if (id === 'call') kit.calls = true;
    if (id === 'questions') kit.questions = true;
    rebuildCompanyLead(b, status, kit);
  });
  out.append(b, status);
  return out;
}
// Until a strategy is picked, only the account and the case are shown. Everything
// below them is written for the strategy, so it does not appear at all yet.
const BEFORE_STRATEGY = new Set(['brief', 'why', 'pain', 'direction', 'strategies']);
if (awaitingStrategy()) {
  $$('.navgroup').forEach(g => {
    if (!$$('.navbtn', g).some(b => BEFORE_STRATEGY.has(b.dataset.panel))) g.hidden = true;
  });
  $$('.hero-write').forEach(b => { b.hidden = true; });
}
$$('.navbtn').forEach(b => {
  // A shared page only lists what was written: nobody reading it can ask for more.
  if (SHARED && notAsked(b.dataset.panel)) { b.remove(); return; }
  if (notAsked(b.dataset.panel)) {
    b.classList.add('nb-off');
    const hint = b.querySelector('.nb-hint');
    if (hint) hint.dataset.why = awaitingStrategy() ? ' Choose a strategy first.' : ' Not requested.';
    b.title += awaitingStrategy() ? ' - choose a strategy first' : ' - not requested';
  }
});

function show(id, force = false) {
  // `force` re-renders the panel already on screen, which is what switching
  // role needs: same panel, different track behind it.
  // A hidden panel (keyboard shortcut, old link) sends the rep to the strategies.
  if (awaitingStrategy() && !BEFORE_STRATEGY.has(id)) id = 'strategies';
  // A shared page has no button for these, so a shortcut or old link cannot open them either.
  if (SHARED && !$$('.navbtn').some(b => b.dataset.panel === id)) id = 'brief';
  if (!PANELS[id] || (id === current && !force)) return;
  current = id;
  const panel = $('#panel');
  if (roleUnwritten(id)) {
    // Keep the role bar so the rep can switch back, then offer to write it.
    const offer = frag();
    const bar = roleSwitcher(); if (bar) offer.append(bar);
    offer.append(roleOfferCard(activeRole));
    panel.replaceChildren(offer);
  } else panel.replaceChildren(notAsked(id) ? notAskedCard(id) : PANELS[id]());
  // Read-only: every action button goes (they all need a signed-in rep). Copy stays.
  if (SHARED) $$('.btn, .write-fab', panel).forEach(b => b.remove());
  panel.classList.remove('swap');
  void panel.offsetWidth;          // restart the animation
  panel.classList.add('swap');
  $$('.navbtn').forEach(b => b.classList.toggle('on', b.dataset.panel === id));

  // Carry the group's colour onto the panel, so the rail and the page agree
  // about which stage of the call you are in. Without this the rail is coloured
  // and the panel beside it is grey, which reads as two unrelated things.
  const btn = $(`.navbtn[data-panel="${id}"]`);
  const tone = btn?.closest('.navgroup')?.dataset.tone;
  if (tone) panel.dataset.tone = tone; else delete panel.dataset.tone;

  history.replaceState(null, '', `#${id}`);
}

// SHARE A PUBLIC LINK. One click makes a read-only link to this finished lead and copies it.
(function shareLink() {
  const btn = $('#share-btn'), pop = $('#share-pop');
  if (!btn || !pop) return;
  const url = $('#share-url'), msg = $('#share-msg'), copy = $('#share-copy');
  const copyNow = async () => {
    try { await navigator.clipboard.writeText(url.value); msg.textContent = 'Link copied.'; }
    catch { url.select(); msg.textContent = 'Press Ctrl+C to copy the link.'; }
  };
  btn.addEventListener('click', async () => {
    pop.hidden = false; msg.textContent = 'Making the link...';
    try {
      const r = await fetch('/api/sdr/share-link', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account_id: LEAD.account_id }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || `Server returned ${r.status}`);
      url.value = d.url; url.select(); await copyNow();
    } catch (e) { msg.textContent = 'Could not make the link: ' + e.message; }
  });
  copy.addEventListener('click', copyNow);
})();

// A new module opens at its top. Without this, a rep scrolled down a long panel
// who clicked a short one saw it render somewhere above the window and the left
// side blank. Only when the top is out of view, so a click made with the header
// on screen does not jump the page.
function toPanelTop() {
  const p = $('#panel');
  const margin = parseFloat(getComputedStyle(p).scrollMarginTop) || 0;
  if (p.getBoundingClientRect().top < margin) p.scrollIntoView({ block: 'start' });
}
$$('.navbtn').forEach(b => b.addEventListener('click', () => { show(b.dataset.panel); toPanelTop(); }));
// The strategy in the pinned strip opens its write-up.
$$('[data-goto]').forEach(a => a.addEventListener('click', (e) => {
  e.preventDefault(); show(a.dataset.goto); $('#panel').scrollIntoView({ block: 'start' });
}));
// WRITE AN EMAIL, ALWAYS WITHIN REACH. A coloured button that floats at the bottom
// right on every panel. Press it to open the email form; drag it to move it out of
// the way (its place is remembered). Hidden only while the account is waiting for
// a strategy, because the email is written from the chosen strategy.
(function writeFab() {
  if (LEAD.demo || SHARED) return;
  const fab = el('button', 'write-fab');
  fab.type = 'button';
  fab.setAttribute('aria-label', 'Write an email to this account');
  fab.append(el('span', 'wf-icon', '✉'), el('span', 'wf-text', 'Write an email'));
  fab.hidden = awaitingStrategy();
  document.body.append(fab);
  try {
    const p = JSON.parse(localStorage.getItem('writeFab') || 'null');
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) { fab.style.left = p.x + 'px'; fab.style.top = p.y + 'px'; fab.style.right = 'auto'; fab.style.bottom = 'auto'; }
  } catch { /* a stored position is a convenience */ }
  let drag = null, moved = false;
  fab.addEventListener('pointerdown', (e) => {
    const r = fab.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, sx: e.clientX, sy: e.clientY };
    moved = false; fab.setPointerCapture(e.pointerId);
  });
  fab.addEventListener('pointermove', (e) => {
    if (!drag) return;
    if (Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 6) moved = true;
    if (!moved) return;
    const x = Math.max(0, Math.min(window.innerWidth - fab.offsetWidth, e.clientX - drag.dx));
    const y = Math.max(0, Math.min(window.innerHeight - fab.offsetHeight, e.clientY - drag.dy));
    fab.style.left = x + 'px'; fab.style.top = y + 'px'; fab.style.right = 'auto'; fab.style.bottom = 'auto';
  });
  fab.addEventListener('pointerup', () => {
    if (!drag) return;
    drag = null;
    if (moved) {
      try { localStorage.setItem('writeFab', JSON.stringify({ x: parseFloat(fab.style.left), y: parseFloat(fab.style.top) })); } catch { /* ignore */ }
    } else { activeRole = null; show('reply', true); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  });
  fab.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activeRole = null; show('reply', true); } });
})();

// LET'S TALK ABOUT IT. A voice agent that floats above the email button on every
// panel and already knows the whole lead: the play, the person, the pains, the
// questions, the call, the emails. The account's agent exists before the page
// opens (voice-agent.js) and the SDK loads in the background, so one click
// connects. Billed by ElevenLabs only while the call is live.
const ELEVEN_SDK = 'https://cdn.jsdelivr.net/npm/@elevenlabs/client@1.39.0/+esm';
let talkSession = null;
function endTalk() {
  const s = talkSession; talkSession = null;
  if (s) s.endSession().catch(() => {});
}
(function talkFab() {
  if (!VOICE_ON || LEAD.demo || SHARED || !LEAD.account_id) return;
  const fab = el('button', 'talk-fab');
  fab.type = 'button';
  const label = el('span', 'tf-text', 'Getting the voice ready...');
  fab.append(el('span', 'tf-dot'), label);
  fab.setAttribute('aria-live', 'polite');
  document.body.append(fab);

  let ready = null;        // { agent_id, rep_voice } once fetched
  let sdk = null;
  let wantStart = false;   // clicked before it was ready: start the moment it is
  let state = 'loading';
  const set = (s, text) => { state = s; fab.dataset.state = s; label.textContent = text; };
  set('loading', 'Getting the voice ready...');

  const start = async () => {
    set('connecting', 'Connecting...');
    // One live voice at a time: a drill or partner widget elsewhere is closed.
    for (const w of document.querySelectorAll('elevenlabs-convai')) w.remove();
    try {
      talkSession = await sdk.Conversation.startSession({
        agentId: ready.agent_id,
        dynamicVariables: { rep_voice: ready.rep_voice || '' },
        onConnect: () => set('listening', 'Listening. Tap to hang up'),
        onModeChange: ({ mode }) => { if (talkSession) set(mode === 'speaking' ? 'speaking' : 'listening', mode === 'speaking' ? 'Talking. Tap to hang up' : 'Listening. Tap to hang up'); },
        onDisconnect: () => { talkSession = null; set('idle', "Let's talk about it"); },
        onError: (m) => console.warn('[talk]', m),
      });
    } catch (e) {
      talkSession = null;
      const denied = /permission|notallowed|denied/i.test(String(e && (e.name || e.message)));
      set('error', denied ? 'Allow the microphone to talk' : "Voice did not connect. Tap to retry");
    }
  };

  fab.addEventListener('click', () => {
    if (talkSession) { endTalk(); set('idle', "Let's talk about it"); return; }
    if (state === 'connecting') return;
    if (!ready || !sdk) { wantStart = true; set('loading', 'Almost ready...'); return; }
    start();
  });

  // Both in the background from page load: the agent id and the SDK.
  Promise.all([
    fetch('/api/sdr/voice-agent', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account_id: LEAD.account_id }),
    }).then(async r => { const d = await r.json(); if (!r.ok || !d.agent_id) throw new Error(d.error || r.statusText); return d; }),
    import(ELEVEN_SDK),
  ]).then(([d, mod]) => {
    ready = d; sdk = mod;
    set('idle', "Let's talk about it");
    if (wantStart) { wantStart = false; start(); }
  }).catch((e) => {
    console.warn('[talk] unavailable:', e.message);
    set('off', 'Voice unavailable');
    fab.title = String(e.message || '');
  });
})();

// Number keys switch panels. A rep mid-call should not have to aim a mouse — but
// never while they are typing into the Push Back Box.
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
  const btn = $$('.navbtn').find(b => $('kbd', b).textContent === e.key);
  if (btn) { e.preventDefault(); show(btn.dataset.panel); }
});

// Closing one. The six outcomes are three different claims, so the form groups
// them that way rather than offering one flat list where "we walked away" sits
// beside "they bought from someone else".
function closeCard(o) {
  const n = el('div', 'node live');
  n.append(el('div', 'coord now', 'open'));
  n.append(el('h3', '', o.strategy_title || 'Untitled play'));
  const tags = el('div');
  if (o.target_persona) tags.append(el('span', 'chip hot', o.target_persona));
  if (o.pain_anchor) tags.append(el('span', 'chip', o.pain_anchor));
  if (o.opportunity_score != null) tags.append(el('span', 'chip', `opened at ${o.opportunity_score}`));
  n.append(tags);

  const form = el('div', 'close-form');
  form.append(el('p', 'meta', 'How did it end?'));

  const stage = el('select', 'dx-select');
  stage.append(el('option', '', 'How far did it get?'));
  for (const st of (LEAD.stages || [])) {
    const opt = el('option', '', st.replace(/_/g, ' '));
    opt.value = st;
    stage.append(opt);
  }

  const competitor = el('input', 'dx-input');
  competitor.type = 'text';
  competitor.placeholder = 'Which competitor?';
  competitor.hidden = true;

  const msg = el('p', 'meta');

  const groups = [
    ['won', 'Won'],
    ['lost', 'They decided against us'],
    ['no_decision', 'No decision was reached'],
  ];
  for (const [cat, label] of groups) {
    const vocab = (LEAD.outcome_vocab || []).filter(v => v.category === cat);
    if (!vocab.length) continue;
    form.append(el('div', 'close-group-label', label));
    const row = el('div', 'row-inline row-wrap');
    for (const v of vocab) {
      const b = el('button', `btn btn-${cat}`, v.id.replace(/^lost_to_/, '').replace(/_/g, ' '));
      b.type = 'button';
      b.title = v.means;
      b.addEventListener('click', async () => {
        // Which competitor is the only part of a competitive loss that can
        // change a battlecard, so it is asked for rather than left blank.
        if (v.requires === 'competitor' && !competitor.value.trim()) {
          competitor.hidden = false;
          competitor.focus();
          msg.textContent = 'Name the competitor. It is the only part of this that changes a battlecard.';
          return;
        }
        b.disabled = true;
        try {
          const r = await fetch(`/api/sdr/opportunity/${o.id}/close`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              outcome: v.id,
              competitor: competitor.value.trim() || null,
              stage_reached: stage.value || null,
            }),
          });
          if (!r.ok) throw new Error((await r.json()).error || r.statusText);
          location.reload();
        } catch (e) {
          b.disabled = false;
          msg.textContent = `Could not record it: ${e.message}`;
        }
      });
      row.append(b);
    }
    form.append(row);
  }
  form.append(stage, competitor, msg);
  n.append(form);
  return n;
}

// ─── PUSH BACK BOX ───────────────────────────────────────────────────────────

const pbInput = $('#pb-input');
const pbSuggest = $('#pb-suggest');
let pbItems = [];
let pbSel = 0;

function renderSuggest(result) {
  pbItems = result.suggestions || [];
  pbSel = 0;
  pbSuggest.replaceChildren();

  if (!pbItems.length) {
    if (result.reason === 'too short') { pbSuggest.hidden = true; return; }
    // The most valuable case: an objection nobody predicted, in their words.
    const b = el('button', 'pb-item new');
    b.type = 'button';
    b.append(el('span', '', `Log "${result.typed}" as new`),
      el('span', 'pb-meta', 'We have never heard this one, and capturing it is how the library learns'));
    b.addEventListener('click', () => commitPushback(null, result.typed));
    pbSuggest.append(b);
    pbSuggest.hidden = false;
    return;
  }

  pbItems.forEach((o, i) => {
    const b = el('button', `pb-item${i === 0 ? ' sel' : ''}`);
    b.type = 'button';
    const s = o.counter_stats || {};
    b.append(el('span', '', o.canonical));
    b.append(el('span', 'pb-meta', s.trusted
      ? `${Math.round((s.confidence || 0) * 100)}% over ${s.trials} calls`
      : 'untested counter'));
    b.addEventListener('click', () => commitPushback(o, pbInput.value));
    pbSuggest.append(b);
  });
  pbSuggest.hidden = false;
}

function commitPushback(objection, typed) {
  pbSuggest.hidden = true;
  pbInput.value = '';

  // Jump to the objection panel with this one first — the counter is the thing
  // they need in the next two seconds.
  if (objection) {
    const list = LEAD.objections || [];
    const idx = list.findIndex(o => o.id === objection.id);
    if (idx > 0) list.unshift(list.splice(idx, 1)[0]);
  }
  current = null;
  show('objections');

  const observation = window.DRiXPushback.commit({
    objection, typed,
    accountId: LEAD.account_id || null,
    servedCounter: objection ? { id: objection.id, served_as: objection.counter_stats?.served_as } : null,
  });

  if (LEAD.demo) { console.log('[pushback] demo, would record', observation); askHowItLanded(null); return; }
  fetch('/api/sdr/pushback', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(observation),
  })
    .then(r => (r.ok ? r.json() : Promise.reject(new Error(r.statusText))))
    // The observation is worthless until someone says how it landed, and the
    // only person who knows is the rep who just heard it. Ask now, while they
    // remember, not in a report nobody opens.
    .then(d => askHowItLanded(d.observation_id))
    .catch(err => console.warn('[pushback] not recorded:', err.message));
}

// ─── HOW DID THAT LAND ───────────────────────────────────────────────────────
//
// Behaviour, never sentiment. A rep is never asked whether it felt like it went
// well: "the prospect seemed receptive" is unfalsifiable, and a library built on
// it produces confident numbers from nothing. These three are things that either
// happened or did not.
//
// Adherence is asked separately and shown rather than assumed. A counter reps
// quietly refuse to say is the fastest signal in the system, and defaulting
// everyone to "I said it" would erase exactly that.

const LANDED = [
  { outcome: 'advanced', label: 'It worked', hint: 'They engaged, asked a follow-up, or the conversation moved on' },
  { outcome: 'neutral', label: 'No change', hint: 'It neither resolved nor hardened' },
  { outcome: 'brushed_away', label: 'It did not work', hint: 'They changed the subject or moved past it' },
  { outcome: 'objection_recurred', label: 'It came back', hint: 'The same objection returned later, reworded' },
];

const ADHERENCE_OPTS = [
  { id: 'used', label: 'I said it' },
  { id: 'adapted', label: 'My own words' },
  { id: 'ignored', label: 'I did not use it' },
];

function askHowItLanded(observationId) {
  const host = $('#pb-landed');
  if (!host) return;
  host.replaceChildren();

  let adherence = 'used';
  host.append(el('div', 'pb-landed-q', 'How did that land?'));

  const adh = el('div', 'row-inline row-wrap');
  for (const a of ADHERENCE_OPTS) {
    const b = el('button', `chip pb-adh${a.id === adherence ? ' sel' : ''}`, a.label);
    b.type = 'button';
    b.addEventListener('click', () => {
      adherence = a.id;
      $$('.pb-adh', host).forEach(x => x.classList.remove('sel'));
      b.classList.add('sel');
    });
    adh.append(b);
  }
  host.append(adh);

  const row = el('div', 'row-inline row-wrap');
  for (const l of LANDED) {
    const b = el('button', 'btn btn-landed', l.label);
    b.type = 'button';
    b.title = l.hint;
    b.addEventListener('click', () => {
      host.replaceChildren(el('p', 'meta', 'Recorded. That is what makes the next one better.'));
      if (LEAD.demo || !observationId) return;
      fetch(`/api/sdr/pushback/${observationId}/outcome`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ outcome: l.outcome, adherence, labeller: 'rep' }),
      }).catch(err => console.warn('[pushback] outcome not recorded:', err.message));
    });
    row.append(b);
  }
  host.append(row);
  host.hidden = false;
}

// A shared page has no Push back box, so every handler here is optional.
pbInput?.addEventListener('input', () => {
  renderSuggest(window.DRiXPushback.rank(LEAD.objections || [], pbInput.value));
});

pbInput?.addEventListener('keydown', (e) => {
  if (pbSuggest.hidden) return;
  const btns = $$('.pb-item', pbSuggest);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    pbSel = (pbSel + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length;
    btns.forEach((b, i) => b.classList.toggle('sel', i === pbSel));
  } else if (e.key === 'Enter') {
    e.preventDefault();
    btns[pbSel]?.click();
  } else if (e.key === 'Escape') {
    pbSuggest.hidden = true;
  }
});

document.addEventListener('click', (e) => {
  if (pbSuggest && !e.target.closest('.pushback')) pbSuggest.hidden = true;
});

// ─── BOOT ────────────────────────────────────────────────────────────────────

async function openHandoffBuild(jobId) {
  const panel = $('#panel');
  const message = el('p', 'meta', 'Loading research progress…');
  panel.replaceChildren(el('h2', '', 'Preparing your Engage lead'), message);
  const url = new URL(location.href);
  url.searchParams.delete('build');
  const saved = el('a', '', 'Open saved lead');
  saved.href = url.href;
  const deadline = Date.now() + 20 * 60 * 1000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch('/api/sdr/setup/' + encodeURIComponent(jobId));
      if (!response.ok) throw Error('Progress is unavailable.');
      const job = await response.json();
      if (job.state === 'done') { location.replace(url.href); return; }
      if (job.state === 'failed') throw Error(job.error || 'The build stopped.');
      message.textContent = job.phase_label || 'Preparing company research and outreach…';
    } catch (err) { message.textContent = err.message; panel.append(saved); return; }
    await new Promise(resolve => setTimeout(resolve, 3000));
  }
  message.textContent = 'The build is taking longer than expected.';
  panel.append(saved);
}
const handoffJob = new URLSearchParams(location.search).get('build');
if (handoffJob) openHandoffBuild(handoffJob);
else show((location.hash || '').slice(1) || 'brief');
