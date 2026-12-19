'use strict';
// Needs a checkout of DRiX-Engage main: ENGAGE_DIR=/path/to/DRiX-Engage npm test. Skipped without it.
const test = require('node:test'); const assert = require('node:assert/strict');
const { spawnSync } = require('child_process'); const path = require('path');
const E = process.env.ENGAGE_DIR;
const opts = { skip: E ? false : 'ENGAGE_DIR not set' };
test('every lifted file and block equals DRiX-Engage main', opts, () => {
  const r = spawnSync('node', [path.join(__dirname, '..', 'scripts', 'verify-engage.js'), E], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
test('the build sends the same requests and returns the same result as Engage (ndbt.com + guardz.com)', opts, () => {
  const dir = path.join(__dirname, '..', 'scripts', 'equivalence'); const out = require('os').tmpdir();
  const env = { ...process.env, ENGAGE_DIR: E, OPENROUTER_API_KEY: 'test', OPENROUTER_MODEL_ID: 'test/model', TDE_API_KEY: 'test', TDE_BASE_URL: 'http://tde.test', SDR_API_KEY: 'test' };
  for (const side of ['engage', 'modules']) {
    const r = spawnSync('node', ['-r', './stub.js', 'run.js', side], { cwd: dir, env: { ...env, EQ_OUT: path.join(out, side + '.json') }, encoding: 'utf8', timeout: 170000 });
    assert.equal(r.status, 0, r.stderr);
  }
  const c = spawnSync('node', ['compare.js', path.join(out, 'engage.json'), path.join(out, 'modules.json')], { cwd: dir, encoding: 'utf8' });
  assert.equal(c.status, 0, c.stdout);
});
