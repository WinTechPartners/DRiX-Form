'use strict';
// FIXTURES, NOT RESEARCH. Synthetic stand-ins shaped like TDE's output (company-profile.js normalizeProfile,
// tde-client.js reconstruct) so both sides can run offline. Nothing here is a claim about the real companies.
const atoms = (n, prefix) => Array.from({ length: n }, (_, i) => ({
  atomId: `${prefix}-${i + 1}`, atomType: i % 3 ? 'fact' : 'claim', text: `[fixture] ${prefix} atom ${i + 1}: a sentence the research supplied.`, sourceUrl: `https://${prefix}.example/page-${i + 1}`,
}));
const profile = {
  schema_version: 1, company_name: 'NDBT', website: 'https://ndbt.com/',
  description: '[fixture] NDBT is a regional business with several branches that serves local customers.',
  one_liner: '[fixture] A regional business.', industry: 'Financial Services', subindustry: 'Community banking',
  city: 'Fargo', state: 'North Dakota', country: 'United States', employee_estimate: 180, employee_range: null, founded: null,
  products_services: ['[fixture] accounts', '[fixture] lending'], target_customers: '[fixture] local households and businesses',
  markets_served: ['North Dakota'], partnerships: [], leadership: [{ name: 'Alex Fixture', title: 'Chief Executive Officer' }],
  sources: [{ url: 'https://ndbt.com/about', title: 'About' }], researched_at: '2026-12-01T00:00:00Z', gaps: [], source: 'tde', status: 'complete',
};
const digest = '[fixture] Guardz is a cybersecurity platform sold through managed service providers. '.repeat(8);
module.exports.ndbt = {
  tde(path, body) {
    if (/^\/intel\/research\/company/.test(path)) return { source: 'tde', company_name: 'NDBT', atoms: atoms(30, 'ndbt'), profile };
    if (/^\/collections\/[^/]+$/.test(path)) return { id: path.split('/')[2], stats: { atomCount: 40 } };
    if (/^\/reconstruct\//.test(path)) return { output: digest, atoms_used: atoms(6, 'guardz'), confidence: 0.8, gaps: [] };
    if (/^\/direction/.test(path)) return null;
    return {};
  },
};
