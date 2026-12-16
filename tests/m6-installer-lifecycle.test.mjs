#!/usr/bin/env node
/**
 * M6 / Task 5 (lifecycle): a genuine upgrade that replaces an installer-managed file, its
 * backup, the restore, the byte comparison, the manifest digest, and the refusal to clobber an
 * operator edit. No manufactured success: every claim comes from bytes on disk.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { plan, apply, upgrade, rollback, uninstall } from '../packages/rankmadar-installer/src/index.mjs';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-lifecycle-'));
const APP = path.join(W, 'app');
fs.mkdirSync(path.join(APP, 'pages'), { recursive: true });
fs.writeFileSync(path.join(APP, 'package.json'), JSON.stringify({ dependencies: { next: '15.5.0' } }));
fs.writeFileSync(path.join(APP, 'pages/index.jsx'), 'export default function P() { return <main>home</main>; }\n');
fs.writeFileSync(path.join(APP, 'next.config.mjs'), 'export default { trailingSlash: true };\n');

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const manifestOf = (root) => JSON.parse(fs.readFileSync(path.join(root, '.rankmadar/manifest.json'), 'utf8'));
const cfg = () => path.join(APP, '.rankmadar/config.json');   // varies with the language, so an upgrade rewrites it
const read = (p) => fs.readFileSync(p, 'utf8');

try {
  await ok('install records every installer-managed file in the manifest', async () => {
    const p = plan({ root: APP, baseUrl: 'https://client.test', siteName: 'Client', lang: 'en' });
    const res = apply(p, {});
    assert.ok(res);
    const m = manifestOf(APP);
    const key = '.rankmadar/config.json';
    assert.ok(m.files[key], 'the manifest must record ' + key + ': ' + Object.keys(m.files).join(','));
    assert.equal(m.files[key].sha256, sha(read(cfg())), 'the recorded digest must match the file');
  });

  let original, backupId, originalDigest;
  await ok('an upgrade with a changed template replaces the file and creates a backup', async () => {
    original = read(cfg());
    originalDigest = sha(original);
    const up = upgrade(plan({ root: APP, baseUrl: 'https://client.test', siteName: 'Client', lang: 'ar' }), {});
    assert.ok(up.backup, 'an upgrade that replaces a file must back it up');
    backupId = path.basename(up.backup);
    const replaced = up.upgraded.find((u) => u.path === cfg());
    assert.ok(replaced, 'the changed file must be in upgraded: ' + JSON.stringify(up.upgraded));
    assert.equal(replaced.reason, 'replaced (backed up)');

    assert.ok(fs.existsSync(path.join(up.backup, '.rankmadar/config.json')), 'the backup must hold the previous file');
    assert.equal(sha(fs.readFileSync(path.join(up.backup, '.rankmadar/config.json'), 'utf8')), originalDigest, 'the backup must hold the original bytes');
    assert.notEqual(read(cfg()), original, 'the live file must actually differ after the upgrade');
  });

  await ok('rollback restores the original bytes and repairs the manifest digest', async () => {
    const rb = rollback(APP, {});
    assert.ok(rb.restored.includes('.rankmadar/config.json'), 'restored: ' + JSON.stringify(rb.restored));
    assert.equal(read(cfg()), original, 'the file must be byte-identical to the pre-upgrade content');
    assert.equal(sha(read(cfg())), originalDigest);
    const m = manifestOf(APP);
    assert.equal(m.files['.rankmadar/config.json'].sha256, originalDigest, 'the manifest must describe what is on disk now');
    assert.equal(rb.backup, backupId);
  });

  await ok('the operator next.config and source are still untouched end to end', async () => {
    assert.equal(read(path.join(APP, 'next.config.mjs')), 'export default { trailingSlash: true };\n');
    assert.equal(read(path.join(APP, 'pages/index.jsx')), 'export default function P() { return <main>home</main>; }\n');
  });

  await ok('rollback refuses to overwrite a file the operator edited after the upgrade', async () => {
    const up = upgrade(plan({ root: APP, baseUrl: 'https://client.test', siteName: 'Client', lang: 'en' }), {});
    assert.ok(up.backup || up.upgraded.length || up.kept.length);
    fs.appendFileSync(cfg(), '\n<!-- operator edit after the upgrade -->\n');
    const rb = rollback(APP, {});
    assert.ok(rb.refused.some((r) => r.path === '.rankmadar/config.json'), 'refused: ' + JSON.stringify(rb.refused));
    assert.match(read(cfg()), /operator edit after the upgrade/, 'the operator edit must survive');
  });

  await ok('the installer-managed file is restored again once nothing is dirty', async () => {
    // Clean the dirty file back to the manifest digest, then roll back once more.
    const m = manifestOf(APP);
    fs.writeFileSync(cfg(), read(cfg()).replace(/\n<!-- operator edit after the upgrade -->\n$/, ''));
    assert.equal(sha(read(cfg())), m.files['.rankmadar/config.json'].sha256);
    const rb = rollback(APP, {});
    assert.ok(rb.restored.length > 0, 'a clean file can be restored');
  });

  await ok('uninstall removes installer files only, and the app still runs its own source', async () => {
    const res = uninstall(APP, {});
    assert.ok(res);
    assert.ok(!fs.existsSync(path.join(APP, '.rankmadar/adapters/rankmadar.mjs')));
    assert.ok(fs.existsSync(path.join(APP, 'next.config.mjs')));
    assert.ok(fs.existsSync(path.join(APP, 'pages/index.jsx')));
  });
} finally {
  fs.rmSync(W, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' INSTALLER LIFECYCLE CHECKS PASSED');
