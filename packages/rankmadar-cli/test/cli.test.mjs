import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main } from '../src/index.mjs';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-cli-'));
const SITE = path.join(W, 'out');
const STORE = path.join(W, 'data');

for (const [url, h1] of [['/a/', 'صفحة ألف'], ['/b/', 'صفحة باء']]) {
  fs.mkdirSync(path.join(SITE, url), { recursive: true });
  fs.writeFileSync(path.join(SITE, url, 'index.html'),
    `<!DOCTYPE html><html lang="ar"><head><meta charset="utf-8"></head><body><h1>${h1}</h1><p>محتوى تجريبي للصفحة ${h1} في اختبار الأوامر.</p></body></html>`);
}

const run = (...args) => main([...args, '--site', SITE, '--store', STORE]);

await ok('init creates the store and scans every page', async () => {
  assert.equal(await main(['init', '--site', SITE, '--store', STORE, '--base', 'https://cli.test']), 0);
  const dump = JSON.parse(fs.readFileSync(path.join(STORE, 'rankmadar-seo.json'), 'utf8'));
  assert.equal(Object.keys(dump.pages).length, 2);
});

await ok('set writes an override and a revision', async () => {
  assert.equal(await main(['set', '--store', STORE, '--page', '/a/', '--title', 'عنوان معتمد للصفحة ألف', '--description', 'وصف معتمد.']), 0);
  const dump = JSON.parse(fs.readFileSync(path.join(STORE, 'rankmadar-seo.json'), 'utf8'));
  const rec = Object.values(dump.pages).find((p) => p.url === '/a/');
  assert.equal(rec.title, 'عنوان معتمد للصفحة ألف');
  assert.equal(rec.states.title, 'override');
  assert.ok(dump.revisions.length >= 3);
});

await ok('apply --dry-run reports changes and writes nothing', async () => {
  const before = fs.readFileSync(path.join(SITE, 'a/index.html'), 'utf8');
  assert.equal(await run('apply', '--dry-run'), 0);
  assert.equal(fs.readFileSync(path.join(SITE, 'a/index.html'), 'utf8'), before, 'dry-run must not touch files');
});

await ok('apply writes the metadata; verify passes', async () => {
  assert.equal(await run('apply'), 0);
  assert.ok(fs.readFileSync(path.join(SITE, 'a/index.html'), 'utf8').includes('عنوان معتمد للصفحة ألف'));
  assert.equal(await run('verify'), 0);
});

await ok('verify detects drift after an external edit (exit 1)', async () => {
  const f = path.join(SITE, 'a/index.html');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('عنوان معتمد للصفحة ألف', 'عنوان عُدِّل يدوياً'));
  assert.equal(await run('verify'), 1);
});

await ok('usage errors return 2 and never throw', async () => {
  assert.equal(await main(['rollback', '--store', STORE]), 2);
  assert.equal(await main(['nonexistent-command', '--store', STORE]), 2);
});

console.log('\nALL ' + n + ' CHECKS PASSED');
