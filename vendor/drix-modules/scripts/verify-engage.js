// Proves the modules are Engage's code, not a rewrite.
//   node scripts/verify-engage.js <path-to-DRiX-Engage-checkout>   (checks)
//   node scripts/verify-engage.js <path> --sync                    (re-lifts files from Engage)
// Two kinds of entry in engage-map.json:
//   files:   a module file must equal the Engage file byte for byte, except that require('./x') specifiers
//            are rewritten to package paths (the SPEC table below). Nothing else may differ.
//   glue:    a module file may carry blocks between "// >>> engage:<file>" and "// <<<". Every such block
//            must appear, line for line (indentation ignored), as one contiguous run in that Engage file.
'use strict';
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const eng = process.argv[2];
if (!eng || !fs.existsSync(eng)) { console.error('usage: node scripts/verify-engage.js <DRiX-Engage checkout> [--sync]'); process.exit(2); }
const map = require('../engage-map.json');
const SPEC = map.specifiers;
const rewrite = (src, own = {}) => src.replace(/require\((['"])([^'"]+)\1\)/g, (m, q, s) => { const t = own[s] || SPEC[s]; return t ? `require(${q}${t}${q})` : m; });
const norm = (s) => s.split('\n').map((l) => l.trim()).filter((l) => l !== '');
let bad = 0, n = 0;
for (const f of map.files) {
  const want = rewrite(fs.readFileSync(path.join(eng, f.engage), 'utf8'), f.specifiers);
  const dest = path.join(root, f.module);
  if (process.argv.includes('--sync')) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, want); }
  const have = fs.existsSync(dest) ? fs.readFileSync(dest, 'utf8') : null;
  n++;
  if (have !== want) { bad++; console.log(`DIFF  ${f.module}  !=  ${f.engage}`); }
}
for (const g of map.glue) {
  const text = fs.readFileSync(path.join(root, g), 'utf8');
  const re = /\/\/ >>> engage:(\S+)\n([\s\S]*?)\n\s*\/\/ <<</g; let m, blocks = 0;
  while ((m = re.exec(text))) {
    blocks++; n++;
    const e = norm(fs.readFileSync(path.join(eng, m[1]), 'utf8')).join('\n');
    if (!e.includes(norm(m[2]).join('\n'))) { bad++; console.log(`GLUE  ${g}: block ${blocks} is not a contiguous run of ${m[1]}`); }
  }
  if (!blocks) { bad++; console.log(`GLUE  ${g}: no lifted blocks found`); }
}
console.log(bad ? `${bad} of ${n} differ from Engage` : `all ${n} lifted files and blocks match Engage`);
process.exit(bad ? 1 : 0);
