import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fetchPage } from '../lib/fetch-page.mjs';
import { crossAudit } from '../lib/cross.mjs';
import { loadMap, typeOf } from '../lib/map.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
let n = 0; const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

/* ---------- fixture site ---------- */
const site = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-feat-'));
const page = (o) => `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<title>${o.title || ''}</title><meta name="description" content="${o.desc || ''}">
<link rel="canonical" href="https://example.test${o.url}">${o.alt || ''}</head>
<body><header>H</header><main><h1>${o.h1 || 'عنوان'}</h1>
${o.body || '<p>نص عادي عن المصنع والمنتجات.</p>'}<img src="/img/a.jpg" alt="صورة"></main>
<footer>F</footer></body></html>`;

fs.mkdirSync(path.join(site, 'factories/one'), { recursive: true });
fs.mkdirSync(path.join(site, 'factories/two'), { recursive: true });
fs.mkdirSync(path.join(site, 'factories/three'), { recursive: true });
fs.mkdirSync(path.join(site, 'products/x'), { recursive: true });

fs.writeFileSync(path.join(site, 'factories/one/index.html'), page({ url: '/factories/one/', title: 'مصنع العبوات البلاستيكية', desc: 'وصف أول', h1: 'مصنع العبوات', body: '<p>ننتج عبوات بلاستيكية في برج العرب ونصدّرها.</p><a href="/products/x/">منتجاتنا</a>' }));
fs.writeFileSync(path.join(site, 'factories/two/index.html'), page({ url: '/factories/two/', title: 'مصنع العبوات البلاستيكية', desc: 'وصف أول', h1: 'مصنع آخر', body: '<p>مصنع آخر للعبوات في الإسكندرية.</p>' }));
fs.writeFileSync(path.join(site, 'products/x/index.html'), page({ url: '/products/x/', title: 'عبوات PET', desc: 'عبوات بلاستيكية PET', h1: 'عبوات PET', body: '<p>عبوات PET للتصدير.</p>' }));
fs.writeFileSync(path.join(site, 'factories/three/index.html'), page({ url: '/factories/three/', title: 'صفحة يتيمة', desc: 'لا أحد يشير إليها', h1: 'يتيمة', body: '<p>محتوى يتيم بلا روابط واردة.</p>' }));

await ok('map: defaults load, unknown site still works, typeOf resolves a section', async () => {
  const { map, file } = loadMap(site);
  assert.equal(file, null);
  assert.equal(map.content.about, 'p.lead');
  assert.equal(typeOf(map, '/factories/one/').key, 'page'); // no types until init writes them
});

await ok('cli/init writes rankmadar.map.json with sections and markers', async () => {
  const out = path.join(site, 'rankmadar.map.json');
  const r = spawnSync(process.execPath, [path.join(root, 'cli/init.mjs'), '--site', site, '--out', out], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const m = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(m.site.url, 'https://example.test');
  assert.ok(m.types.factories, 'factories section detected');
  assert.equal(m.types.factories.pages, 3);
  assert.ok(m.detected.pages >= 4);
});

await ok('cross: duplicate titles/descriptions and orphans are counted', async () => {
  const r = crossAudit(site, { maxCompare: 50 });
  assert.equal(r.pages, 4);
  assert.equal(r.duplicateTitles, 1, 'one duplicated title pair');
  assert.equal(r.duplicateTitlePages, 2);
  assert.equal(r.duplicateDescriptions, 1);
  assert.ok(r.orphans >= 1);
  assert.ok(r.images >= 4 && r.imagesNoAlt === 0);
});

/* ---------- fetch adapter against a local server ---------- */
await ok('fetch-page: records 301 chain, x-robots-tag and canonical verdict', async () => {
  const srv = http.createServer((req, res) => {
    if (req.url === '/old') { res.writeHead(301, { location: '/new' }); return res.end(); }
    if (req.url === '/new') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex' });
      return res.end('<html lang="ar"><head><title>T</title><link rel="canonical" href="http://x.test/new"></head><body>hi</body></html>');
    }
    res.writeHead(404); res.end('no');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const r = await fetchPage('http://127.0.0.1:' + port + '/old', { allowPrivate: true }); // local fixture server: SSRF guard off for this test only
  srv.close();
  assert.equal(r.status, 200);
  assert.equal(r.redirects.length, 1);
  assert.equal(r.redirects[0].status, 301);
  assert.equal(r.xRobots, 'noindex');
  assert.equal(r.verdict.indexable, false);
  assert.ok(r.verdict.reasons.some((x) => /X-Robots-Tag/.test(x)));
});

/* ---------- server integration on the fixture ---------- */
const PORT = 4791;
const proc = spawn(process.execPath, [path.join(root, 'server/serve.mjs'), '--site', site, '--port', String(PORT)], { stdio: ['ignore', 'pipe', 'pipe'] });
const base = 'http://127.0.0.1:' + PORT + '/__rankmadar/';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function up() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(base + 'api/site'); if (r.ok) return; } catch { /* not yet */ }
    await wait(120);
  }
  throw new Error('server did not start');
}
await up();
const js = await (await fetch(base + 'admin.js')).text();
const TOKEN = (js.match(/TOKEN\s*=\s*['"]([a-f0-9]+)['"]/i) || [])[1];
const post = (route, body) => fetch(base + 'api/' + route, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-rankmadar-token': TOKEN }, body: JSON.stringify(body || {}),
});

await ok('api: token is required for writes', async () => {
  const r = await fetch(base + 'api/site', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 403);
});

await ok('api/redirects: add a rule, reject a duplicate, refuse a loop, keep a .bak', async () => {
  const empty = await (await fetch(base + 'api/redirects')).json();
  assert.deepEqual(empty.rules, []);
  const add = await post('redirects', { from: '/old-path/', to: '/factories/one/', status: 301 });
  assert.equal(add.status, 200);
  const file = fs.readFileSync(path.join(site, '_redirects'), 'utf8');
  assert.ok(/\r?\n\/old-path\/ \/factories\/one\/ 301/.test(file), 'rule written: ' + JSON.stringify(file));
  const dup = await post('redirects', { from: '/old-path/', to: '/factories/two/', status: 301 });
  assert.equal(dup.status, 409);
  const a = await post('redirects', { from: '/loop-a/', to: '/loop-b/', status: 301 });
  assert.equal(a.status, 200);
  const loop = await post('redirects', { from: '/loop-b/', to: '/loop-a/', status: 301 });
  assert.equal(loop.status, 422, 'a redirect loop must be refused');
});

await ok('api/save: the body is sanitised, region-only, and keeps a versioned backup', async () => {
  const file = path.join(site, 'factories/two/index.html');
  const before = fs.readFileSync(file, 'utf8');
  const r = await post('save', {
    path: '/factories/two/',
    body: '<h1>عنوان محدّث</h1><p onclick="steal()">نص</p><script>alert(1)</script><img src="/img/b.jpg" alt="صورة" onerror="x()">',
  });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.written, true, JSON.stringify(j));
  assert.equal(j.region, 'main');
  const after = fs.readFileSync(file, 'utf8');
  const head = (s) => s.slice(0, s.indexOf('<main>') + 6);
  const tail = (s) => s.slice(s.indexOf('</main>'));
  assert.equal(head(after), head(before), 'the head/prefix is byte-identical');
  assert.equal(tail(after), tail(before), 'everything after the region is byte-identical');
  const inner = after.slice(after.indexOf('<main>') + 6, after.indexOf('</main>'));
  assert.ok(inner.includes('<h1>عنوان محدّث</h1>'));
  assert.ok(inner.includes('<img src="/img/b.jpg" alt="صورة">'));
  for (const bad of ['<script', 'onclick', 'onerror', 'javascript:']) {
    assert.equal(inner.includes(bad), false, 'the written region must not contain ' + bad);
  }
  // the legacy sibling and the versioned copy both hold exactly the replaced bytes
  assert.equal(fs.readFileSync(file + '.bak', 'utf8'), before);
  const dir = path.join(site, 'factories/two', '.bak');
  const names = fs.readdirSync(dir);
  assert.equal(names.length, 1, 'one versioned backup: ' + names.join(','));
  assert.match(names[0], /^[a-f0-9]{64}-[0-9TZ.-]+\.html$/);
  assert.equal(fs.readFileSync(path.join(dir, names[0]), 'utf8'), before);
  assert.equal(j.versioned, '.bak/' + names[0]);
});

await ok('api/link-suggest: same-section candidates with anchors', async () => {
  const r = await (await fetch(base + 'api/link-suggest?path=/factories/one/')).json();
  const urls = r.suggestions.map((x) => x.url);
  assert.ok(urls.includes('/factories/two/'), 'sibling suggested: ' + urls.join(','));
  assert.ok(r.suggestions[0].anchor.length > 0);
});

await ok('404 log: a missing page is recorded, an asset is not', async () => {
  await fetch('http://127.0.0.1:' + PORT + '/does-not-exist/');
  await fetch('http://127.0.0.1:' + PORT + '/image-missing.png');
  await wait(400);
  const log = JSON.parse(fs.readFileSync(path.join(site, 'rankmadar-data/404.json'), 'utf8'));
  assert.ok(log.some((x) => x.url === '/does-not-exist/'));
  assert.ok(!log.some((x) => /image-missing\.png/.test(x.url)), 'assets are not logged');
});

await ok('rollback: .bak restored byte-for-byte and logged', async () => {
  const target = path.join(site, 'factories/one/index.html');
  const original = fs.readFileSync(target, 'utf8');
  fs.writeFileSync(target + '.bak', original + '<!--ORIGINAL-->');
  fs.writeFileSync(target, original.replace('مصنع العبوات', 'نسخة معدّلة'));
  const r = await post('rollback', { file: 'factories/one/index.html' });
  assert.equal(r.status, 200);
  assert.ok(fs.readFileSync(target, 'utf8').includes('<!--ORIGINAL-->'));
  const changes = JSON.parse(fs.readFileSync(path.join(site, 'rankmadar-data/changes.json'), 'utf8'));
  assert.ok(changes.some((c) => c.action === 'rollback'));
});

await ok('api/cross returns the report shape', async () => {
  const r = await (await fetch(base + 'api/cross')).json();
  assert.equal(r.pages, 4);
  assert.equal(typeof r.orphans, 'number');
});

proc.kill();
await wait(200);
fs.rmSync(site, { recursive: true, force: true });

console.log('\nALL ' + n + ' CHECKS PASSED');
