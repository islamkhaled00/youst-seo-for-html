#!/usr/bin/env node
/**
 * M6 / Task 5: the installer knows Next (App Router, Pages Router) and Express, and writes
 * integration files + instructions without touching the operator's source or next.config.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectProject, plan, apply, upgrade, rollback, uninstall } from '../packages/rankmadar-installer/src/index.mjs';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-inst-'));
const mk = (name, files) => {
  const dir = path.join(W, name);
  for (const [rel, body] of Object.entries(files)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, body);
  }
  return dir;
};

const NEXT_APP = mk('next-app', {
  'package.json': JSON.stringify({ dependencies: { next: '15.5.0', react: '19.0.0' } }),
  'next.config.mjs': 'export default { trailingSlash: true };\n',
  'app/layout.jsx': 'export default function L({ children }) { return <html><body>{children}</body></html>; }\n',
  'app/page.jsx': 'export default function P() { return <main>home</main>; }\n',
});
const NEXT_PAGES = mk('next-pages', {
  'package.json': JSON.stringify({ dependencies: { next: '15.5.0' } }),
  'pages/index.jsx': 'export default function P() { return <main>home</main>; }\n',
});
const EXPRESS = mk('express', {
  'package.json': JSON.stringify({ dependencies: { express: '4.22.0' } }),
  'server.js': "const express = require('express');\nconst app = express();\napp.get('/', (q, s) => s.send('<html></html>'));\n",
});
const STATIC = mk('static', { 'dist/index.html': '<html><head><title>x</title></head><body>home</body></html>' });

try {
  await ok('each framework is detected from real evidence', async () => {
    assert.equal(detectProject(NEXT_APP).kind, 'next-app');
    assert.equal(detectProject(NEXT_PAGES).kind, 'next-pages');
    assert.equal(detectProject(EXPRESS).kind, 'express');
    assert.equal(detectProject(STATIC).kind, 'static');
    assert.ok(detectProject(NEXT_APP).evidence.includes('app/ (App Router)'));
    assert.ok(detectProject(EXPRESS).evidence.some((e) => e.includes('express@')));
  });

  await ok('the plan lists integration files and never a competing next.config', async () => {
    for (const [dir, ids] of [[NEXT_APP, ['adapter-source', 'adapter-next-app', 'adapter-revalidate-app', 'adapter-doc']], [NEXT_PAGES, ['adapter-source', 'adapter-next-pages', 'adapter-revalidate-pages']], [EXPRESS, ['adapter-source', 'adapter-express']]]) {
      const p = plan({ root: dir, baseUrl: 'https://client.test', siteName: 'Client', lang: 'en' });
      const have = p.steps.map((s) => s.id);
      for (const id of ids) assert.ok(have.includes(id), dir + ' plan is missing ' + id + ': ' + have.join(','));
      assert.ok(!p.steps.some((s) => /next\.config/.test(s.path || '')), 'the installer must not write next.config');
    }
  });

  await ok('applying the plan writes the files and keeps the operator source intact', async () => {
    const before = fs.readFileSync(path.join(NEXT_APP, 'next.config.mjs'), 'utf8');
    const p = plan({ root: NEXT_APP, baseUrl: 'https://client.test', siteName: 'Client', lang: 'ar' });
    apply(p, {});
    assert.ok(fs.existsSync(path.join(NEXT_APP, '.rankmadar/adapters/rankmadar.mjs')));
    assert.ok(fs.existsSync(path.join(NEXT_APP, '.rankmadar/adapters/next-app.mjs')));
    assert.ok(fs.existsSync(path.join(NEXT_APP, '.rankmadar/INTEGRATION.md')));
    assert.equal(fs.readFileSync(path.join(NEXT_APP, 'next.config.mjs'), 'utf8'), before, 'next.config must be byte-identical');
    assert.equal(fs.readFileSync(path.join(NEXT_APP, 'app/page.jsx'), 'utf8'), 'export default function P() { return <main>home</main>; }\n');
  });

  await ok('the generated source names the environment and the website, not a secret', async () => {
    const src = fs.readFileSync(path.join(NEXT_APP, '.rankmadar/adapters/rankmadar.mjs'), 'utf8');
    assert.match(src, /createMetadataSource/);
    assert.match(src, /RANKMADAR_WEBSITE/);
    assert.match(src, /RANKMADAR_CACHE_TTL_MS/);
    assert.doesNotMatch(src, /password|secret\s*=\s*["'][^"']+/i, 'no secrets in generated code');
    const doc = fs.readFileSync(path.join(NEXT_APP, '.rankmadar/INTEGRATION.md'), 'utf8');
    assert.match(doc, /RANKMADAR_REVALIDATE_SECRET/);
    assert.match(doc, /ملاحظات|Notes/, 'the instructions carry both languages');
  });

  await ok('re-running the installer is idempotent', async () => {
    const first = fs.readFileSync(path.join(NEXT_APP, '.rankmadar/adapters/rankmadar.mjs'), 'utf8');
    apply(plan({ root: NEXT_APP, baseUrl: 'https://client.test', siteName: 'Client', lang: 'ar' }), {});
    assert.equal(fs.readFileSync(path.join(NEXT_APP, '.rankmadar/adapters/rankmadar.mjs'), 'utf8'), first);
    const manifest = JSON.parse(fs.readFileSync(path.join(NEXT_APP, '.rankmadar/manifest.json'), 'utf8'));
    assert.ok(Object.keys(manifest.files).length > 0);
  });

  await ok('an operator edit survives upgrade (rollback when a backup exists)', async () => {
    const file = path.join(NEXT_APP, '.rankmadar/INTEGRATION.md');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8') + '\n<!-- operator note -->\n');
    const up = upgrade(plan({ root: NEXT_APP, baseUrl: 'https://client.test', siteName: 'Client', lang: 'ar' }), {});
    assert.ok(up);
    assert.match(fs.readFileSync(file, 'utf8'), /operator note/, 'upgrade must not clobber an edited file blindly');
    const backups = path.join(NEXT_APP, '.rankmadar/backups');
    if (fs.existsSync(backups) && fs.readdirSync(backups).length) {
      const rb = rollback(NEXT_APP, {});
      assert.ok(rb);
    } else {
      console.log('  NOT VERIFIED: rollback — no backup was created by this install path');
    }
  });

  await ok('uninstall removes only installer files', async () => {
    const res = uninstall(NEXT_APP, {});
    assert.ok(res);
    assert.ok(!fs.existsSync(path.join(NEXT_APP, '.rankmadar/adapters/rankmadar.mjs')));
    assert.ok(fs.existsSync(path.join(NEXT_APP, 'next.config.mjs')), 'the operator config must survive');
    assert.ok(fs.existsSync(path.join(NEXT_APP, 'app/page.jsx')), 'the operator source must survive');
  });

  await ok('express and static installs produce their own plan without adapter leakage', async () => {
    const e = plan({ root: EXPRESS, baseUrl: 'https://e.test', siteName: 'E', lang: 'en' });
    assert.ok(e.steps.some((s) => s.id === 'adapter-express'));
    assert.ok(!e.steps.some((s) => s.id === 'adapter-next-app'), 'express must not get Next files');
    const s = plan({ root: STATIC, baseUrl: 'https://s.test', siteName: 'S', lang: 'en' });
    assert.ok(!s.steps.some((x) => String(x.id).startsWith('adapter-')), 'static HTML keeps the post-build path');
  });
} finally {
  fs.rmSync(W, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' INSTALLER FRAMEWORK CHECKS PASSED');
