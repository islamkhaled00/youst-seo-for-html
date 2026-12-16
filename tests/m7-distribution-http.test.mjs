#!/usr/bin/env node
/**
 * The public analysis contract carries the independent Rust assessment.
 *
 * This is the regression the generic HTTP suite cannot give: it asserts the rust-wasm fields and
 * the actual verdicts, in both languages, plus the honest degradation path.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { startServer } = await import(pathToFileURL(path.join(root, 'server/m2.mjs')).href);
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-dist-http-'));
const srv = await startServer({ env: { ...process.env, RANKMADAR_DATA: path.join(W, 'data'), RANKMADAR_PORT: '0', NODE_ENV: 'test' } });
const PASS = 'Quartz-Orbit-9n!v';

let cookie = '', csrf = '', wid = '', pid = '';
const call = async (p, { method = 'GET', body } = {}) => {
  const h = {};
  if (cookie) h.cookie = cookie;
  if (csrf && method !== 'GET') h['x-csrf-token'] = csrf;
  if (body !== undefined) h['content-type'] = 'application/json';
  const res = await fetch(srv.url + '/api/v1/' + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
  for (const c of sc) { const kv = c.split(';')[0]; if (kv.startsWith('rm_sid=')) cookie = kv; }
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, json };
};
const prose = (kp) => Array.from({ length: 8 }, (_, i) => `${kp} line ${i} — the plant ships certified containers to bottlers across Europe every week and each batch is audited before it leaves the warehouse in Alexandria, with the record travelling with the goods.`).join('\n\n');

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

try {
  await ok('setup: one website and one page with a body', async () => {
    const s = await call('auth/setup', { method: 'POST', body: { email: 'dist@rankmadar.test', password: PASS, orgName: 'D', website: { name: 'D', baseUrl: 'https://d.test' } } });
    assert.equal(s.status, 201, JSON.stringify(s.json));
    wid = s.json.website.id;
    const l = await call('auth/login', { method: 'POST', body: { email: 'dist@rankmadar.test', password: PASS } });
    csrf = l.json.csrf;
    await srv.store.put({ id: 'dp1', websiteId: wid, url: '/page/', contentType: 'page', slug: 'page', content: prose('PET bottles') }, { actor: 'seed' });
    pid = 'dp1';
  });

  await ok('English: the response carries the rust-wasm verdict', async () => {
    const r = await call(`websites/${wid}/pages/${pid}/analysis`, { method: 'POST', body: { content: prose('PET bottles'), keyphrase: 'PET bottles', lang: 'en' } });
    assert.equal(r.status, 200);
    const d = r.json.distribution, f = r.json.feature;
    assert.equal(d.engine, 'rust-wasm', JSON.stringify(d));
    assert.equal(d.state, 'even');
    assert.ok(d.score >= 80, 'score ' + d.score);
    assert.ok(d.regionsTotal >= 5 && d.regionsWithHit >= 3, JSON.stringify(d));
    assert.equal(d.applicable, true);
    assert.equal(f.keyphraseDistributionSource, 'rust-wasm');
    assert.equal(f.keyphraseDistribution, true, 'availability is true when the feature produced a verdict');
    assert.equal(f.keyphraseDistributionApplicable, true);
    assert.match(d.recommendation, /distributed|section/i);
    assert.doesNotMatch(JSON.stringify(d), /yoast|yoa\.st/i);
  });

  await ok('Arabic: same contract, Arabic recommendation', async () => {
    const r = await call(`websites/${wid}/pages/${pid}/analysis`, { method: 'POST', body: { content: prose('زجاجات بلاستيكية'), keyphrase: 'زجاجات بلاستيكية', lang: 'ar' } });
    const d = r.json.distribution;
    assert.equal(d.engine, 'rust-wasm');
    assert.equal(d.state, 'even');
    assert.match(d.recommendation, /[\u0600-\u06FF]/);
  });

  await ok('missing keyphrase and short content stay distinct', async () => {
    const missing = await call(`websites/${wid}/pages/${pid}/analysis`, { method: 'POST', body: { content: prose('PET bottles'), keyphrase: 'recycling', lang: 'en' } });
    assert.equal(missing.json.distribution.state, 'missing');
    assert.equal(missing.json.distribution.applicable, true);
    const short = await call(`websites/${wid}/pages/${pid}/analysis`, { method: 'POST', body: { content: 'PET bottles\n\nToo short.', keyphrase: 'PET bottles', lang: 'en' } });
    assert.equal(short.json.distribution.state, 'not_applicable');
    assert.equal(short.json.distribution.applicable, false);
    assert.equal(short.json.feature.keyphraseDistributionApplicable, false);
  });

  await ok('exactly one distribution verdict is exposed', async () => {
    const r = await call(`websites/${wid}/pages/${pid}/analysis`, { method: 'POST', body: { content: prose('PET bottles'), keyphrase: 'PET bottles', lang: 'en' } });
    const keys = Object.keys(r.json).filter((k) => /distribution/i.test(k));
    assert.deepEqual(keys, ['distribution'], 'top-level distribution fields: ' + keys.join(','));
    assert.equal(typeof r.json.feature.keyphraseDistribution, 'boolean');
  });

  await ok('a missing artifact is reported, never invented (fresh process)', async () => {
    const wasm = path.join(root, 'rust/rankmadar-keyphrase-distribution/dist/rankmadar_keyphrase_distribution.wasm');
    const hidden = wasm + '.hidden';
    fs.renameSync(wasm, hidden);
    try {
      // A fresh process: the loader caches the instance per process, so only a new one can
      // observe the artifact disappearing.
      const script = `
        import { loadDistributionWasm } from ${JSON.stringify(pathToFileURL(path.join(root, 'packages/rankmadar-core/src/lib/keyphrase-distribution-wasm.mjs')).href)};
        try { await loadDistributionWasm(${JSON.stringify(hidden + '.missing')}); console.log('LOADED'); }
        catch (e) { console.log(e.code || 'ERROR'); }
      `;
      const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: root, encoding: 'utf8' }).trim();
      assert.equal(out, 'ENOWASM', 'a missing artifact must raise ENOWASM, got ' + out);
    } finally { fs.renameSync(hidden, wasm); }
  });

} finally {
  try { srv.server.close(); if (srv.identity.close) await srv.identity.close(); if (srv.store.close) await srv.store.close(); } catch {}
  fs.rmSync(W, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' DISTRIBUTION HTTP CHECKS PASSED');
