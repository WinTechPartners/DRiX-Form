// node -r ./stub.js run.js <engage|modules> <outfile>   (stub.js writes the captured calls to EQ_OUT on exit)
'use strict';
const side = process.argv[2];
const root = side === 'engage' ? process.env.ENGAGE_DIR : require('path').join(__dirname, '..', '..');
const hydrate = side === 'engage' ? require(root + '/hydrate.js') : require(root + '/modules/pipeline/src/hydrate.js');
const input = {
  url: 'https://ndbt.com', company_name: 'NDBT', solution_url: 'https://guardz.com',
  contact: { name: 'Alex Fixture', title: 'Chief Executive Officer' },
  deliverables: { drip: true, questions: true, linkedin: true, calls: true, card: true, landing: true },
};
hydrate.hydrate(input).then((out) => { require('fs').writeFileSync(process.env.EQ_OUT.replace('.json', '.result.json'), JSON.stringify(out, null, 1)); })
  .catch((e) => { console.error('hydrate failed:', e.message); process.exitCode = 1; });
