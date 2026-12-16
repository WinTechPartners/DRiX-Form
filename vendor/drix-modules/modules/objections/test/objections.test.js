const test = require('node:test'); const assert = require('node:assert/strict');
const m = require('..');
test('a 1-for-1 counter never outranks 40-for-60 (Wilson lower bound)', () => {
  assert.ok(m.wilsonLowerBound(1, 1) < m.wilsonLowerBound(40, 60));
});
test('rank puts the matching pre-written counter first; unknown action rejected', async () => {
  // shape copied from rank()'s own doc comment: { id, canonical, variants[], triggers[], prior, predicted_for_account }
  const objs = [{ id: 'a', canonical: 'we already have a SOC', variants: ['we have a security operations center'], triggers: ['soc'], prior: 0.3 }, { id: 'b', canonical: 'no budget this year', variants: [], triggers: ['budget'], prior: 0.3 }];
  const r = await m.run({ action: 'rank', objections: objs, typed: 'already have SOC' });
  assert.ok(r.suggestions.length, 'rank returned suggestions'); assert.equal(r.suggestions[0].id, 'a');
  await assert.rejects(m.run({ action: 'nope' }), /action must be/);
});

// ---- objection writer (moved from Engage plays.js) ----
// Fixture shape copied from the declared JSON shape in writer.js (itself copied from plays.js CARD_JSON_SHAPE):
// {objection, really_means, counter_points[], then_ask, if_they_hold_points[], grounded_in}
const W = require('../src/writer');
const { checkPresumptions } = require('@drix/consequence');
const mk = (extra = {}) => ({ objection: 'We already have an MSP.', really_means: 'I do not want to run a project.', counter_points: ['their MSP covers uptime, not 3am alerts'], then_ask: 'Who sees an alert at 3am today?', if_they_hold_points: ['stop pushing', 'ask who owns it'], grounded_in: 'general', ...extra });
const input = { account: { domain: 'example-bank.com', company_name: 'Example Bank' }, solution: { name: 'X', summary: 's' } };

test('writer: returns up to five normalised objections', async () => {
  const callLLM = async () => ({ objections: Array.from({ length: 7 }, () => mk()) });
  const r = await W.writeObjections(input, { callLLM, check: checkPresumptions });
  assert.equal(r.objections.length, 5);
  assert.deepEqual(Object.keys(r.objections[0]).sort(), [...W.FIELDS].sort());
});
test('writer: a bullet that presumes team size is repaired, not shipped', async () => {
  let n = 0;
  const callLLM = async (p) => (n++ === 0
    ? { objections: [mk({ counter_points: ['A small team cannot watch alerts around the clock', 'their MSP covers uptime, not 3am alerts'] })] }
    : { fixed: [{ i: 0, point: 'a team cannot cover 3am without dedicated coverage' }] });
  const r = await W.writeObjections(input, { callLLM, check: checkPresumptions });
  assert.equal(r.repair.repaired, 1);
  assert.ok(r.objections[0].counter_points.includes('a team cannot cover 3am without dedicated coverage'));
  assert.equal(checkPresumptions({ x: r.objections[0].counter_points }).length, 0);
});
test('writer: when repair fails the presuming bullet is dropped', async () => {
  let n = 0;
  const callLLM = async () => { if (n++ === 0) return { objections: [mk({ counter_points: ['banks your size usually have someone', 'ask who owns it'] })] }; throw new Error('down'); };
  const r = await W.writeObjections(input, { callLLM, check: checkPresumptions });
  assert.equal(r.repair.dropped, 1);
  assert.deepEqual(r.objections[0].counter_points, ['ask who owns it']);
});
test('writer: unusable model output returns null; missing LLM throws', async () => {
  assert.equal(await W.writeObjections(input, { callLLM: async () => ({}), check: checkPresumptions }), null);
  await assert.rejects(() => W.writeObjections(input, { check: checkPresumptions }), /callLLM must be injected/);
});
