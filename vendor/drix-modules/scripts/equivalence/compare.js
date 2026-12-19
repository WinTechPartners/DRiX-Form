// node compare.js <engage.json> <modules.json>: same requests to the model and to TDE, same result.
'use strict';
const fs = require('fs'), crypto = require('crypto');
const [a, b] = process.argv.slice(2).map((f) => ({ cap: JSON.parse(fs.readFileSync(f)), res: JSON.parse(fs.readFileSync(f.replace('.json', '.result.json'))) }));
const key = (c) => crypto.createHash('sha1').update(JSON.stringify(c)).digest('hex').slice(0, 10) + ' ' + (c.system || c.path || c.url || '').slice(0, 60).replace(/\s+/g, ' ');
const sorted = (x) => x.cap.calls.map(key).sort();
const A = sorted(a), B = sorted(b);
const llm = (x) => x.cap.calls.filter((c) => c.kind === 'llm').length;
console.log(`requests: engage ${A.length} (${llm(a)} to the model), modules ${B.length} (${llm(b)} to the model)`);
const onlyA = A.filter((k) => !B.includes(k)), onlyB = B.filter((k) => !A.includes(k));
console.log(onlyA.length || onlyB.length ? `DIFFERENT requests\n  only Engage: ${onlyA.join('\n    ')}\n  only modules: ${onlyB.join('\n    ')}` : 'every request (model prompts, user payloads, options, TDE calls) is identical');
const volatile = /^(ms|duration|took|built_at|at|started|finished|elapsed|created|updated|generated_at|ts|timestamp)/i;
const strip = (v) => Array.isArray(v) ? v.map(strip) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !volatile.test(k)).map(([k, x]) => [k, strip(x)])) : v;
const ra = JSON.stringify(strip(a.res)), rb = JSON.stringify(strip(b.res));
console.log(ra === rb ? 'hydrate result is identical' : 'RESULT DIFFERS');
if (ra !== rb) { let i = 0; while (ra[i] === rb[i]) i++; console.log('first difference near:', ra.slice(Math.max(0, i - 80), i + 120), '\n vs\n', rb.slice(Math.max(0, i - 80), i + 120)); }
const un = [...new Set(a.cap.unmatched)];
if (un.length) console.log(`note: ${un.length} prompt kinds got the default answer {} (add to answers.js to exercise further):\n  ` + un.map((u) => u.slice(0, 90)).join('\n  '));
process.exit(onlyA.length || onlyB.length || ra !== rb ? 1 : 0);
