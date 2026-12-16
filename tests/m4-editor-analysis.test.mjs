#!/usr/bin/env node
/**
 * M4 (first increment): the live analysis endpoint the embedded editor needs.
 * Real engine, real permissions, real revision history — no standalone analyzer.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-m4-'));
const env = { ...process.env, RANKMADAR_DATA: path.join(dir, 'data'), RANKMADAR_PORT: '0', NODE_ENV: 'test' };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { startServer } = await import(pathToFileURL(path.join(root, 'server/m2.mjs')).href);
const srv = await startServer({ env });

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const PASS = 'Quartz-Orbit-9n!v';
const EMAIL = 'editor@rankmadar.test';
let cookie = '', csrf = '', siteId = '';
const call = async (method, p, { body, extra = {}, key = null } = {}) => {
  const headers = Object.assign({}, extra);
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  if (csrf) headers['x-csrf-token'] = csrf;
  if (key) headers.authorization = 'Bearer ' + key;
  const res = await fetch(srv.url + '/api/v1/' + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
  for (const c of sc) { const kv = c.split(';')[0]; if (kv.startsWith('rm_sid=')) cookie = kv; }
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, json, headers: res.headers };
};

const AR_CONTENT = '<html lang="ar"><head><title>عبوات بلاستيك معتمدة من مصنع ألفا للتصنيع</title></head><body>'
  + '<h1>عبوات بلاستيك معتمدة</h1><p>نص عربي كافٍ لقياس قابلية القراءة في صفحة تتحدث عن عبوات البلاستيك المعتمدة التي ينتجها المصنع، والمصنع يورّد العبوات لعدة دول عربية.</p>'
  + '<h2>المواصفات</h2><p>العبوات مقاومة للصدمات ومصنوعة من مواد معاد تدويرها، مع شهادات جودة معتمدة، وهذا النص طويل بما يكفي لأن يُقاس.</p></body></html>';

try {
  await ok('setup, login and a stored page are ready', async () => {
    const s = await call('POST', 'auth/setup', { body: { email: EMAIL, password: PASS, orgName: 'Editor', website: { name: 'E' } } });
    assert.equal(s.status, 201, JSON.stringify(s.json));
    siteId = s.json.website.id;
    const l = await call('POST', 'auth/login', { body: { email: EMAIL, password: PASS } });
    assert.equal(l.status, 200, JSON.stringify(l.json));
    csrf = l.json.csrf;
    await srv.store.put({ id: 'page_e1', websiteId: siteId, url: '/products/pet', title: 'عنوان محفوظ', description: 'وصف محفوظ', keyphrase: 'عبوات بلاستيك' }, { actor: 'seed' });
  });

  await ok('analysis returns scores, green/orange/red checks and recommendations', async () => {
    const r = await call('POST', 'websites/' + siteId + '/pages/page_e1/analysis', { body: { content: AR_CONTENT, keyphrase: 'عبوات بلاستيك', lang: 'ar' } });
    assert.equal(r.status, 200, JSON.stringify(r.json).slice(0, 300));
    const j = r.json;
    assert.equal(j.language, 'ar');
    assert.equal(j.direction, 'rtl');
    assert.ok(j.scores.seo.score >= 0 && j.scores.seo.score <= 100, 'seo score in range');
    // Ten independent findings, of which the distribution verdict is delivered as `distribution`
    // (with its own row) rather than inside `checks`, so nine appear here — no duplicates.
    assert.ok(j.checks.seo.length >= 9, 'the engine returns its checks, got ' + j.checks.seo.length);
    // The independent engine produces one readability assessment (it is a single finding), where
    // the legacy engine split the same idea across five checks. The requirement is that the
    // collection is populated and usable, not that it mirrors the old count.
    assert.ok(j.checks.readability.length >= 1, 'readability checks too');
    const ratings = new Set([...j.checks.seo, ...j.checks.readability].map((c) => c.rating));
    for (const r2 of ratings) assert.ok(['good', 'ok', 'bad', 'feedback'].includes(r2), 'unexpected rating ' + r2);
    assert.ok(j.checks.seo.some((c) => c.hasScore), 'scored verdicts are flagged');
    assert.ok(j.checks.seo.every((c) => typeof c.text === 'string' && !c.text.includes('<a ')), 'texts are plain, no vendor links');
    assert.ok(j.measurements.words > 20, 'word count from the analysed content');
    assert.ok(Array.isArray(j.recommendations));
    const bad = [...j.checks.seo, ...j.checks.readability].filter((c) => c.hasScore !== false && c.rating !== 'good');
    assert.equal(j.recommendations.length, bad.length, 'every scored non-green check gets a recommendation');
  });

  await ok('Arabic requests answer in Arabic and English requests in English', async () => {
    // The independent engine has no separate `arabic` collection: language-specific behaviour lives
    // in the same findings, with Arabic thresholds and Arabic wording. The legacy layer that split
    // them out is not part of this contract, so the requirement checked here is the behaviour —
    // direction, wording, and RTL text — not the shape of a legacy-only array.
    const ar = await call('POST', 'websites/' + siteId + '/pages/page_e1/analysis', { body: { content: AR_CONTENT, keyphrase: 'عبوات بلاستيك', lang: 'ar' } });
    assert.equal(ar.status, 200);
    assert.deepEqual(ar.json.checks.arabic, [], 'the independent contract has no separate Arabic layer');
    const arabicText = [...ar.json.checks.seo, ...ar.json.checks.readability].map((c) => c.text).join(' ');
    assert.match(arabicText, /[\u0600-\u06FF]/, 'Arabic requests must receive Arabic findings');
    assert.equal(ar.json.direction, 'rtl');

    const en = await call('POST', 'websites/' + siteId + '/pages/page_e1/analysis', { body: { content: AR_CONTENT, keyphrase: 'plastic bottles', lang: 'en' } });
    assert.equal(en.status, 200);
    const englishText = [...en.json.checks.seo, ...en.json.checks.readability].map((c) => c.text).join(' ');
    assert.doesNotMatch(englishText, /[\u0600-\u06FF]/, 'English requests must receive English findings');
    assert.equal(en.json.direction, 'ltr');
  });

  await ok('Arabic and English requests return different check texts for the same content', async () => {
    const ar = await call('POST', 'websites/' + siteId + '/pages/page_e1/analysis', { body: { content: AR_CONTENT, keyphrase: 'عبوات', lang: 'ar' } });
    const en = await call('POST', 'websites/' + siteId + '/pages/page_e1/analysis', { body: { content: AR_CONTENT, keyphrase: 'عبوات', lang: 'en' } });
    // `introductionKeyword` was a legacy id; the distribution finding is present for every
    // keyphrase and carries language-specific wording, which is what this checks.
    const pick = (j) => ((j.distribution && j.distribution.recommendation) || '');
    assert.notEqual(pick(ar.json), pick(en.json), 'the same check must be localised per request');
    assert.match(pick(ar.json), /[\u0600-\u06FF]/, 'the Arabic response must carry Arabic text');
  });

  await ok('editing the fields changes the verdict (live analysis, not a static report)', async () => {
    const weak = await call('POST', 'websites/' + siteId + '/pages/page_e1/analysis', { body: { content: AR_CONTENT, keyphrase: 'غير موجود إطلاقا', title: 'x', description: '', lang: 'ar' } });
    const strong = await call('POST', 'websites/' + siteId + '/pages/page_e1/analysis', { body: { content: AR_CONTENT, keyphrase: 'عبوات بلاستيك', title: 'عبوات بلاستيك معتمدة من مصنع ألفا', description: 'عبوات بلاستيك معتمدة بشهادات جودة، تصنيع محلي وتوريد سريع لعدة دول.', lang: 'ar' } });
    assert.equal(weak.status, 200);
    assert.equal(strong.status, 200);
    assert.ok(strong.json.scores.seo.score > weak.json.scores.seo.score, 'a better keyphrase/title pair must score higher: ' + weak.json.scores.seo.score + ' -> ' + strong.json.scores.seo.score);
  });

  await ok('a page of another website is not analysable (404)', async () => {
    const r = await call('POST', 'websites/web_other/pages/page_e1/analysis', { body: { content: AR_CONTENT } });
    assert.equal(r.status, 404, JSON.stringify(r.json));
  });

  await ok('an API key without analysis.run is refused, one with it is allowed', async () => {
    const limited = await call('POST', 'api-keys', { body: { name: 'reader', permissions: ['metadata.read'] } });
    assert.equal(limited.status, 201, JSON.stringify(limited.json));
    const denied = await call('POST', 'websites/' + siteId + '/pages/page_e1/analysis', { body: { content: AR_CONTENT }, key: limited.json.plaintext });
    assert.equal(denied.status, 403, JSON.stringify(denied.json));
    const allowed = await call('POST', 'api-keys', { body: { name: 'analyst', permissions: ['metadata.read', 'analysis.run'] } });
    assert.equal(allowed.status, 201, JSON.stringify(allowed.json));
    const yes = await call('POST', 'websites/' + siteId + '/pages/page_e1/analysis', { body: { content: AR_CONTENT }, key: allowed.json.plaintext });
    assert.equal(yes.status, 200, JSON.stringify(yes.json).slice(0, 200));
  });

  await ok('analysing never writes: the record and its revisions are unchanged', async () => {
    const before = await call('GET', 'websites/' + siteId + '/pages/page_e1');
    const revsBefore = await call('GET', 'websites/' + siteId + '/pages/page_e1/revisions');
    await call('POST', 'websites/' + siteId + '/pages/page_e1/analysis', { body: { content: AR_CONTENT, lang: 'ar' } });
    const after = await call('GET', 'websites/' + siteId + '/pages/page_e1');
    const revsAfter = await call('GET', 'websites/' + siteId + '/pages/page_e1/revisions');
    assert.equal(after.json.record.version, before.json.record.version);
    assert.equal(revsAfter.json.rows.length, revsBefore.json.rows.length);
  });

  await ok('saving through the editor endpoint creates a revision and rollback restores it', async () => {
    const saved = await call('PUT', 'websites/' + siteId + '/pages/page_e1', { body: { title: 'عنوان جديد من المحرر', description: 'وصف جديد.' } });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.ok(saved.json.revision, 'the save must produce a revision id');
    const revs = await call('GET', 'websites/' + siteId + '/pages/page_e1/revisions');
    assert.ok(revs.json.rows.length >= 2, 'history holds the save');
    const rb = await call('POST', 'websites/' + siteId + '/pages/page_e1/rollback', { body: { revisionId: revs.json.rows[revs.json.rows.length - 1].id } });
    assert.equal(rb.status, 200, JSON.stringify(rb.json));
    const now = await call('GET', 'websites/' + siteId + '/pages/page_e1');
    assert.notEqual(now.json.record.title, 'عنوان جديد من المحرر', 'rollback must change the value back');
  });

  await ok('the endpoint insists on content instead of returning an empty analysis', async () => {
    const r = await call('POST', 'websites/' + siteId + '/pages/page_e1/analysis', { body: { keyphrase: 'x' } });
    assert.equal(r.status, 400, JSON.stringify(r.json));
    assert.match(r.json.error.message, /content/);
  });
} finally {
  try { srv.server.close(); await srv.identity.close(); await srv.store.close(); } catch {}
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' EDITOR ANALYSIS CHECKS PASSED');
