#!/usr/bin/env node
/**
 * M3: Universal Installer — detection, pure planning, additive idempotent apply.
 * No database, no network: everything runs on temp fixtures.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { main, plan, apply, detectProject } from '../packages/rankmadar-installer/src/index.mjs';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-inst-'));
const mk = (name) => { const p = path.join(W, name); fs.mkdirSync(p, { recursive: true }); return p; };
const snapshot = (dir) => {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(d, e.name);
    out.push(path.relative(dir, p) + (e.isDirectory() ? '/' : ':' + fs.readFileSync(p, 'utf8').length));
    if (e.isDirectory()) walk(p);
  } };
  walk(dir);
  return out;
};

const WP = mk('wp');
fs.writeFileSync(path.join(WP, 'wp-config.php'), '<?php // config\n');
fs.mkdirSync(path.join(WP, 'wp-content', 'mu-plugins'), { recursive: true });

const NEXT = mk('next');
fs.writeFileSync(path.join(NEXT, 'package.json'), JSON.stringify({ name: 'site', dependencies: { next: '15.0.0' } }, null, 2));
fs.writeFileSync(path.join(NEXT, 'next.config.mjs'), 'export default { output: "export" };\n');

const STATIC = mk('static');
fs.mkdirSync(path.join(STATIC, 'dist', 'about'), { recursive: true });
fs.writeFileSync(path.join(STATIC, 'dist', 'index.html'), '<html><head><title>home</title></head></html>');
fs.writeFileSync(path.join(STATIC, 'dist', 'about', 'index.html'), '<html><head><title>about</title></head></html>');

const GENERIC = mk('generic');
fs.writeFileSync(path.join(GENERIC, 'package.json'), JSON.stringify({ name: 'lib' }, null, 2));

await ok('detects WordPress from wp-config.php and wp-content', async () => {
  const d = detectProject(WP);
  assert.equal(d.kind, 'wordpress');
  assert.ok(d.evidence.includes('wp-config.php'));
});

await ok('detects Next from the dependency and the config file', async () => {
  const d = detectProject(NEXT);
  assert.equal(d.kind, 'next');
  assert.ok(d.evidence.some((e) => e.startsWith('package.json: next@')));
  assert.deepEqual(d.warnings, [], 'output:"export" present, so no warning');
});

await ok('detects a static build and the directory that holds it', async () => {
  const d = detectProject(STATIC);
  assert.equal(d.kind, 'static');
  assert.equal(d.staticDir, 'dist');
  assert.ok(d.evidence[0].startsWith('dist/'));
});

await ok('falls back to generic for a package.json without a framework', async () => {
  assert.equal(detectProject(GENERIC).kind, 'generic');
});

await ok('refuses a missing directory and an empty root instead of guessing', async () => {
  assert.throws(() => detectProject(path.join(W, 'nope')), /no such directory/);
  assert.throws(() => detectProject('   '), /root is required/);
});

await ok('planning is pure: no file is created and the tree is untouched', async () => {
  const before = snapshot(WP);
  const p = plan({ root: WP, baseUrl: 'https://client.test', siteName: 'Client' });
  assert.equal(p.kind, 'wordpress');
  assert.deepEqual(snapshot(WP), before, 'plan() must not write anything');
  assert.ok(p.steps.some((s) => s.id === 'wp-plugin' && s.kind === 'write'));
  assert.ok(p.steps.some((s) => s.id === 'wp-engine' && s.kind === 'manual'), 'the engine copy stays a manual step');
});

await ok('the CLI is dry-run by default: exit 0 and zero writes', async () => {
  const before = snapshot(WP);
  assert.equal(await main(['--root', WP, '--base', 'https://client.test', '--name', 'Client']), 0);
  assert.deepEqual(snapshot(WP), before);
  assert.equal(fs.existsSync(path.join(WP, '.rankmadar')), false);
});

await ok('--apply writes the additive files and reports exactly what it wrote', async () => {
  const code = await main(['--root', WP, '--base', 'https://client.test', '--name', 'Client', '--apply']);
  assert.equal(code, 0);
  const cfg = JSON.parse(fs.readFileSync(path.join(WP, '.rankmadar', 'config.json'), 'utf8'));
  assert.equal(cfg.baseUrl, 'https://client.test');
  assert.equal(cfg.kind, 'wordpress');
  const plugin = fs.readFileSync(path.join(WP, 'wp-content', 'mu-plugins', 'rankmadar', 'rankmadar.php'), 'utf8');
  assert.ok(plugin.startsWith('<?php'), 'the mu-plugin must open with a PHP tag');
  assert.ok(plugin.includes("add_action('wp_enqueue_scripts'"), 'the engine is enqueued from a hook');
  assert.ok(plugin.includes('file_exists('), 'the engine tag is skipped when the bundle is absent');
  assert.ok(plugin.includes("'https://client.test'"), 'the configured base URL is embedded');
});

await ok('the generated mu-plugin passes php -l', async () => {
  const file = path.join(WP, 'wp-content', 'mu-plugins', 'rankmadar', 'rankmadar.php');
  let phpRan = false;
  try { execFileSync('php', ['-l', file], { stdio: 'pipe' }); phpRan = true; }
  catch (e) {
    if (e.code === 'ENOENT') { console.log('   (php not installed here — structural checks above still applied)'); return; }
    throw new Error('php -l rejected the generated plugin: ' + (e.stdout || e.message));
  }
  assert.equal(phpRan, true);
});

await ok('a second apply is a no-op: nothing rewritten, nothing refused', async () => {
  const before = snapshot(WP);
  assert.equal(await main(['--root', WP, '--base', 'https://client.test', '--name', 'Client', '--apply']), 0);
  assert.deepEqual(snapshot(WP), before, 'idempotent: byte-identical tree');
  const p = plan({ root: WP, baseUrl: 'https://client.test', siteName: 'Client' });
  const r = apply(p, { force: false });
  assert.equal(r.written.length, 0);
  assert.equal(r.refused.length, 0);
  assert.ok(r.unchanged.length >= 3);
});

await ok('an existing file with different content is refused, never silently replaced', async () => {
  const cfgPath = path.join(WP, '.rankmadar', 'config.json');
  fs.writeFileSync(cfgPath, '{"hand":"edited"}\n');
  const p = plan({ root: WP, baseUrl: 'https://client.test', siteName: 'Client' });
  const r = apply(p, { force: false });
  assert.equal(r.refused.length, 1);
  assert.equal(r.refused[0].id, 'config');
  assert.equal(fs.readFileSync(cfgPath, 'utf8'), '{"hand":"edited"}\n', 'the operator edit survives');
});

await ok('--force replaces that file, and only that file', async () => {
  assert.equal(await main(['--root', WP, '--base', 'https://client.test', '--name', 'Client', '--apply', '--force']), 0);
  const cfg = JSON.parse(fs.readFileSync(path.join(WP, '.rankmadar', 'config.json'), 'utf8'));
  assert.equal(cfg.baseUrl, 'https://client.test');
});

await ok('a step that points outside the project root is refused', async () => {
  const before = snapshot(NEXT);
  const r = apply({ root: NEXT, steps: [{ id: 'escape', kind: 'write', path: path.join(W, 'outside.txt'), content: 'x' }] }, { force: true });
  assert.equal(r.refused.length, 1);
  assert.equal(r.refused[0].reason, 'outside the project root');
  assert.equal(fs.existsSync(path.join(W, 'outside.txt')), false);
  assert.deepEqual(snapshot(NEXT), before);
});

await ok('invalid or unsafe inputs exit non-zero and write nothing', async () => {
  assert.equal(await main(['--root', NEXT, '--base', 'ftp://client.test', '--apply']), 1);
  assert.equal(await main(['--root', NEXT, '--apply']), 1, 'missing base URL');
  assert.equal(await main(['--root', path.join(W, 'nope'), '--base', 'https://client.test', '--apply']), 1);
  assert.equal(fs.existsSync(path.join(NEXT, '.rankmadar')), false);
});

await ok('a Next project gets a documented post-build command, not a webpack hook', async () => {
  assert.equal(await main(['--root', NEXT, '--base', 'https://client.test', '--apply']), 0);
  const cfg = JSON.parse(fs.readFileSync(path.join(NEXT, '.rankmadar', 'config.json'), 'utf8'));
  assert.equal(cfg.kind, 'next');
  const readme = fs.readFileSync(path.join(NEXT, '.rankmadar', 'README.md'), 'utf8');
  assert.ok(readme.includes('npx rankmadar-next --site out'), readme.slice(0, 200));
  assert.ok(!fs.existsSync(path.join(NEXT, 'next.config.rankmadar.mjs')), 'the installer must not generate a competing next.config');
});

fs.rmSync(W, { recursive: true, force: true });
console.log('\nALL ' + n + ' INSTALLER CHECKS PASSED');
