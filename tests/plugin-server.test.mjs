/**
 * End-to-end test of the plugin server (server/serve.mjs) on a throwaway copy of real pages.
 * Self-contained: builds its own site, starts the server on a free port, talks HTTP, kills it.
 *
 *   node tests/plugin-server.test.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const SOURCE = 'E:/_rankmadar_site_out';
const work = path.join(root, 'reports', '_plugin-site');
const PORT = 4800 + Math.floor(Math.random() * 100);
const BASE = 'http://127.0.0.1:' + PORT;

let pass = 0;
const fails = [];
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n + (x ? ' — ' + x : '')); } else { fails.push(n); console.log('  FAIL ' + n + (x ? ' — ' + x : '')); } };

if (!fs.existsSync(SOURCE)) { console.log('skip: ' + SOURCE + ' missing'); process.exit(0); }

const PAGES = ['factories/2m-electric/index.html', 'factories/abc-egypt/index.html', 'index.html'];
fs.rmSync(work, { recursive: true, force: true });
for (const rel of PAGES) {
  const dst = path.join(work, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(path.join(SOURCE, rel), dst);
}
// keep the copies recognisable but distinct from the source
const untouched = path.join(work, 'index.html');
const untouchedBytes = fs.readFileSync(untouched, 'utf8');

const child = spawn(process.execPath, [path.join(root, 'server', 'serve.mjs'), '--site', work, '--port', String(PORT)],
  { stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
child.stdout.on('data', (d) => { serverLog += d; });
child.stderr.on('data', (d) => { serverLog += d; });

async function waitReady() {
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(BASE + '/__rankmadar/api/site'); if (r.ok) return true; } catch (e) { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

try {
  const ready = await waitReady();
  if (!ready) { console.error('server did not start:\n' + serverLog); process.exit(1); }
  console.log('server up on ' + BASE + ' (site: ' + work + ')');

  console.log('\n[1] page is served with the plugin injected');
  const pageHtml = await (await fetch(BASE + '/factories/2m-electric/')).text();
  ok('engine script injected', pageHtml.includes('/__rankmadar/engine.js'));
  ok('launcher script injected', pageHtml.includes('/__rankmadar/launcher.js'));
  ok('page content still present', pageHtml.includes('<main'));
  const noPlugin = await (await fetch(BASE + '/factories/2m-electric/?norankmadar')).text();
  ok('?norankmadar disables injection', !noPlugin.includes('__rankmadar/engine.js'));

  console.log('\n[2] admin shell + token');
  const adminRes = await fetch(BASE + '/__rankmadar/admin');
  const adminHtml = await adminRes.text();
  ok('admin page served', adminRes.ok && /<html/i.test(adminHtml), String(adminRes.status));
  ok('admin loads its own js/css', adminHtml.includes('/__rankmadar/admin.js') && adminHtml.includes('/__rankmadar/admin.css'));
  const adminJs = await (await fetch(BASE + '/__rankmadar/admin.js')).text();
  const token = (adminJs.match(/var TOKEN = '([a-f0-9]{32})'/) || [])[1];
  ok('token injected into admin.js', !!token);
  const denied = await fetch(BASE + '/__rankmadar/api/save', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  ok('save without token → 403', denied.status === 403, String(denied.status));

  console.log('\n[3] page API returns fields + editable region');
  const info = await (await fetch(BASE + '/__rankmadar/api/page?path=/factories/2m-electric/')).json();
  ok('fields read', typeof info.fields.title === 'string' && info.fields.title.length > 0, info.fields.title.slice(0, 40));
  ok('region detected', !!info.region && info.region.tag === 'main', info.region && info.region.tag);
  ok('lang detected', info.lang === 'ar', info.lang);

  console.log('\n[4] traversal is blocked');
  const trav = await fetch(BASE + '/__rankmadar/api/page?path=/../../Windows/win.ini');
  ok('path outside site refused', trav.status === 404, String(trav.status));

  console.log('\n[5] save writes UTF-8 head tags only, with one backup');
  const file = path.join(work, 'factories/2m-electric/index.html');
  const before = fs.readFileSync(file, 'utf8');
  const title = 'عنوان من الاختبار — نص عربي كامل | صنع في مصر';
  const description = 'وصف عربي كامل من الاختبار: مصنع كابلات في مصر، مع تفاصيل المنتجات والقطاع والمحافظة.';
  const saved = await (await fetch(BASE + '/__rankmadar/api/save', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-rankmadar-token': token },
    body: JSON.stringify({ path: '/factories/2m-electric/', fields: { title, description, robots: 'index,follow' } }),
  })).json();
  ok('server reports a write', saved.written === true, JSON.stringify(saved.changes));
  const after = fs.readFileSync(file, 'utf8');
  const gotTitle = (after.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1];
  ok('title round-trips as UTF-8', gotTitle === title, JSON.stringify(gotTitle));
  ok('no replacement characters', !/\uFFFD/.test(after));
  ok('body byte-identical', after.slice(after.indexOf('<body')) === before.slice(before.indexOf('<body')));
  ok('one .bak with the original', fs.existsSync(file + '.bak') && fs.readFileSync(file + '.bak', 'utf8') === before);
  ok('other page untouched', fs.readFileSync(untouched, 'utf8') === untouchedBytes);

  console.log('\n[6] restoring brings the original back');
  const restored = await (await fetch(BASE + '/__rankmadar/api/restore', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-rankmadar-token': token },
    body: JSON.stringify({ path: '/factories/2m-electric/' }),
  })).json();
  ok('restore ok', restored.restored === true);
  ok('bytes back to the original', fs.readFileSync(file, 'utf8') === before);

  console.log('\n[7] bulk plan does not write');
  const plan = await (await fetch(BASE + '/__rankmadar/api/bulk-plan', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-rankmadar-token': token },
    body: JSON.stringify({ scope: { prefix: '/factories/' }, head: { titleTemplate: '%%title%% — دليل', descTemplate: '', onlyMissing: false }, schema: false }),
  })).json();
  ok('plan returns rows without writing', Array.isArray(plan.rows) && plan.applied === false && plan.rows.length > 0, (plan.rows || []).length + ' row(s)');
  ok('plan left files alone', fs.readFileSync(file, 'utf8') === before);

  console.log('\n[8] media library');
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
  const up = await (await fetch(BASE + '/__rankmadar/api/upload', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-rankmadar-token': token },
    body: JSON.stringify({ name: 'صورة تجريبية.png', dataUrl: PNG }),
  })).json();
  ok('png upload accepted', !!up.url, up.url || up.error);
  ok('upload records a title', !!up.name && up.size > 0, up.name);
  const list1 = await (await fetch(BASE + '/__rankmadar/api/media')).json();
  ok('media list shows the file', list1.count === 1 && list1.media[0].url === up.url, 'count=' + list1.count);
  const meta = await (await fetch(BASE + '/__rankmadar/api/media-meta', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-rankmadar-token': token },
    body: JSON.stringify({ url: up.url, alt: 'كابل نحاسي على بكرة', title: 'كابل', caption: '' }),
  })).json();
  const list2 = await (await fetch(BASE + '/__rankmadar/api/media')).json();
  ok('alt is stored and returned', meta.ok && list2.media[0].alt === 'كابل نحاسي على بكرة', list2.media[0].alt);
  const del = await (await fetch(BASE + '/__rankmadar/api/media-del', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-rankmadar-token': token },
    body: JSON.stringify({ url: up.url }),
  })).json();
  const list3 = await (await fetch(BASE + '/__rankmadar/api/media')).json();
  ok('delete removes file + record', del.deleted && list3.count === 0, 'count=' + list3.count);

  console.log('\n[9] upload endpoint refuses unsupported types');
  const bad = await (await fetch(BASE + '/__rankmadar/api/upload', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-rankmadar-token': token },
    body: JSON.stringify({ name: 'x.txt', dataUrl: 'data:text/plain;base64,aGVsbG8=' }),
  })).json();
  ok('text upload rejected', !!bad.error, bad.error);
} finally {
  child.kill();
  await new Promise((resolve) => { child.on('exit', resolve); setTimeout(resolve, 1500); });
}

console.log('\n' + (fails.length ? 'FAILED ' + fails.length + ' / ' + (pass + fails.length) : 'ALL ' + pass + ' CHECKS PASSED'));
process.exitCode = fails.length ? 1 : 0;
