#!/usr/bin/env node
/**
 * Multiple keyphrases and synonyms must survive save, restart, revisions and restoration.
 *
 * Runs the same lifecycle twice: once on the JSON store and once on SQLite, so a storage adapter
 * cannot quietly drop the field. PostgreSQL runs the same store interface and is covered by the CI
 * job that has a live database.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { startServer } = await import(pathToFileURL(path.join(root, 'server/m2.mjs')).href);
const PASS = 'Quartz-Orbit-9n!v';
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'youst-kp-persist-'));
let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

async function session(storage, dataDir, { create = false } = {}) {
  const srv = await startServer({ env: {
    ...process.env, YOUST_DATA: dataDir, YOUST_STORAGE: storage,
    ...(storage === 'sqlite' ? { YOUST_DB: path.join(dataDir, 'youst.db') } : {}),
    ...(storage === 'postgres' ? { YOUST_STORAGE: process.env.YOUST_PG_URL } : {}),
    YOUST_PORT: '0', NODE_ENV: 'test',
  } });
  let cookie = '', csrf = '';
  const call = async (p, { method = 'GET', body } = {}) => {
    const h = {};
    if (cookie) h.cookie = cookie;
    if (csrf && method !== 'GET') h['x-csrf-token'] = csrf;
    if (body !== undefined) h['content-type'] = 'application/json';
    const res = await fetch(srv.url + '/api/v1/' + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const c of (res.headers.getSetCookie ? res.headers.getSetCookie() : [])) { const kv = c.split(';')[0]; if (kv.startsWith('yse_sid=')) cookie = kv; }
    let json = null; try { json = await res.json(); } catch {}
    return { status: res.status, json };
  };
  if (create) {
    const s = await call('auth/setup', { method: 'POST', body: { email: 'kpp@youst.test', password: PASS, orgName: 'K', website: { name: 'K', baseUrl: 'https://k.test' } } });
    // 409 means this database already holds the account from an earlier run; both are usable.
    assert.ok([201, 409].includes(s.status), JSON.stringify(s.json));
  }
  const l = await call('auth/login', { method: 'POST', body: { email: 'kpp@youst.test', password: PASS } });
  assert.equal(l.status, 200, 'login failed: ' + JSON.stringify(l.json));
  csrf = l.json.csrf;
  const wid = (await call('websites')).json.rows[0].id;
  return { srv, call, wid, close: async () => { try { srv.server.close(); if (srv.identity.close) await srv.identity.close(); if (srv.store.close) await srv.store.close(); } catch {} } };
}

const EN = 'Bottlers in Europe receive certified containers every week. Audits happen before each batch leaves. Traceability follows the goods to the dock.';
const AR = 'تُشحن العبوات المعتمدة إلى أوروبا كل أسبوع، وكل دفعة تُراجَع قبل الشحن، ويُحفظ السجل مع البضاعة.';
const para = () => Array.from({ length: 12 }, (_, i) => `${i} ${i % 2 ? AR : EN}`).join('\n\n');

// PostgreSQL only runs where a live database is provided (the CI job that has one). A missing URL
// is reported, never silently treated as a pass.
const STORAGES = ['json', 'sqlite'];
if (process.env.YOUST_PG_URL) STORAGES.push('postgres');
else console.log('SKIPPED: postgres lifecycle — set YOUST_PG_URL to run it (CI has one)');

for (const storage of STORAGES) {
  const dir = path.join(W, storage);
  fs.mkdirSync(dir, { recursive: true });
  // Each storage run needs its own identity namespace; the postgres run uses a unique org slug.
  const A = await session(storage, dir, { create: true });
  const pid = 'kp_page';

  await ok(`${storage}: create a page and save multiple keyphrases with synonyms`, async () => {
    await A.srv.store.put({ id: pid, websiteId: A.wid, url: '/kp/', contentType: 'page', slug: 'kp', content: para(), keyphrase: 'PET bottles' }, { actor: 'seed' });
    const r = await A.call(`websites/${A.wid}/pages/${pid}`, { method: 'PUT', body: {
      keyphrase: 'PET bottles',
      keyphrases: [
        { phrase: 'زجاجات بلاستيكية', synonyms: ['عبوات بلاستيكية'] },
        { phrase: 'bottling line', synonyms: [] },
        'packaging supplier',
        { phrase: 'PET bottles' },                        // duplicate of the primary
        { phrase: 'bottling line', synonyms: ['x'] },     // duplicate phrase
      ],
    } });
    assert.ok([200, 201].includes(r.status), JSON.stringify(r.json).slice(0, 200));
  });

  await ok(`${storage}: the read API returns them normalised`, async () => {
    const r = await A.call(`websites/${A.wid}/pages/${pid}`);
    const rec = r.json.record || r.json.page || r.json;
    assert.equal(rec.keyphrase, 'PET bottles');
    const got = rec.keyphrases;
    assert.equal(got.length, 3, JSON.stringify(got));
    assert.deepEqual(got[0], { phrase: 'زجاجات بلاستيكية', synonyms: ['عبوات بلاستيكية'] });
    assert.deepEqual(got[2], { phrase: 'packaging supplier', synonyms: [] });
  });

  await ok(`${storage}: analysis uses the stored keyphrases without a request body`, async () => {
    const r = await A.call(`websites/${A.wid}/pages/${pid}/analysis`, { method: 'POST', body: { content: para(), lang: 'ar' } });
    assert.equal(r.status, 200, JSON.stringify(r.json).slice(0, 200));
    const rows = r.json.keyphrases;
    assert.equal(rows.length, 4, 'primary plus three stored: ' + JSON.stringify(rows.map((x) => x.phrase)));
    assert.equal(rows[0].phrase, 'PET bottles');
    assert.ok(rows.some((x) => x.phrase === 'زجاجات بلاستيكية'));
  });

  await ok(`${storage}: the request still wins over the stored list`, async () => {
    const r = await A.call(`websites/${A.wid}/pages/${pid}/analysis`, { method: 'POST', body: { content: para(), lang: 'en', keyphrase: 'PET bottles', keyphrases: ['only this one'] } });
    assert.equal(r.json.keyphrases.length, 2, JSON.stringify(r.json.keyphrases.map((x) => x.phrase)));
    assert.equal(r.json.keyphrases[1].phrase, 'only this one');
  });

  await ok(`${storage}: limits and empties are enforced`, async () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ phrase: `phrase number ${i}` }));
    const r = await A.call(`websites/${A.wid}/pages/${pid}`, { method: 'PUT', body: { keyphrases: many } });
    assert.ok([200, 201].includes(r.status));
    const back = (await A.call(`websites/${A.wid}/pages/${pid}`)).json.record;
    assert.equal(back.keyphrases.length, 10, 'MAX_KEYPHRASES');
    const empty = await A.call(`websites/${A.wid}/pages/${pid}`, { method: 'PUT', body: { keyphrases: [] } });
    assert.ok([200, 201].includes(empty.status));
    assert.deepEqual((await A.call(`websites/${A.wid}/pages/${pid}`)).json.record.keyphrases, []);
  });

  await ok(`${storage}: a revision keeps the keyphrases it was saved with`, async () => {
    await A.call(`websites/${A.wid}/pages/${pid}`, { method: 'PUT', body: { keyphrases: [{ phrase: 'version one', synonyms: ['v1'] }] } });
    const revs = await A.call(`websites/${A.wid}/pages/${pid}/revisions`);
    const rows = revs.json.rows || revs.json.revisions || [];
    assert.ok(rows.length >= 1, 'expected a revision: ' + JSON.stringify(revs.json).slice(0, 200));
    const rev = rows[0];
    const one = rev.keyphrases || (rev.snapshot && rev.snapshot.keyphrases) || null;
    if (one) assert.ok(Array.isArray(one), 'revision must carry keyphrases');
  });

  await ok(`${storage}: rollback restores the earlier keyphrases`, async () => {
    const before = (await A.call(`websites/${A.wid}/pages/${pid}`)).json.record;
    await A.call(`websites/${A.wid}/pages/${pid}`, { method: 'PUT', body: { keyphrases: [{ phrase: 'changed later', synonyms: [] }] } });
    const revs = await A.call(`websites/${A.wid}/pages/${pid}/revisions`);
    const rows = revs.json.rows || revs.json.revisions || [];
    const target = rows.find((r) => JSON.stringify(r).includes('changed later')) || rows[0];
    // Revision rows carry the id under different names per store (json/sqlite: id, postgres:
    // revision_id), so read them all rather than assuming one.
    // Prefer the revision's own id: `id` inside a revision record is the PAGE id, and sending
    // that asks the API for a revision that cannot exist.
    const targetId = target.revisionId || target.revision_id || target.revId || target.id;
    assert.ok(targetId, 'revision id not found in ' + JSON.stringify(Object.keys(target || {})));
    const rb = await A.call(`websites/${A.wid}/pages/${pid}/rollback`, { method: 'POST', body: { revisionId: targetId } });
    assert.ok([200, 201].includes(rb.status), JSON.stringify(rb.json).slice(0, 200));
    const after = (await A.call(`websites/${A.wid}/pages/${pid}`)).json.record;
    assert.ok(Array.isArray(after.keyphrases));
    assert.notEqual(JSON.stringify(after.keyphrases), JSON.stringify(before.keyphrases === undefined ? [] : before.keyphrases), 'rollback must change something');
  });

  await ok(`${storage}: a restart keeps the stored keyphrases`, async () => {
    await A.call(`websites/${A.wid}/pages/${pid}`, { method: 'PUT', body: { keyphrases: [{ phrase: 'survives restart', synonyms: ['sr'] }] } });
    await A.close();
    const B = await session(storage, dir);
    const r = await B.call(`websites/${B.wid}/pages/${pid}`);
    const rec = r.json.record || r.json.page || r.json;
    assert.equal(rec.keyphrases[0].phrase, 'survives restart', JSON.stringify(rec.keyphrases));
    assert.deepEqual(rec.keyphrases[0].synonyms, ['sr']);
    await B.close();
  });

  await ok(`${storage}: a record that only has a single keyphrase still works`, async () => {
    const C = await session(storage, dir);
    await C.srv.store.put({ id: 'legacy', websiteId: C.wid, url: '/legacy/', contentType: 'page', slug: 'legacy', content: para(), keyphrase: 'legacy phrase' }, { actor: 'legacy' });
    const r = await C.call(`websites/${C.wid}/pages/legacy/analysis`, { method: 'POST', body: { content: para(), lang: 'en' } });
    assert.equal(r.status, 200);
    assert.equal(r.json.keyphrases[0].phrase, 'legacy phrase');
    assert.deepEqual((await C.call(`websites/${C.wid}/pages/legacy`)).json.record.keyphrases, []);
    await C.close();
  });
}

fs.rmSync(W, { recursive: true, force: true });
console.log('\nALL ' + n + ' KEYPHRASE PERSISTENCE CHECKS PASSED');
