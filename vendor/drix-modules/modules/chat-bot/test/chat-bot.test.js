'use strict';
const test = require('node:test');
const assert = require('node:assert');
const bot = require('../src');

const buyer = bot.buildBuyer({ account: { company_name: 'Example Bank', domain: 'example-bank.com' }, contact: { name: 'Dana', title: 'CFO' }, pain: { title: 'Payment fraud', detail: 'd', owner_says: 'We got burned once.', inertia: 'Vendor fatigue', pull: 'A named owner' }, difficulty: 'hostile' });

test('buyer sheet carries real account data and the difficulty note', () => {
  assert.equal(buyer.you_are.company, 'Example Bank');
  assert.equal(buyer.what_you_think, 'We got burned once.');
  assert.match(buyer.how_you_are_today, /interrupts/);
});
test('buyer turn returns the say field, trimmed; null when empty', async () => {
  const r = await bot.run({ action: 'buyer', drill: 'objection', subject: 'We already have an MSP', buyer, history: [] }, { callLLM: async () => ({ say: '  Not interested.  ' }) });
  assert.equal(r.say, 'Not interested.');
  assert.equal((await bot.run({ action: 'buyer', drill: 'pitch', buyer }, { callLLM: async () => ({}) })).say, null);
});
test('grade: mechanical checks run without a model and say so', async () => {
  const g = await bot.run({ action: 'grade', drill: 'question', buyerSaid: 'We are fine.', answer: 'How have you handled the last audit?', title: 'CFO' }, {});
  assert.equal(g.graded_by, 'mechanical only');
  assert.ok(g.criteria.every((c) => c.kind === 'mechanical'));
});
test('grade: model criteria merge in and the attempt is stored', async () => {
  const practiceStore = bot.memoryPracticeStore();
  const callLLM = async () => ({ criteria: [{ id: 'answered_it', pass: true, detail: 'ok' }, { id: 'within_claims', pass: false, detail: 'claimed 24/7' }], strongest: 's', weakest: 'w', better: 'b' });
  const g = await bot.run({ action: 'grade', drill: 'objection', buyerSaid: 'x', answer: 'We watch alerts at 3am.', proofPoints: ['Business-hours monitoring'], record: { rep_email: 'rep@example.com', subject: 'x' } }, { callLLM, practiceStore });
  assert.equal(g.graded_by, 'mechanical + model');
  assert.equal(practiceStore.rows.length, 1);
  assert.equal(practiceStore.rows[0].out_of, g.of);
  const weak = await bot.run({ action: 'weak', rep_email: 'rep@example.com' }, { practiceStore });
  assert.equal(weak.length, 1);
});
test('chat sends system + last 20 turns + message through the injected completer', async () => {
  let seen;
  const history = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `t${i}` }));
  const r = await bot.run({ action: 'chat', context: 'ACCT', message: 'what now?', history }, { complete: async (m) => { seen = m; return 'answer'; } });
  assert.equal(r.text, 'answer');
  assert.equal(seen.length, 22);
  assert.match(seen[0].content, /ACCOUNT INTELLIGENCE:\nACCT/);
  assert.equal(seen.at(-1).content, 'what now?');
});
test('discuss scrubs em dashes and asks for an opening read when the message is empty', async () => {
  let seen;
  const r = await bot.run({ action: 'discuss', context: 'c', brief: 'b', stance: 'hostile' }, { complete: async (m) => { seen = m; return 'This is weak — find the pain.'; } });
  assert.ok(!/[—–]/.test(r.text));
  assert.match(seen.at(-1).content, /honest first read/);
  assert.match(seen[0].content, /YOUR STANCE: hostile/);
});
test('pg store: record and weakSpots issue the expected SQL and tolerate no pool', async () => {
  const calls = [];
  const pool = { query: async (sql, args) => { calls.push([sql, args]); return { rows: [{ id: 7 }] }; } };
  const s = bot.pgPracticeStore(pool);
  assert.equal(await s.record({ drill: 'pitch', criteria: [{ id: 'x' }] }), 7);
  assert.match(calls[0][0], /INSERT INTO sdr_practice/);
  assert.equal(calls[0][1].length, 12);
  assert.deepEqual(await bot.pgPracticeStore(null).weakSpots('a'), []);
});
test('leadBrief and buildAgentContext render from the shapes Engage stores', () => {
  const ctx = bot.buildAgentContext({ account: { company_name: 'Example Bank', domain: 'example-bank.com' }, signals: [], card: { why_now: 'wn', objections: [{ objection: 'We have an MSP', counter_points: ['a', 'b'], grounded_in: 'general' }] }, solution: { name: 'S', summary: 'x', proof_points: ['p1'] } });
  assert.match(ctx, /DETECTED SIGNALS: none/);
  assert.match(ctx, /We have an MSP/);
  assert.match(bot.leadBrief({ strategies: [{ id: 's1', title: 'Play' }], chosen_strategy_id: 's1' }), /THE CHOSEN STRATEGY/);
});
test('unknown action throws', async () => { await assert.rejects(() => bot.run({ action: 'x' }), /action must be/); });
