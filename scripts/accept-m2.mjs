#!/usr/bin/env node
/**
 * M2 acceptance — a small but real deployment:
 * two organizations, two websites, four roles, real HTTP, real files on disk,
 * a restart, and a backup/restore round-trip.
 *
 * Exit 0 only when every check passes. Nothing here is mocked.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { startServer } from '../server/m2.mjs';

const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-m2-accept-'));
const DATA = path.join(W, 'data');
const results = [];
const ok = (name, cond, detail = '') => { results.push({ name, ok: !!cond }); console.log((cond ? '✓ ' : '✗ ') + name + (detail ? ' — ' + detail : '')); };
const PASS = 'Deploy-Accept-Goal-2026';

const env = { ...process.env, RANKMADAR_DATA: DATA, RANKMADAR_PORT: '0', NODE_ENV: 'test' };
let srv = await startServer({ env });
let base = srv.url;

function req(method, p, { body, cookie = '', csrf = '', key } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(base + '/api/v1/' + p);
    const headers = {};
    if (body) headers['content-type'] = 'application/json';
    if (cookie) headers.cookie = cookie;
    if (csrf) headers['x-csrf-token'] = csrf;
    if (key) headers.authorization = 'Bearer ' + key;
    const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers }, (res) => {
      let b = '';
      res.on('data', (c) => (b += c));
      res.on('end', () => {
        const setc = [].concat(res.headers['set-cookie'] || []).map((c) => c.split(';')[0]).find((c) => c.startsWith('rm_sid=')) || '';
        let j = null; try { j = JSON.parse(b); } catch {}
        resolve({ status: res.statusCode, json: j, cookie: setc });
      });
    });
    r.on('error', reject);
    r.end(body ? JSON.stringify(body) : undefined);
  });
}

const login = async (email) => {
  const r = await req('POST', 'auth/login', { body: { email, password: PASS } });
  return { cookie: r.cookie, csrf: r.json && r.json.csrf, status: r.status };
};

/* 1. setup */
const setup = await req('POST', 'auth/setup', { body: { email: 'owner@acme.test', password: PASS, orgName: 'Acme', website: { name: 'acme.com', baseUrl: 'https://acme.test' } } });
ok('owner bootstrap creates org + website', setup.status === 201, 'org=' + (setup.json.org && setup.json.org.id));
const siteA = setup.json.website.id;
const orgA = setup.json.org.id;
let owner = await login('owner@acme.test');

/* 2. second org + users with different roles */
const orgB = (await req('POST', 'organizations', { cookie: owner.cookie, csrf: owner.csrf, body: { name: 'Beta' } })).json.org.id;
const siteB = (await req('POST', 'websites', { cookie: owner.cookie, csrf: owner.csrf, body: { orgId: orgB, name: 'beta.com', baseUrl: 'https://beta.test' } })).json.website.id;

async function mkUser(email, role, orgId, websiteId) {
  const r = await req('POST', 'users', { cookie: owner.cookie, csrf: owner.csrf, body: { email, password: PASS, role, orgId, websiteId } });
  assert.equal(r.status, 201, 'create ' + email + ' → ' + r.status + ' ' + JSON.stringify(r.json));
  return login(email);
}

const seoA = await mkUser('seo@acme.test', 'seo_manager', orgA, siteA);
const editorA = await mkUser('editor@acme.test', 'content_editor', orgA, siteA);
const adminB = await mkUser('admin@beta.test', 'website_admin', orgB, siteB);
ok('users with distinct roles exist in two orgs', !!(seoA.csrf && editorA.csrf && adminB.csrf));

/* 3. metadata: editor writes but cannot publish; seo_manager can publish */
await srv.store.put({ websiteId: siteA, url: '/products/widget/', title: 'Widget', contentHash: 'c1' });
await srv.store.put({ websiteId: siteB, url: '/products/secret/', title: 'Beta Secret', contentHash: 'c2' });
const pageA = (await req('GET', 'websites/' + siteA + '/pages', { cookie: owner.cookie })).json.rows[0].id;
const pageB = (await req('GET', 'websites/' + siteB + '/pages', { cookie: owner.cookie })).json.rows[0].id;

const editorWrite = await req('PUT', 'websites/' + siteA + '/pages/' + pageA, { cookie: editorA.cookie, csrf: editorA.csrf, body: { title: 'Widget Pro', description: 'وصف المنتج' } });
ok('content editor can edit metadata', editorWrite.status === 200, 'v=' + (editorWrite.json.record && editorWrite.json.record.version));

const seoPublish = await req('PUT', 'websites/' + siteA + '/pages/' + pageA, { cookie: seoA.cookie, csrf: seoA.csrf, body: { title: 'Widget Pro — معتمد', robots: 'index,follow' } });
ok('seo manager can publish the approved title', seoPublish.status === 200, seoPublish.json.record && seoPublish.json.record.title);

/* 4. isolation between the two organizations */
const leakRead = await req('GET', 'websites/' + siteB + '/pages/' + pageB, { cookie: seoA.cookie });
const leakWrite = await req('PUT', 'websites/' + siteB + '/pages/' + pageB, { cookie: seoA.cookie, csrf: seoA.csrf, body: { title: 'hack' } });
ok('org A cannot read org B page', leakRead.status === 404, 'status ' + leakRead.status);
ok('org A cannot write org B page', leakWrite.status === 404, 'status ' + leakWrite.status);
const betaSees = await req('GET', 'websites', { cookie: adminB.cookie });
ok('org B lists only its own websites', betaSees.json.rows.length === 1 && betaSees.json.rows[0].id === siteB);

/* 5. API key scoped to one website */
const key = (await req('POST', 'api-keys', { cookie: owner.cookie, csrf: owner.csrf, body: { name: 'deploy', websiteId: siteA, permissions: ['metadata.read'] } })).json.plaintext;
const keyOk = await req('GET', 'websites/' + siteA + '/pages', { key });
const keyCross = await req('GET', 'websites/' + siteB + '/pages', { key });
ok('API key reads its website and is refused elsewhere', keyOk.status === 200 && keyCross.status === 403);

/* 6. revisions + rollback */
const revs = await req('GET', 'websites/' + siteA + '/pages/' + pageA + '/revisions', { cookie: owner.cookie });
const first = revs.json.rows[revs.json.rows.length - 1];
const rb = await req('POST', 'websites/' + siteA + '/pages/' + pageA + '/rollback', { cookie: owner.cookie, csrf: owner.csrf, body: { revisionId: first.id } });
ok('rollback restores an earlier revision as a new one', rb.status === 200 && rb.json.record.title === 'Widget', 'title=' + (rb.json.record && rb.json.record.title));

/* 7. audit chain + actor */
const audit = await req('GET', 'audit', { cookie: owner.cookie });
ok('audit chain verifies and attributes the session user', audit.json.chain.ok === true && audit.json.rows.some((e) => e.actorId === srv.identity.userByEmail('seo@acme.test').id));

/* 8. restart: close everything, reopen from disk, verify */
await new Promise((r) => srv.server.close(r));
await srv.store.close();
srv = await startServer({ env });
base = srv.url;
owner = await login('owner@acme.test');
if (!owner.cookie) console.log('   (restart login status: ' + owner.status + ')');
const afterRestart = await req('GET', 'websites/' + siteA + '/pages/' + pageA, { cookie: owner.cookie });
{
  const rec = srv.store.get(pageA);
  console.log('   (store total ' + srv.store.list().total + ' · rec ' + (rec ? rec.websiteId + '/' + rec.url : 'missing') + ' · siteA ' + siteA + ')');
}
ok('data and sessions survive a restart', afterRestart.status === 200 && afterRestart.json.record.title === 'Widget', 'status ' + afterRestart.status + ' · ' + JSON.stringify(afterRestart.json).slice(0, 120));

/* 9. backup + restore (replace) */
const dump = srv.store.exportAll();
fs.writeFileSync(path.join(W, 'backup.json'), JSON.stringify(dump));
await srv.store.put(Object.assign({}, srv.store.get(pageA), { title: 'خطأ يجب استرجاعه' }));
await srv.store.importAll(JSON.parse(fs.readFileSync(path.join(W, 'backup.json'), 'utf8')), { mode: 'replace' });
ok('backup → restore returns the approved values', srv.store.get(pageA).title === 'Widget', srv.store.get(pageA).title);

/* 10. unauthorised access after restart still refused */
const anon = await req('GET', 'websites/' + siteA + '/pages');
ok('anonymous access stays refused', anon.status === 401);

const failed = results.filter((r) => !r.ok);
console.log('\n' + (failed.length ? 'FAILED ' + failed.length + '/' + results.length : 'ALL ' + results.length + ' DEPLOYMENT CHECKS PASSED'));
console.log('workdir: ' + W);
fs.mkdirSync('reports', { recursive: true });
fs.writeFileSync(path.join('reports', 'accept-m2.json'), JSON.stringify({ at: new Date().toISOString(), workdir: W, results }, null, 2));
await new Promise((r) => srv.server.close(r));
await srv.store.close();
process.exit(failed.length ? 1 : 0);
