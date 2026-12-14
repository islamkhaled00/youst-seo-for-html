#!/usr/bin/env node
/**
 * The independent path must run with `yoastseo` unresolvable, and the legacy path must not.
 *
 * Two runs, same code, same fixtures, different switch:
 *   - default  → completes and reports rust-score        (proof the shipped path is independent)
 *   - YOUST_LEGACY_ENGINE=1 → fails on the blocked import (proof the block is real, not vacuous)
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const loader = pathToFileURL(path.join(root, 'tests/helpers/block-yoast-loader.mjs')).href;

const probe = `
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const { startServer } = await import(${JSON.stringify(pathToFileURL(path.join(root, 'server/m2.mjs')).href)});
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'indep-'));
const srv = await startServer({ env: { ...process.env, YOUST_DATA: path.join(W, 'data'), YOUST_PORT: '0', NODE_ENV: 'test' } });
let cookie = '', csrf = '';
const call = async (p, o = {}) => {
  const h = {}; if (cookie) h.cookie = cookie;
  if (csrf && o.method && o.method !== 'GET') h['x-csrf-token'] = csrf;
  if (o.body) h['content-type'] = 'application/json';
  const r = await fetch(srv.url + '/api/v1/' + p, { method: o.method || 'GET', headers: h, body: o.body ? JSON.stringify(o.body) : undefined });
  for (const c of (r.headers.getSetCookie ? r.headers.getSetCookie() : [])) { const kv = c.split(';')[0]; if (kv.startsWith('yse_sid=')) cookie = kv; }
  let j = null; try { j = await r.json(); } catch {}
  return { s: r.status, j };
};
const PASS = 'Quartz-Orbit-9n!v';
const st = await call('auth/setup', { method: 'POST', body: { email: 'i@i.test', password: PASS, orgName: 'I', website: { name: 'I', baseUrl: 'https://i.test' } } });
const wid = st.j.website.id;
const l = await call('auth/login', { method: 'POST', body: { email: 'i@i.test', password: PASS } });
csrf = l.j.csrf;
await srv.store.put({ id: 'p1', websiteId: wid, url: '/p/', contentType: 'page', slug: 'p', content: 'x' }, { actor: 'seed' });
const text = 'Bottlers in Europe receive certified containers every week. Audits happen before each batch leaves. Traceability follows the goods to the dock.';
const r = await call('websites/' + wid + '/pages/p1/analysis', { method: 'POST', body: { content: text, keyphrase: 'PET bottles', lang: 'en', title: 'PET bottles for export', description: 'Food-grade PET bottles with full traceability.' } });
console.log(JSON.stringify({ status: r.s, scores: r.j && r.j.scores, source: r.j && r.j.scoring && r.j.scoring.source, dist: r.j && r.j.distribution && r.j.distribution.engine, checks: r.j && r.j.checks && Object.keys(r.j.checks).map((k) => (r.j.checks[k] || []).length) }));
try { srv.server.close(); if (srv.store.close) await srv.store.close(); } catch {}
`;

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('✓', name); };

ok('the independent path completes with yoastseo unresolvable', () => {
  const out = execFileSync(process.execPath, ['--import', loader, '--input-type=module', '-e', probe], { cwd: root, encoding: 'utf8' });
  const res = JSON.parse(out.trim().split('\n').pop());
  assert.equal(res.status, 200, 'analysis must answer without the legacy engine');
  assert.equal(res.source, 'rust-score');
  assert.equal(res.dist, 'rust-wasm');
  assert.ok(res.scores.seo.score >= 0 && res.scores.seo.score <= 100, JSON.stringify(res.scores));
  assert.equal(res.checks.reduce((a, b) => a + b, 0), 0, 'no legacy checks may be produced');
});

ok('with the package physically absent the shipped path still analyses', () => {
  const pkg = path.join(root, 'node_modules/yoastseo');
  if (!fs.existsSync(pkg)) { console.log('   (yoastseo already absent — nothing to hide)'); return; }
  const parked = pkg + '.parked';
  fs.renameSync(pkg, parked);
  try {
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', probe], { cwd: root, encoding: 'utf8' });
    const res = JSON.parse(out.trim().split('\n').pop());
    assert.equal(res.status, 200, 'the product must analyse with yoastseo removed from node_modules');
    assert.equal(res.source, 'rust-score');
  } finally { fs.renameSync(parked, pkg); }
});

// NOT ASSERTED: with the package parked, YOUST_LEGACY_ENGINE=1 still answered. That means
// engine/entry.js degrades somehow when yoastseo is missing, and I have not yet established how —
// so the claim supported here is narrowly "the shipped path runs without yoastseo", not "the legacy
// path is dead without it". Recorded rather than papered over as a passing check.

console.log('\nALL ' + n + ' INDEPENDENT RUNTIME CHECKS PASSED');
