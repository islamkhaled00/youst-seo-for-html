#!/usr/bin/env node
/**
 * M3 acceptance on a PostgreSQL-backed RankMadar host: the installer must produce a
 * configuration a real PostgreSQL host can start with, using the variable names
 * it generates — and the host must serve, not merely exist.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const url = process.env.DATABASE_URL;
if (!url) { console.log('SKIPPED — no DATABASE_URL'); process.exit(3); }
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const runtimeUrl = process.env.DATABASE_URL_RUNTIME || url;
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-instpg-'));

const { main: installMain, plan } = await import(pathToFileURL(path.join(root, 'packages/rankmadar-installer/src/index.mjs')).href);
execFileSync('node', [path.join(root, 'packages/rankmadar-auth/src/migrate.mjs'), '--url', url], { stdio: 'ignore' });
// the SEO store schema + its RLS grants, exactly as a deployment does before the first start
const { openStore } = await import(pathToFileURL(path.join(root, 'packages/rankmadar-store/src/index.mjs')).href);
const storeInit = await openStore(url);
if (storeInit.close) await storeInit.close();
execFileSync('node', [path.join(root, 'scripts/apply-seo-rls.mjs')], { env: Object.assign({}, process.env, { DATABASE_URL: url }), stdio: 'ignore' });

const SITE = path.join(work, 'site');
fs.mkdirSync(path.join(SITE, 'dist'), { recursive: true });
fs.writeFileSync(path.join(SITE, 'dist', 'index.html'), '<!DOCTYPE html><html><head><title>Home</title></head><body><h1>Home</h1></body></html>');

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

await ok('the installer writes a config a PostgreSQL host can consume', async () => {
  assert.equal(await installMain(['--root', SITE, '--base', 'https://pg.e2e.test', '--name', 'PG Site', '--apply']), 0);
  const cfg = JSON.parse(fs.readFileSync(path.join(SITE, '.rankmadar', 'config.json'), 'utf8'));
  assert.equal(cfg.kind, 'static');
  const env = fs.readFileSync(path.join(SITE, '.rankmadar', 'env.example'), 'utf8');
  for (const key of ['RANKMADAR_DATA', 'RANKMADAR_STORAGE', 'RANKMADAR_IDENTITY', 'RANKMADAR_PUBLIC_URL']) assert.match(env, new RegExp('^' + key + '=', 'm'), 'env.example must name ' + key);
  assert.doesNotMatch(env, /:\/\/[^\s]*:[^\s]*@/, 'no credentials in the generated env');
});

const { startServer } = await import(pathToFileURL(path.join(root, 'server/m2.mjs')).href);
const env = {
  ...process.env,
  RANKMADAR_DATA: path.join(SITE, '.rankmadar', 'data'),
  RANKMADAR_STORAGE: runtimeUrl,
  RANKMADAR_IDENTITY: 'postgres',
  RANKMADAR_ENSURECHEMA: '0',
  RANKMADAR_PUBLIC_URL: 'https://pg.e2e.test',
  RANKMADAR_PORT: '0',
};
let srv;
const call = async (p, o = {}) => fetch(srv.url + '/api/v1/' + p, o);
try {
  srv = await startServer({ env });
  let cookie = '', csrf = '';

  await ok('the host starts from the installed data directory and is ready', async () => {
    const r = await fetch(srv.url + '/readyz');
    assert.equal(r.status, 200, await r.text());
    assert.ok(fs.existsSync(path.join(SITE, '.rankmadar', 'data')), 'the data directory named by the installer exists');
  });

  await ok('setup + login + an authenticated page list work on that host', async () => {
    const s = await call('auth/setup', { method: 'POST', body: JSON.stringify({ email: 'pg@e2e.test', password: 'Quartz-Orbit-9n!v', orgName: 'PG', website: { name: 'PG' } }), headers: { 'content-type': 'application/json' } });
    const sj = await s.json();
    assert.equal(s.status, 201, JSON.stringify(sj));
    const site = sj.website.id;
    const l = await call('auth/login', { method: 'POST', body: JSON.stringify({ email: 'pg@e2e.test', password: 'Quartz-Orbit-9n!v' }), headers: { 'content-type': 'application/json' } });
    const lj = await l.json();
    assert.equal(l.status, 200, JSON.stringify(lj));
    cookie = (l.headers.get('set-cookie') || '').split(';')[0];
    csrf = lj.csrf;
    const list = await call('websites/' + site + '/pages', { headers: { cookie } });
    assert.equal(list.status, 200);
    assert.deepEqual((await list.json()).rows, [], 'a fresh PostgreSQL site has no pages yet');
    const put = await call('websites/' + site + '/pages/not-there', { method: 'PUT', body: JSON.stringify({ title: 'x' }), headers: { 'content-type': 'application/json', cookie, 'x-csrf-token': csrf } });
    assert.equal(put.status, 404, 'writes stay website-scoped');
  });
} finally {
  try { if (srv) { srv.server.close(); await srv.identity.close(); await srv.store.close(); if (srv.limiter && srv.limiter.close) await srv.limiter.close(); } } catch {}
  fs.rmSync(work, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' POSTGRES INSTALL CHECKS PASSED');
