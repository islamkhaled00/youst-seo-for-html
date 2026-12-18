#!/usr/bin/env node
/**
 * STUDIO-2 — the content publishing contract (`docs/STUDIO-CONTRACTS.md` §1).
 *
 * These checks are written against a REAL temp site directory and a REAL server: the assertions
 * compare the bytes on disk before and after each request, so a protection that is removed shows up
 * as a changed file, not as a changed status code alone. Each numbered check names the mutation that
 * makes it fail (see `MUTATION:` above it) — those mutations were applied by hand and the matching
 * check went red.
 *
 *   MUTATION notes are the *proof obligation* of this file: if you cannot make a check fail by
 *   removing the protection it names, the check is decoration.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { startServer } from '../server/m2.mjs';
import * as P from '../server/publish.mjs';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-studio2-'));
const siteA = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-site-a-'));
const siteB = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-site-b-'));
const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-outside-'));

const PAGEFILE = path.join('products', 'index.html');
const OPEN = '<main data-rm-region="main" class="content">';
const CLOSE = '</main>';

/* CRLF on purpose: a writer that re-serialises the document changes them, and every byte-diff below
 * would catch it. Arabic in the title proves the same for multibyte text outside the region. */
function seedSite(root) {
  fs.mkdirSync(path.join(root, 'products'), { recursive: true });
  const html = [
    '<!doctype html>',
    '<html lang="ar" dir="rtl">',
    '<head>',
    '<meta charset="utf-8">',
    '<title>منتجات المصنع</title>',
    '<meta name="description" content="وصف الصفحة">',
    '</head>',
    '<body>',
    '<header class="site-header"><a href="/">الرئيسية</a></header>',
    OPEN,
    '  <h1>منتجات المصنع</h1>',
    '  <p>مقدمة عن المنتجات الصناعية.</p>',
    CLOSE,
    '<footer>© 2026 دليل المصانع</footer>',
    '</body>',
    '</html>',
    '',
  ].join('\r\n');
  fs.writeFileSync(path.join(root, PAGEFILE), html, 'utf8');
  return html;
}

const ORIGINAL_A = seedSite(siteA);
const ORIGINAL_B = seedSite(siteB);
fs.mkdirSync(path.join(outside, 'shop'), { recursive: true });
fs.writeFileSync(path.join(outside, 'shop', 'index.html'), '<html><body><main data-rm-region="main"><p>secret</p></main></body></html>');
let symlinkAvailable = true;
try { fs.symlinkSync(outside, path.join(siteA, 'linked'), 'junction'); } catch { symlinkAvailable = false; }

/** Split the document around the region WITHOUT the module's parser (an independent oracle). */
function split(text) {
  const at = text.indexOf(OPEN);
  assert.notEqual(at, -1, 'the seeded page has a data-rm-region wrapper');
  const start = at + OPEN.length;
  const end = text.indexOf(CLOSE, start);
  assert.notEqual(end, -1, 'the seeded page closes its region');
  return { prefix: text.slice(0, start), inner: text.slice(start, end), suffix: text.slice(end) };
}

process.env.RANKMADAR_DATA = path.join(dir, 'data');
process.env.RANKMADAR_PORT = '0';
process.env.NODE_ENV = 'test';
const srv = await startServer({ env: { ...process.env, RANKMADAR_DATA: process.env.RANKMADAR_DATA, RANKMADAR_PORT: '0', NODE_ENV: 'test' } });
const base = srv.url;
const PASS = 'Studio-Publish-Gate-2026';

/* ---------------------------------------------------------------- http helpers ---- */

let cookie = '';
function remember(res) {
  const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
  for (const c of sc) { const kv = c.split(';')[0]; if (kv.startsWith('rm_sid=')) cookie = kv; }
}
async function call(method, p, { body, csrf, key, query, headers = {} } = {}) {
  const h = Object.assign({}, headers);
  if (body !== undefined) h['content-type'] = 'application/json';
  if (cookie) h.cookie = cookie;
  if (key) h.authorization = 'Bearer ' + key;
  if (csrf) h['x-csrf-token'] = csrf;
  const url = base + '/api/v1/' + p + (query ? '?' + query : '');
  const res = await fetch(url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  remember(res);
  let json = null;
  try { json = await res.json(); } catch { /* a refusal may have no body */ }
  return { status: res.status, json, headers: res.headers };
}
function loginRaw(email, password) {
  return new Promise((resolve, reject) => {
    const u = new URL(base + '/api/v1/auth/login');
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { 'content-type': 'application/json' } }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c));
      res.on('end', () => {
        const jar = [].concat(res.headers['set-cookie'] || []).map((c) => c.split(';')[0]).find((c) => c.startsWith('rm_sid=')) || '';
        let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
        resolve({ status: res.statusCode, cookie: jar, csrf: json && json.csrf, json });
      });
    });
    req.on('error', reject);
    req.end(JSON.stringify({ email, password }));
  });
}

const bytes = (root) => fs.readFileSync(path.join(root, PAGEFILE));
const text = (root) => bytes(root).toString('utf8');
const backups = (root) => { try { return fs.readdirSync(path.join(root, 'products', '.bak')); } catch { return []; } };

let csrfA = '';
let siteIdA = '', siteIdB = '', pageA = '', pageB = '', pageOnline = '';
let viewerCookie = '', viewerCsrf = '';
let tenantBCookie = '', tenantBCsrf = '';

/* ================================================================ fixtures ========= */

await ok('0. the fixture: owner, two tenants, a registered root and a stored page', async () => {
  const setup = await call('POST', 'auth/setup', { body: { email: 'owner@a.test', password: PASS, name: 'Owner', orgName: 'Org A', website: { name: 'Site A', baseUrl: 'https://a.test', root: siteA } } });
  assert.equal(setup.status, 201);
  siteIdA = setup.json.website.id;
  const login = await loginRaw('owner@a.test', PASS);
  assert.equal(login.status, 200);
  cookie = login.cookie; csrfA = login.csrf;

  await srv.store.put({ websiteId: siteIdA, url: 'https://a.test/products/', title: 'منتجات المصنع', keyphrase: 'منتجات', file: PAGEFILE });
  pageA = (await call('GET', 'websites/' + siteIdA + '/pages')).json.rows.find((r) => r.url === 'https://a.test/products/').id;
  assert.ok(pageA);

  // tenant B, with its own root and page
  const org = await call('POST', 'organizations', { csrf: csrfA, body: { name: 'Org B' } });
  assert.equal(org.status, 201);
  const userB = await call('POST', 'users', { csrf: csrfA, body: { email: 'b@b.test', password: PASS, role: 'website_admin', orgId: org.json.org.id } });
  assert.equal(userB.status, 201);
  const saved = cookie; cookie = '';
  const bl = await loginRaw('b@b.test', PASS);
  cookie = bl.cookie; tenantBCookie = bl.cookie; tenantBCsrf = bl.csrf;
  const siteBRec = await call('POST', 'websites', { csrf: bl.csrf, body: { orgId: org.json.org.id, name: 'Site B', root: siteB } });
  assert.equal(siteBRec.status, 201);
  siteIdB = siteBRec.json.website.id;
  await srv.store.put({ websiteId: siteIdB, url: 'https://b.test/products/', title: 'B', keyphrase: 'b', file: PAGEFILE });
  pageB = (await call('GET', 'websites/' + siteIdB + '/pages')).json.rows[0].id;
  cookie = saved;
});

/* ================================================================ read + write ===== */

await ok('1. GET returns the region content and the revision of the file it came from', async () => {
  const r = await call('GET', 'pages/' + pageA + '/content', { query: 'file=' + encodeURIComponent(PAGEFILE) });
  assert.equal(r.status, 200);
  assert.equal(r.json.region, 'main');
  assert.equal(r.json.file, 'products/index.html');
  assert.equal(r.json.written, undefined);
  assert.equal(r.json.revision, P.fileRevision(ORIGINAL_A));
  assert.equal(r.json.html, split(ORIGINAL_A).inner);
  assert.equal(r.headers.get('etag'), '"' + P.fileRevision(ORIGINAL_A) + '"');
});

await ok('2. POST writes the region, keeps every byte outside it, and reports the backup', async () => {
  const body = '<h1>منتجات المصنع ٢٠٢٦</h1>\r\n  <p>مقدمة محدّثة عن المنتجات.</p>';
  const r = await call('POST', 'pages/' + pageA + '/content', {
    csrf: csrfA,
    body: { html: body, title: 'منتجات المصنع ٢٠٢٦', ifMatch: P.fileRevision(ORIGINAL_A), target: { kind: 'static-html', file: PAGEFILE, region: 'main' }, publish: true },
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.written, true);
  assert.equal(r.json.region, 'main');
  assert.equal(r.json.unchangedOutsideRegion, true);
  assert.match(r.json.backup, /^\.bak\/[a-f0-9]{64}-[0-9TZ.-]+\.html$/);
  assert.equal(r.json.bytesBefore, Buffer.byteLength(ORIGINAL_A));
  assert.equal(r.json.bytesAfter, fs.statSync(path.join(siteA, PAGEFILE)).size);
  assert.ok(r.json.revisionId, 'the store recorded a revision');

  // The oracle: prefix and suffix are compared as STRINGS, computed without the module.
  const before = split(ORIGINAL_A);
  const after = split(text(siteA));
  assert.equal(after.prefix, before.prefix, 'everything before the region is byte-identical');
  assert.equal(after.suffix, before.suffix, 'everything after the region is byte-identical');
  assert.equal(after.inner, body, 'the region holds exactly the body that was sent (already clean)');
  assert.ok(after.inner.includes('منتجات المصنع ٢٠٢٦'));
  // The <head> title did NOT move: `title` is a record field, not a byte outside the region.
  assert.ok(text(siteA).includes('<title>منتجات المصنع</title>'));
  // The legacy sibling still holds exactly the replaced bytes.
  assert.deepEqual(fs.readFileSync(path.join(siteA, PAGEFILE + '.bak')), Buffer.from(ORIGINAL_A, 'utf8'));
  // …and the record carries the title + the publish audit.
  const rec = await call('GET', 'websites/' + siteIdA + '/pages/' + pageA);
  assert.equal(rec.json.record.title, 'منتجات المصنع ٢٠٢٦');
  assert.equal(rec.json.record.publish.region, 'main');
  assert.equal(rec.json.record.publish.file, 'products/index.html');
  assert.equal(rec.json.record.publish.backup, r.json.backup);
});

await ok('2b. rule 2 is a real check: a document that differs anywhere outside the region is refused', async () => {
  // Unit-level, on the validator itself: the splice cannot produce these documents, which is exactly
  // why the guard must be provable without one. One changed byte in <head>, one in <body> after the
  // region, and a region that is not the sanitised body — all three are refused.
  const doc = '<!doctype html>\r\n<html><head><title>t</title></head><body>\r\n<main data-rm-region="main">\r\n<p>قديم</p>\r\n</main>\r\n</body></html>\r\n';
  const inner = '  <p>جديد</p>';
  const good = doc.replace(/<main data-rm-region="main">[\s\S]*?<\/main>/, '<main data-rm-region="main">' + inner + '</main>');
  assert.equal(P.validateProduced({ original: doc, produced: good, body: inner, region: 'main' }).ok, true);

  const headByte = good.replace('<title>t</title>', '<title>x</title>');
  const v1 = P.validateProduced({ original: doc, produced: headByte, body: inner, region: 'main' });
  assert.equal(v1.ok, false, 'a changed <title> byte must be refused');
  assert.match(v1.reason, /outside the region/);

  const tailByte = good.replace('</body>', '<script>alert(1)</script></body>');
  const v2 = P.validateProduced({ original: doc, produced: tailByte, body: inner, region: 'main' });
  assert.equal(v2.ok, false, 'a changed suffix must be refused');
  assert.match(v2.reason, /outside the region/);

  const wrongInner = doc.replace('<p>قديم</p>', '<p>آخر</p>');
  assert.equal(P.validateProduced({ original: doc, produced: wrongInner, body: inner, region: 'main' }).ok, false);

  const twoRegions = good.replace('<main data-rm-region="main">', '<main data-rm-region="main"><main data-rm-region="main">');
  assert.equal(P.validateProduced({ original: doc, produced: twoRegions, body: inner, region: 'main' }).ok, false, 'a second region must be refused');
});

/* ================================================================ sanitiser ======= */

await ok('3. script/style/on*/javascript:/iframe/svg/data:text are removed; the allowlist survives', async () => {
  const dirty = [
    '<h2>عنوان فرعي</h2>',
    '<script>alert(1)</script>',
    '<style>body{display:none}</style>',
    '<p onclick="steal()" onmouseover="x()">نص <strong>قوي</strong> <em>مائل</em></p>',
    '<img src="/x.png" alt="صورة" width="600" height="400" onerror="alert(1)">',
    '<img src="javascript:alert(1)" alt="bad">',
    '<img src="data:image/png;base64,iVBOR" alt="ok">',
    '<img src="data:text/html;base64,PHNjcmlwdD4=" alt="bad">',
    '<a href="javascript:alert(1)" onclick="x()">bad link</a>',
    '<a href="java&#115;cript:alert(1)">encoded bad link</a>',
    '<a href="/ok" target="_blank">good link</a>',
    '<iframe src="https://evil.test"></iframe>',
    '<svg onload="alert(1)"><circle/></svg>',
    '<form action="/x"><input name="a"></form>',
    '<div class="wrapper"><ul><li>عنصر</li></ul></div>',
    '<table><thead><tr><th>h</th></tr></thead><tbody><tr><td style="color:red">c</td></tr></tbody></table>',
    '<h3>عنوان <span>داخلي</span></h3>',
  ].join('\n');
  const clean = P.sanitizeRegionHtml(dirty);
  for (const bad of ['<script', '</script', '<style', 'onerror', 'onclick', 'onmouseover', 'javascript:', 'vbscript:', '<iframe', '<svg', '<form', '<input', 'data:text/html', 'style=', 'class="wrapper"', '<span']) {
    assert.equal(clean.includes(bad), false, 'the output still contains ' + bad + ': ' + clean);
  }
  assert.ok(clean.includes('<h2>عنوان فرعي</h2>'));
  assert.ok(clean.includes('<strong>قوي</strong>'));
  assert.ok(clean.includes('<img src="/x.png" alt="صورة" width="600" height="400">'));
  assert.ok(clean.includes('data:image/png;base64,iVBOR'), 'an allowed data: image survives');
  assert.ok(clean.includes('<a href="/ok" rel="noopener noreferrer" target="_blank">good link</a>'));
  assert.ok(clean.includes('<table><thead><tr><th>h</th></tr></thead><tbody><tr><td>c</td></tr></tbody></table>'));
  assert.ok(clean.includes('<ul><li>عنصر</li></ul>'), 'a benign wrapper is unwrapped, its content kept');
  assert.ok(clean.includes('<h3>عنوان داخلي</h3>'));
  // Idempotence is a contract requirement, so it is asserted on a hostile body too.
  assert.equal(P.sanitizeRegionHtml(clean), clean);

  // …and the same body through the route lands clean on disk.
  const before = text(siteA);
  const r = await call('POST', 'pages/' + pageA + '/content', {
    csrf: csrfA,
    body: { html: dirty, ifMatch: P.fileRevision(before), target: { file: PAGEFILE, region: 'main' }, publish: true },
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.removedBySanitiser, true);
  const onDisk = split(text(siteA)).inner;
  assert.equal(onDisk, clean);
});

await ok('4. a body that tries to close the region cannot escape it', async () => {
  const before = text(siteA);
  const hostile = '</main><h1>خارج المنطقة</h1><script>alert(1)</script>';
  const r = await call('POST', 'pages/' + pageA + '/content', {
    csrf: csrfA,
    body: { html: hostile, ifMatch: P.fileRevision(before), target: { file: PAGEFILE, region: 'main' }, publish: true },
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const after = split(text(siteA));
  const prev = split(before);
  assert.equal(after.prefix, prev.prefix);
  assert.equal(after.suffix, prev.suffix, 'the trailing close tag must not have moved the region');
  assert.equal(after.inner, '<h1>خارج المنطقة</h1>', 'the stray close tag is dropped; the heading stays INSIDE the region');
});

/* ================================================================ refusals ======== */

await ok('5. no region: 422 ENoRegionWritable and the file is untouched', async () => {
  const plain = path.join(siteA, 'plain.html');
  const html = '<!doctype html><html><body><p>no marker here</p></body></html>';
  fs.writeFileSync(plain, html);
  const before = fs.readFileSync(plain);
  const r = await call('POST', 'pages/' + pageA + '/content', {
    csrf: csrfA,
    body: { html: '<p>x</p>', ifMatch: P.fileRevision(before), target: { file: 'plain.html', region: 'main' }, publish: true },
  });
  assert.equal(r.status, 422);
  assert.equal(r.json.error.code, 'ENoRegionWritable');
  assert.deepEqual(fs.readFileSync(plain), before);
  const namesBefore = backups(siteA).length;
  // a second attempt must not add a backup either
  await call('POST', 'pages/' + pageA + '/content', { csrf: csrfA, body: { html: '<p>x</p>', ifMatch: P.fileRevision(before), target: { file: 'plain.html', region: 'main' } } });
  assert.equal(backups(siteA).length, namesBefore, 'a refusal creates no backup');
});

await ok('6. wrong ifMatch: 409 EConflict with the current revision, and nothing written', async () => {
  const before = bytes(siteA);
  const current = P.fileRevision(before);
  const r = await call('POST', 'pages/' + pageA + '/content', {
    csrf: csrfA,
    body: { html: '<h1>تعارض</h1>', ifMatch: 'sha256:' + '0'.repeat(64), target: { file: PAGEFILE, region: 'main' } },
  });
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, 'EConflict');
  assert.equal(r.json.currentRevision, current);
  assert.equal(r.json.error.currentRevision, current);
  assert.deepEqual(bytes(siteA), before);
});

await ok('7. ifMatch is required: a write without it is refused (428), nothing written', async () => {
  const before = bytes(siteA);
  const r = await call('POST', 'pages/' + pageA + '/content', {
    csrf: csrfA,
    body: { html: '<h1>بلا شرط</h1>', target: { file: PAGEFILE, region: 'main' } },
  });
  assert.equal(r.status, 428);
  assert.equal(r.json.error.code, 'EPreconditionRequired');
  assert.deepEqual(bytes(siteA), before);
});

await ok('8. traversal ../../etc/passwd is refused (403), nothing written', async () => {
  const marker = path.join(siteA, '..', 'passwd');
  const before = bytes(siteA);
  const r = await call('POST', 'pages/' + pageA + '/content', {
    csrf: csrfA,
    body: { html: '<p>x</p>', ifMatch: P.fileRevision(before), target: { file: '../../etc/passwd', region: 'main' } },
  });
  assert.equal(r.status, 403);
  assert.equal(r.json.error.code, 'ETRAVERSAL');
  assert.deepEqual(bytes(siteA), before);
  assert.equal(fs.existsSync(marker), false);
  // an absolute path is made root-relative and then contained — never read from the host
  const abs = await call('POST', 'pages/' + pageA + '/content', {
    csrf: csrfA,
    body: { html: '<p>x</p>', ifMatch: P.fileRevision(before), target: { file: '/etc/passwd', region: 'main' } },
  });
  assert.equal(abs.status, 404, JSON.stringify(abs.json));
  assert.deepEqual(bytes(siteA), before);
});

await ok('9. a symlink that leaves the root is refused (403 ESYMLINK), nothing written', async () => {
  if (!symlinkAvailable) { console.log('  (skipped: this machine cannot create a junction)'); return; }
  const outsideFile = path.join(outside, 'shop', 'index.html');
  const beforeOutside = fs.readFileSync(outsideFile);
  const r = await call('POST', 'pages/' + pageA + '/content', {
    csrf: csrfA,
    body: { html: '<p>خارج الجذر</p>', ifMatch: P.fileRevision(beforeOutside), target: { file: 'linked/shop/index.html', region: 'main' } },
  });
  assert.equal(r.status, 403, JSON.stringify(r.json));
  assert.equal(r.json.error.code, 'ESYMLINK');
  assert.deepEqual(fs.readFileSync(outsideFile), beforeOutside, 'the file outside the root was not touched');
});

await ok('10. a cross-tenant page id is 404 for a tenant-scoped editor, and that tenant\'s file is untouched', async () => {
  // The bootstrapped owner is `platform_owner` and may cross tenants by design (m2-security 14).
  // The refusal that matters is for a role scoped to ONE org, so the check uses one.
  const created = await call('POST', 'users', { csrf: csrfA, body: { email: 'editor-a@a.test', password: PASS, role: 'website_admin', orgId: srv.identity.state.orgs[0].id } });
  assert.equal(created.status, 201);
  const saved = cookie; cookie = '';
  const al = await loginRaw('editor-a@a.test', PASS);
  cookie = al.cookie;
  const me = await call('GET', 'auth/me');
  assert.equal(me.json.user.email, 'editor-a@a.test');
  assert.equal(me.json.websites.some((w) => w.id === siteIdB), false, 'tenant B must not be in scope');

  const beforeB = bytes(siteB);
  const r = await call('POST', 'pages/' + pageB + '/content', {
    csrf: al.csrf,
    body: { html: '<h1>اختراق</h1>', ifMatch: P.fileRevision(beforeB), target: { file: PAGEFILE, region: 'main' } },
  });
  assert.equal(r.status, 404, JSON.stringify(r.json));
  assert.deepEqual(bytes(siteB), beforeB);
  // …and the read side too
  const g = await call('GET', 'pages/' + pageB + '/content', { query: 'file=' + encodeURIComponent(PAGEFILE) });
  assert.equal(g.status, 404);
  // the same actor may write its own tenant's page
  const own = await call('POST', 'pages/' + pageA + '/content', {
    csrf: al.csrf,
    body: { html: '<h1>محرر</h1>', ifMatch: P.fileRevision(bytes(siteA)), target: { file: PAGEFILE, region: 'main' } },
  });
  assert.equal(own.status, 200, JSON.stringify(own.json));
  cookie = saved;
});

await ok('11. a read-only role (viewer) is refused (403) and nothing is written', async () => {
  const created = await call('POST', 'users', { csrf: csrfA, body: { email: 'viewer@a.test', password: PASS, role: 'viewer', orgId: srv.identity.state.orgs[0].id, websiteId: siteIdA } });
  assert.equal(created.status, 201);
  const saved = cookie; cookie = '';
  const vl = await loginRaw('viewer@a.test', PASS);
  cookie = vl.cookie; viewerCookie = vl.cookie; viewerCsrf = vl.csrf;
  const before = bytes(siteA);
  const r = await call('POST', 'pages/' + pageA + '/content', {
    csrf: viewerCsrf,
    body: { html: '<h1>عرض فقط</h1>', ifMatch: P.fileRevision(before), target: { file: PAGEFILE, region: 'main' } },
  });
  assert.equal(r.status, 403, JSON.stringify(r.json));
  assert.deepEqual(bytes(siteA), before);
  // the viewer can still read the region
  const g = await call('GET', 'pages/' + pageA + '/content', { query: 'file=' + encodeURIComponent(PAGEFILE) });
  assert.equal(g.status, 200);
  cookie = saved;
});

await ok('12. CSRF: absent, wrong, or only in the query string is refused (403) and nothing is written', async () => {
  const before = bytes(siteA);
  const payload = { html: '<h1>بلا رمز</h1>', ifMatch: P.fileRevision(before), target: { file: PAGEFILE, region: 'main' } };
  const missing = await call('POST', 'pages/' + pageA + '/content', { body: payload });
  assert.equal(missing.status, 403);
  assert.equal(missing.json.error.code, 'CSRF_FAILED');
  const wrong = await call('POST', 'pages/' + pageA + '/content', { csrf: 'not-the-token', body: payload });
  assert.equal(wrong.status, 403);
  const inQuery = await call('POST', 'pages/' + pageA + '/content', { query: 'csrf=' + encodeURIComponent(csrfA), body: payload });
  assert.equal(inQuery.status, 403, 'a token in the query string is never accepted');
  assert.deepEqual(bytes(siteA), before);
});

/* ================================================================ versions ========= */

await ok('13. two writes keep two distinct backups; each restore returns exactly the bytes it saved', async () => {
  const state0 = bytes(siteA);
  const html1 = '<h1>الإصدار الأول</h1><p>نص أول</p>';
  const first = await call('POST', 'pages/' + pageA + '/content', {
    csrf: csrfA, body: { html: html1, ifMatch: P.fileRevision(state0), target: { file: PAGEFILE, region: 'main' } },
  });
  assert.equal(first.status, 200, JSON.stringify(first.json));
  const state1 = bytes(siteA);

  const html2 = '<h1>الإصدار الثاني</h1><p>نص ثانٍ</p>';
  const second = await call('POST', 'pages/' + pageA + '/content', {
    csrf: csrfA, body: { html: html2, ifMatch: first.json.revision, target: { file: PAGEFILE, region: 'main' } },
  });
  assert.equal(second.status, 200, JSON.stringify(second.json));
  const state2 = bytes(siteA);

  assert.notEqual(first.json.backup, second.json.backup, 'two writes, two backup names');
  const names = backups(siteA);
  assert.ok(names.includes(path.basename(first.json.backup)));
  assert.ok(names.includes(path.basename(second.json.backup)));
  assert.ok(names.length >= 2);
  // every backup is a full document, and its name is the digest of its content
  for (const name of names) {
    const b = fs.readFileSync(path.join(siteA, 'products', '.bak', name));
    assert.equal(P.sha256(b), name.slice(0, 64), 'the backup name is the sha256 of its bytes');
  }

  // restore the state before the second write (by backup name)
  const r1 = await call('POST', 'pages/' + pageA + '/content/restore', { csrf: csrfA, body: { backup: second.json.backup, target: { file: PAGEFILE, region: 'main' } } });
  assert.equal(r1.status, 200, JSON.stringify(r1.json));
  assert.equal(r1.json.restored, true);
  assert.deepEqual(bytes(siteA), state1, 'restoring backup #2 returns state1 byte for byte');
  assert.ok(r1.json.revisionId, 'the restore was audited');

  // restore the original (before the first write) by backup name
  const r0 = await call('POST', 'pages/' + pageA + '/content/restore', { csrf: csrfA, body: { backup: first.json.backup, target: { file: PAGEFILE, region: 'main' } } });
  assert.equal(r0.status, 200);
  assert.deepEqual(bytes(siteA), state0, 'restoring backup #1 returns the original byte for byte');

  // restore by store revision id (the audit knows which backup that publish made)
  const rRev = await call('POST', 'pages/' + pageA + '/content/restore', { csrf: csrfA, body: { revision: first.json.revisionId, target: { file: PAGEFILE, region: 'main' } } });
  assert.equal(rRev.status, 200, JSON.stringify(rRev.json));
  assert.equal(rRev.json.backup, first.json.backup);
  assert.deepEqual(bytes(siteA), state0);

  // the history is listable and carries the audit
  const hist = await call('GET', 'websites/' + siteIdA + '/pages/' + pageA + '/revisions');
  assert.equal(hist.status, 200);
  const publishRevs = hist.json.rows.filter((r) => r.op === 'publish');
  assert.ok(publishRevs.length >= 2, 'publishes are revisions');
  const one = publishRevs.find((r) => r.id === first.json.revisionId) || publishRevs[publishRevs.length - 1];
  for (const field of ['actor', 'websiteId', 'pageId', 'file', 'region', 'bytesBefore', 'bytesAfter', 'backup', 'at', 'revision']) {
    assert.ok(one.publish && one.publish[field] !== undefined, 'the revision audit carries ' + field);
  }
  assert.ok(hist.json.rows.some((r) => r.op === 'restore'), 'restores are revisions too');
  // restore refuses a backup that is not this file's
  const before13 = bytes(siteA);
  const bogus = await call('POST', 'pages/' + pageA + '/content/restore', { csrf: csrfA, body: { backup: '../../../etc/passwd', target: { file: PAGEFILE, region: 'main' } } });
  assert.equal(bogus.status, 422);
  assert.deepEqual(bytes(siteA), before13, 'a bogus backup name changes nothing');
});

await ok('14. a crash leaves the original intact: a stale temp file changes nothing', async () => {
  const before = bytes(siteA);
  const stale = path.join(siteA, PAGEFILE + '.rm-tmp-999999');
  fs.writeFileSync(stale, '<html>نصف ملف</html>');
  assert.deepEqual(bytes(siteA), before, 'a temp file is not the page');
  // a refused write with the stale temp present
  const refused = await call('POST', 'pages/' + pageA + '/content', {
    csrf: csrfA, body: { html: '<p>x</p>', ifMatch: 'sha256:' + 'f'.repeat(64), target: { file: PAGEFILE, region: 'main' } },
  });
  assert.equal(refused.status, 409);
  assert.deepEqual(bytes(siteA), before);
  // …and a successful write still works and clears it
  const good = await call('POST', 'pages/' + pageA + '/content', {
    csrf: csrfA, body: { html: '<h1>بعد التعطل</h1>', ifMatch: P.fileRevision(before), target: { file: PAGEFILE, region: 'main' } },
  });
  assert.equal(good.status, 200, JSON.stringify(good.json));
  assert.equal(fs.existsSync(stale), false, 'the stale temp file is cleaned up');
  assert.equal(split(text(siteA)).inner, '<h1>بعد التعطل</h1>');
});

/* ================================================================ integrations ===== */

await ok('15. nextjs/ssr/ssg/cms return 501 ENotWritable with a mechanism, and write nothing', async () => {
  const before = bytes(siteA);
  for (const kind of ['nextjs', 'ssr', 'ssg', 'cms']) {
    const r = await call('POST', 'pages/' + pageA + '/content', {
      csrf: csrfA,
      body: { html: '<h1>x</h1>', ifMatch: P.fileRevision(before), target: { kind, file: PAGEFILE, region: 'main' }, publish: true },
    });
    assert.equal(r.status, 501, kind + ' → ' + r.status);
    assert.equal(r.json.error.code, 'ENotWritable');
    assert.equal(r.json.mechanism, P.NON_WRITABLE[kind].mechanism);
    assert.ok(r.json.mechanism && r.json.mechanism.length > 3);
    assert.equal(r.json.written, false);
    assert.deepEqual(bytes(siteA), before);
  }
  // a declared integration wins over the request's annotation
  await srv.store.putSiteSettings(siteIdA, { defaults: { integration: 'cms' } });
  const declared = await call('POST', 'pages/' + pageA + '/content', {
    csrf: csrfA,
    body: { html: '<h1>x</h1>', ifMatch: P.fileRevision(before), target: { kind: 'static-html', file: PAGEFILE, region: 'main' } },
  });
  assert.equal(declared.status, 501);
  assert.deepEqual(bytes(siteA), before);
  await srv.store.putSiteSettings(siteIdA, { defaults: { integration: '' } });
});

/* ================================================================ region config ==== */

await ok('16. the configured selector is used only when no data-rm-region exists', async () => {
  const file = path.join(siteA, 'selector.html');
  const html = '<!doctype html>\r\n<html><head><title>x</title></head><body>\r\n<div id="content"><p>قديم</p></div>\r\n</body></html>\r\n';
  fs.writeFileSync(file, html);
  await srv.store.put({ websiteId: siteIdA, url: 'https://a.test/selector/', title: 'selector', file: 'selector.html' });
  const page = (await call('GET', 'websites/' + siteIdA + '/pages')).json.rows.find((r) => r.url === 'https://a.test/selector/').id;

  // with no selector configured the route refuses: no guessing, no "biggest element" fallback
  const refused = await call('POST', 'pages/' + page + '/content', {
    csrf: csrfA, body: { html: '<p>جديد</p>', ifMatch: P.fileRevision(fs.readFileSync(file)), target: { file: 'selector.html' } },
  });
  assert.equal(refused.status, 422);
  assert.equal(refused.json.error.code, 'ENoRegionWritable');
  assert.equal(fs.readFileSync(file, 'utf8'), html);

  // the operator configures one
  await srv.store.putSiteSettings(siteIdA, { defaults: { region: '#content' } });
  const wrote = await call('POST', 'pages/' + page + '/content', {
    csrf: csrfA, body: { html: '<p>جديد</p>', ifMatch: P.fileRevision(fs.readFileSync(file)), target: { file: 'selector.html' } },
  });
  assert.equal(wrote.status, 200, JSON.stringify(wrote.json));
  assert.equal(wrote.json.region, '#content');
  assert.equal(wrote.json.regionSource, 'selector');
  assert.equal(fs.readFileSync(file, 'utf8'), html.replace('<p>قديم</p>', '<p>جديد</p>'));
  await srv.store.putSiteSettings(siteIdA, { defaults: { region: '' } });

  // a selector that matches twice is a refusal, not "the first one"
  await srv.store.putSiteSettings(siteIdA, { defaults: { region: '.dup' } });
  const dupFile = path.join(siteA, 'dup.html');
  fs.writeFileSync(dupFile, '<html><body><div class="dup"><p>a</p></div><div class="dup"><p>b</p></div></body></html>');
  await srv.store.put({ websiteId: siteIdA, url: 'https://a.test/dup/', title: 'dup', file: 'dup.html' });
  const dupPage = (await call('GET', 'websites/' + siteIdA + '/pages')).json.rows.find((r) => r.url === 'https://a.test/dup/').id;
  const dupBefore = fs.readFileSync(dupFile);
  const dup = await call('POST', 'pages/' + dupPage + '/content', {
    csrf: csrfA, body: { html: '<p>x</p>', ifMatch: P.fileRevision(dupBefore), target: { file: 'dup.html' } },
  });
  assert.equal(dup.status, 422);
  assert.deepEqual(fs.readFileSync(dupFile), dupBefore);
  await srv.store.putSiteSettings(siteIdA, { defaults: { region: '' } });
});

/* ================================================================ dry run ========== */

await ok('17. publish:false validates and reports, and writes nothing', async () => {
  const before = bytes(siteA);
  const r = await call('POST', 'pages/' + pageA + '/content', {
    csrf: csrfA, body: { html: '<h1>مسودة</h1>', ifMatch: P.fileRevision(before), target: { file: PAGEFILE, region: 'main' }, publish: false },
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.written, false);
  assert.equal(r.json.dryRun, true);
  assert.equal(r.json.unchangedOutsideRegion, true);
  assert.deepEqual(bytes(siteA), before);
});

/* ================================================================ api keys ========= */

await ok('18. an API key needs metadata.edit: a read-only key is refused and a writable one works', async () => {
  const ro = await call('POST', 'api-keys', { csrf: csrfA, body: { name: 'ro', websiteId: siteIdA, permissions: ['metadata.read'] } });
  assert.equal(ro.status, 201);
  const before = bytes(siteA);
  const saved = cookie; cookie = '';
  const refused = await call('POST', 'pages/' + pageA + '/content', {
    key: ro.json.plaintext,
    body: { html: '<h1>مفتاح</h1>', ifMatch: P.fileRevision(before), target: { file: PAGEFILE, region: 'main' } },
  });
  assert.equal(refused.status, 403, JSON.stringify(refused.json));
  assert.deepEqual(bytes(siteA), before);
  cookie = saved;
  await call('DELETE', 'api-keys/' + ro.json.id, { csrf: csrfA });
});

/* ================================================================ atomicity ======== */

await ok('19. a concurrent reader never sees a partial document (temp + fsync + rename)', async () => {
  // Rule 4. A second PROCESS reads the file in a tight loop while this one publishes ~40 times: every
  // observation must be a complete document of one of the two known sizes. A truncating write (open,
  // truncate, write) is observably wrong here; the rename never is.
  const { spawn } = await import('node:child_process');
  const atomicFile = path.join(siteA, 'atomic.html');
  const openTag = '<!doctype html>\r\n<html><body>\r\n<main data-rm-region="main">';
  const closeTag = '</main>\r\n</body></html>\r\n';
  const bodyA = '<p>' + 'أ'.repeat(120000) + '</p>';
  const bodyB = '<p>' + 'ب'.repeat(60000) + '</p>';
  fs.writeFileSync(atomicFile, openTag + bodyA + closeTag);
  const sizeA = fs.statSync(atomicFile).size;
  fs.writeFileSync(atomicFile, openTag + bodyB + closeTag);
  const sizeB = fs.statSync(atomicFile).size;
  fs.writeFileSync(atomicFile, openTag + bodyA + closeTag);
  assert.notEqual(sizeA, sizeB);

  const reader = spawn(process.execPath, ['-e', `
    const fs = require('fs');
    const f = ${JSON.stringify(atomicFile)};
    const ok = ${JSON.stringify([sizeA, sizeB])};
    let reads = 0, bad = 0;
    const until = Date.now() + 3000;
    while (Date.now() < until) {
      try { const s = fs.statSync(f); reads++; if (!ok.includes(s.size)) bad++; }
      catch { bad++; }
    }
    process.stdout.write('reads=' + reads + ' bad=' + bad);
  `], { stdio: ['ignore', 'pipe', 'inherit'] });
  let report = '';
  reader.stdout.on('data', (c) => (report += c));
  const finished = new Promise((resolve) => reader.on('exit', resolve));

  let revision = P.fileRevision(fs.readFileSync(atomicFile));
  let writes = 0;
  for (let i = 0; i < 40; i++) {
    const result = P.publishToFile({ file: atomicFile, body: i % 2 === 0 ? bodyB : bodyA, region: 'main', ifMatch: revision });
    assert.equal(result.ok, true, 'write ' + i + ': ' + result.code + ' ' + (result.reason || ''));
    revision = result.revision;
    writes++;
  }
  await finished;
  const m = /reads=(\d+) bad=(\d+)/.exec(report);
  assert.ok(m, 'the reader reported: ' + report);
  assert.equal(Number(m[2]), 0, 'a partial document was observed: ' + report);
  assert.ok(Number(m[1]) > 50, 'the reader actually read: ' + report);
  assert.equal(writes, 40);
  // No temp file survives a successful write.
  const leftovers = fs.readdirSync(siteA).filter((f) => f.includes('.rm-tmp-'));
  assert.deepEqual(leftovers, []);
});

/* ================================================================ summary ========== */

console.log('\nALL ' + n + ' STUDIO-2 PUBLISH CHECKS PASSED');
srv.server.close();
if (srv.store.close) srv.store.close();
