// Every module must have a contract, export run(), match its contract name, and
// declare how it deploys. Run: npm run check
'use strict';
const fs = require('fs'), path = require('path');
const dir = path.join(__dirname, '..', 'modules');
let bad = 0;
for (const n of fs.readdirSync(dir)) {
  const p = path.join(dir, n); const errs = [];
  for (const f of ['contract.json', 'src/index.js', 'server.js', 'railway.json']) if (!fs.existsSync(path.join(p, f))) errs.push(`missing ${f}`);
  if (!errs.length) {
    const c = require(path.join(p, 'contract.json')), m = require(p);
    if (c.name !== n) errs.push(`contract name ${c.name} != directory ${n}`);
    if (!/^\d+\.\d+\.\d+$/.test(c.version)) errs.push('bad version');
    if (typeof m.run !== 'function') errs.push('no run()');
    if (m.contract !== c && JSON.stringify(m.contract) !== JSON.stringify(c)) errs.push('index does not export its contract');
    if (!fs.readdirSync(path.join(p, 'test')).some((f) => f.endsWith('.test.js'))) errs.push('no tests');
  }
  console.log(`${errs.length ? 'FAIL' : 'ok  '} ${n}${errs.length ? ': ' + errs.join('; ') : ''}`); bad += errs.length;
}
process.exit(bad ? 1 : 0);
