#!/usr/bin/env node
/**
 * The shipped package carries the Rust artifact and runs it outside the repository.
 *
 * Written after the real defect this catches: the first tarball contained the loader but no
 * `.wasm`, and `exports` did not expose the loader at all — a customer install would have
 * silently fallen back to the legacy analyzer.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const core = path.join(root, 'packages/rankmadar-core');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-pack-'));

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('✓', name); };

try {
  for (const f of fs.readdirSync(core).filter((f) => f.endsWith('.tgz'))) fs.rmSync(path.join(core, f));
  // `npm pack` has to run through a shell, and the shell is not always cmd: running `cmd /c`
  // unconditionally made this suite Windows-only, which is why CI never executed it and the
  // platform coupling went unnoticed. cmd on Windows, sh everywhere else.
  const shell = process.platform === 'win32' ? ['cmd', ['/c', 'npm pack --silent']] : ['sh', ['-c', 'npm pack --silent']];
  const out = execFileSync(shell[0], shell[1], { cwd: core, encoding: 'utf8' }).trim().split(/\r?\n/).pop();
  const tgz = path.join(core, out);
  assert.ok(fs.existsSync(tgz), 'npm pack produced ' + out);

  // bsdtar on Windows reads "E:\..." as a remote host; run it from the directory instead.
  const list = execFileSync('tar', ['-tzf', out], { cwd: core, encoding: 'utf8' });
  ok('the artifact is inside the tarball', () => {
    assert.match(list, /package\/wasm\/rankmadar_keyphrase_distribution\.wasm/);
  });

  ok('the loader is exported for consumers', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(core, 'package.json'), 'utf8'));
    assert.equal(pkg.exports['./lib/keyphrase-distribution-wasm'], './src/lib/keyphrase-distribution-wasm.mjs');
  });

  const app = path.join(work, 'app');
  fs.mkdirSync(path.join(app, 'node_modules/@rankmadar/core'), { recursive: true });
  // bsdtar on Windows cannot resolve absolute `-C`/archive arguments here; keep every operand
  // relative and run from the scratch directory.
  fs.copyFileSync(tgz, path.join(work, 'rankmadar-core.tgz'));
  execFileSync('tar', ['-xzf', 'rankmadar-core.tgz', '-C', 'app/node_modules/@rankmadar/core', '--strip-components=1'], { cwd: work });

  const probe = `
    import { loadDistributionWasm, assessDistribution } from '@rankmadar/core/lib/keyphrase-distribution-wasm';
    const para = 'The plant ships certified containers to bottlers across Europe every week, and each batch is audited before it leaves the warehouse in Alexandria, with the record travelling with the goods.';
    const doc = (kp, n) => Array.from({ length: n }, (_, i) => kp + ' ' + i + ' — ' + para).join('\\n\\n');
    const inst = await loadDistributionWasm();
    const en = assessDistribution(inst, { text: doc('PET bottles', 8), keyphrase: 'PET bottles', lang: 'en' });
    const ar = assessDistribution(inst, { text: doc('زجاجات بلاستيكية', 8), keyphrase: 'زجاجات بلاستيكية', lang: 'ar' });
    console.log(JSON.stringify({ en: { state: en.state, score: en.score, engine: en.engine }, ar: { state: ar.state, score: ar.score, arabic: /[\\u0600-\\u06FF]/.test(ar.recommendation) } }));
  `;
  fs.writeFileSync(path.join(app, 'probe.mjs'), probe);

  ok('a clean install outside the repository produces the Rust assessment', () => {
    const res = JSON.parse(execFileSync(process.execPath, ['probe.mjs'], { cwd: app, encoding: 'utf8' }));
    assert.equal(res.en.engine, 'rust-wasm');
    assert.equal(res.en.state, 'even');
    assert.equal(res.ar.state, 'even');
    assert.equal(res.ar.arabic, true);
  });

  ok('it still works in a fresh process', () => {
    const res = JSON.parse(execFileSync(process.execPath, ['probe.mjs'], { cwd: app, encoding: 'utf8' }));
    assert.equal(res.en.engine, 'rust-wasm');
  });

  ok('a corrupted artifact fails loudly instead of pretending', () => {
    const wasm = path.join(app, 'node_modules/@rankmadar/core/wasm/rankmadar_keyphrase_distribution.wasm');
    fs.copyFileSync(wasm, wasm + '.good');
    fs.writeFileSync(wasm, 'not wasm at all');
    fs.writeFileSync(path.join(app, 'bad.mjs'), `
      import { loadDistributionWasm } from '@rankmadar/core/lib/keyphrase-distribution-wasm';
      try { await loadDistributionWasm(); console.log('LOADED'); } catch (e) { console.log('REJECTED'); }
    `);
    const res = execFileSync(process.execPath, ['bad.mjs'], { cwd: app, encoding: 'utf8' }).trim();
    fs.copyFileSync(wasm + '.good', wasm);
    assert.equal(res, 'REJECTED', 'corrupted artifact must not load');
  });
} finally {
  fs.rmSync(work, { recursive: true, force: true });
  for (const f of fs.readdirSync(core).filter((f) => f.endsWith('.tgz'))) fs.rmSync(path.join(core, f));
}
console.log('\nALL ' + n + ' PACKAGED ARTIFACT CHECKS PASSED');
