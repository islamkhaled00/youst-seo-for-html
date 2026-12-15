import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createApi, apiRoutes } from '../server/api-v1.mjs';

const identity = {
  bootstrapped: false,
  state: { websites: [], orgs: [], audit: [], apiKeys: [], users: [], memberships: [], sessions: [], invites: [], resets: [] },
  membershipsOf: () => [], permissionsFor: () => [], websitesFor: () => [],
  verifyApiKey: () => null, validateSession: () => null, verifyAuditChain: () => ({ ok: true, length: 0 }),
};
const store = { list: () => ({ rows: [], total: 0 }), get: () => null, byUrl: () => null, getSite: () => ({ defaults: {}, templates: {} }), history: () => [], put: async () => ({}), rollback: async () => ({}) };

await createApi({ identity, store, config: {} });
const real = apiRoutes();

const spec = fs.readFileSync(new URL('../docs/openapi.yaml', import.meta.url), 'utf8');
const documented = [];
let current = null;
for (const line of spec.split('\n')) {
  const p = /^  (\/[A-Za-z0-9_{}\/-]+):\s*$/.exec(line);
  if (p) { current = p[1]; continue; }
  const m = /^    (get|post|put|patch|delete):\s*$/.exec(line);
  if (m && current) documented.push({ method: m[1].toUpperCase(), path: current });
}

const norm = (p) => p.replace(/:[^/]+/g, '{}').replace(/\{[^}]+\}/g, '{}');
const key = (r) => r.method + ' ' + norm(r.path);
const realSet = new Set(real.map(key));
const docSet = new Set(documented.map(key));

const missingInSpec = [...realSet].filter((k) => !docSet.has(k));
const phantomInSpec = [...docSet].filter((k) => !realSet.has(k));

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('✓', name); };

ok('every real route is documented', () => {
  assert.deepEqual(missingInSpec, [], 'undocumented routes: ' + missingInSpec.join(', '));
});

ok('the spec documents nothing that does not exist', () => {
  assert.deepEqual(phantomInSpec, [], 'phantom routes: ' + phantomInSpec.join(', '));
});

ok('every protected route names a permission', () => {
  // `github/webhook` is deliberately permission-free: GitHub cannot present a session or an API
  // key, so its authentication is the HMAC-SHA256 of the raw body (verified before parsing).
  // Everything else without a permission must be a pre-authentication or session-only route.
  const unprotected = real.filter((r) => !r.permission && !/^\/?(health|ready|auth\/|organizations|websites|jobs|redirects|sitemaps|reports|github\/webhook)/.test(r.path));
  assert.deepEqual(unprotected.map(key), [], 'unprotected: ' + unprotected.map(key).join(', '));
});

console.log('\nALL ' + n + ' CHECKS PASSED · routes ' + real.length + ' · documented ' + documented.length);
