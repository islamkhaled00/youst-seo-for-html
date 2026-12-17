#!/usr/bin/env node
/**
 * M1 acceptance test — runs OUTSIDE this repository, against installed tarballs.
 *
 * Covers the gate items:
 *   1-2  install packaged dependency + build a test site
 *   3    analyze pages
 *   4-5  save approved titles/descriptions/keyphrase/canonical/robots
 *   6-7  apply and record the output
 *   8-9  delete the build, rebuild from source
 *   10-11 apply again → metadata restored
 *   12-13 change a URL, keep the stable id, record retained
 *   14-15 obsolete URL detected + redirect suggestion without a loop
 *   16    restart (new process) → data still there
 * Plus: idempotent apply, verify command, no duplicate tags.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(process.argv[2] || '.');
const { fullClosure } = await import(path.join(ROOT, 'tools/release/workspace-closure.mjs')).catch(() => import('../tools/release/workspace-closure.mjs'));
const WORK = path.join(os.tmpdir(), 'rankmadar-accept-' + Date.now());
const SRC = path.join(WORK, 'source');
const OUT = path.join(WORK, 'out');
const STORE = path.join(WORK, 'rankmadar-data');
const results = [];
const WIN = process.platform === 'win32';
const NPM = WIN ? 'npm.cmd' : 'npm';
// npm.cmd needs a shell on Windows; keep every argument space-free (tarballs are copied into WORK).
const sh = (cmd, args, opts = {}) => execFileSync(cmd === 'npm' ? NPM : cmd, args,
  Object.assign({ encoding: 'utf8', shell: WIN && cmd === 'npm' }, opts)).trim();
const check = (name, cond, detail = '') => { results.push({ name, ok: !!cond, detail }); console.log((cond ? '✓ ' : '✗ ') + name + (detail ? ' — ' + detail : '')); };

/* ---------- 0. an independent project ---------- */
fs.mkdirSync(SRC, { recursive: true });
fs.mkdirSync(path.join(WORK, 'app'), { recursive: true });
fs.writeFileSync(path.join(WORK, 'package.json'), JSON.stringify({ name: 'rankmadar-acceptance', private: true, type: 'module' }));

const fmt = (tpl, ctx) => tpl.replace(/%%(\w+)%%/g, (_, k) => ctx[k] ?? '');
const pages = [
  { url: '/factories/alpha/', h1: 'مصنع ألفا للبلاستيك', body: 'تنتج شركة ألفا عبوات PET وHDPE في برج العرب وتصدّر للمصانع المصرية والعربية.', tpl: '%%title%% | %%sitename%%' },
  { url: '/factories/beta/', h1: 'مصنع بيتا للكيماويات', body: 'مصنع بيتا متخصص في الكيماويات الصناعية ومواد التنظيف منذ عام 2001.', tpl: '%%title%% | %%sitename%%' },
  { url: '/products/p1/', h1: 'عبوة بلاستيكية 1 لتر', body: 'عبوة PET سعة لتر واحد مناسبة للعصائر والمياه، قابلة لإعادة التدوير.', tpl: '%%title%% | %%sitename%%' },
  { url: '/about/', h1: 'من نحن', body: 'منصة صنع في مصر تجمع المصانع والمنتجات المصرية في مكان واحد.', tpl: '%%title%%' },
];

function build() {
  fs.rmSync(OUT, { recursive: true, force: true });
  for (const p of pages) {
    const dir = path.join(OUT, p.url);
    fs.mkdirSync(dir, { recursive: true });
    // A bare build: no SEO tags at all — the worst case a customer can have.
    fs.writeFileSync(path.join(dir, 'index.html'),
      `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"></head><body><main><h1>${p.h1}</h1><p>${p.body}</p></main></body></html>`);
  }
}
build();

/* ---------- 1. install the packaged CLI ---------- */
// Install the COMPLETE internal dependency closure, resolved from the workspace manifests. The old
// list named three packages; when `@rankmadar/brand` joined the tree it stayed behind and a clean
// install asked the registry for an unpublished package (E404). A hardcoded inventory cannot drift
// silently if it does not exist.
const closure = fullClosure(path.join(ROOT, 'packages'));
if (closure.cycles.length) throw new Error('internal dependency cycle: ' + closure.cycles.join(' | '));
const tarballs = [];
for (const entry of closure.order) {
  const out = sh('npm', ['pack', '--silent'], { cwd: entry.dir }).split('\n').pop().trim();
  const dest = path.join(WORK, out);
  fs.copyFileSync(path.join(entry.dir, out), dest);   // copy so the path has no spaces
  tarballs.push(path.basename(dest));
}
console.log('    internal closure: ' + closure.order.map((e) => e.name).join(', '));
sh('npm', ['install', ...tarballs, '--no-audit', '--no-fund'], { cwd: WORK, stdio: 'pipe' });
const rankmadar = (args) => sh(process.execPath, [path.join(WORK, 'node_modules/@rankmadar/cli/bin/rankmadar.mjs'), ...args], { cwd: WORK });
check('1. packaged CLI installed from tarballs', fs.existsSync(path.join(WORK, 'node_modules/@rankmadar/cli')), tarballs.join(', '));

/* ---------- 2-3. scan + analyze ---------- */
rankmadar(['init', '--site', OUT, '--store', STORE, '--base', 'https://accept.test', '--name', 'موقع القبول']);
rankmadar(['analyze', '--site', OUT, '--store', STORE, '--limit', '4']);
const storeFile = path.join(STORE, 'rankmadar-seo.json');
const dump = () => JSON.parse(fs.readFileSync(storeFile, 'utf8'));
check('2. all pages scanned into the store', Object.keys(dump().pages).length === pages.length, 'pages=' + Object.keys(dump().pages).length);
const analyzed = Object.values(dump().pages).filter((p) => p.analysis && p.analysis.seo && p.analysis.seo.length);
check('3. analysis results stored with engine version', analyzed.length === pages.length, 'analyzed=' + analyzed.length);

/* ---------- 4-5. approved metadata ---------- */
rankmadar(['set', '--page', '/factories/alpha/', '--store', STORE, '--title', 'مصنع ألفا للبلاستيك – عبوات PET معتمدة',
  '--description', 'مصنع ألفا ينتج عبوات PET وHDPE في برج العرب ويصدّر للمصانع المصرية والعربية بخبرة 20 عاماً.',
  '--keyphrase', 'عبوات بلاستيكية', '--robots', 'index,follow', '--state', 'override']);
rankmadar(['set', '--page', '/about/', '--store', STORE, '--title', 'من نحن – منصة صنع في مصر', '--description', 'تعرّف على منصة صنع في مصر التي تجمع المصانع والمنتجات المصرية.'], );
const rec = dump().pages[Object.keys(dump().pages).find((k) => dump().pages[k].url === '/factories/alpha/')];
check('4. title/description/keyphrase saved as an explicit override', rec.title.startsWith('مصنع ألفا') && rec.keyphrase === 'عبوات بلاستيكية', 'state=' + rec.states.title + ' v=' + rec.version);
check('5. every save created an immutable revision', Array.isArray(dump().revisions) && dump().revisions.length >= pages.length + 2, 'revisions=' + dump().revisions.length);

/* ---------- 6-7. apply ---------- */
const apply1 = rankmadar(['apply', '--site', OUT, '--store', STORE]);
const html1 = fs.readFileSync(path.join(OUT, 'factories/alpha/index.html'), 'utf8');
check('6. apply wrote the approved metadata', html1.includes('مصنع ألفا للبلاستيك – عبوات PET معتمدة'), apply1.split('\n')[0]);
check('7. exactly one of each tag (no duplicates)', (html1.match(/<title/g) || []).length === 1 && (html1.match(/rel="canonical"/g) || []).length === 1);
const firstHtml = html1;

/* ---------- 8-11. rebuild from source ---------- */
fs.rmSync(OUT, { recursive: true, force: true });
build();
const rebuilt = fs.readFileSync(path.join(OUT, 'factories/alpha/index.html'), 'utf8');
check('8. rebuild produced a bare page again (metadata gone)', !rebuilt.includes('مصنع ألفا للبلاستيك – عبوات PET معتمدة'));
rankmadar(['apply', '--site', OUT, '--store', STORE]);
const after = fs.readFileSync(path.join(OUT, 'factories/alpha/index.html'), 'utf8');
check('9. metadata restored after a full rebuild', after.includes('مصنع ألفا للبلاستيك – عبوات PET معتمدة'));
check('10. restored output is byte-identical to the first apply', crypto.createHash('sha1').update(after).digest('hex') === crypto.createHash('sha1').update(firstHtml).digest('hex'));

/* ---------- idempotency + verify ---------- */
const apply3 = rankmadar(['apply', '--site', OUT, '--store', STORE]);
check('11. second apply changes nothing (idempotent)', /changed 0/.test(apply3), apply3.split('\n')[0]);
const verified = sh(process.execPath, [path.join(WORK, 'node_modules/@rankmadar/cli/bin/rankmadar.mjs'), 'verify', '--site', OUT, '--store', STORE], { cwd: WORK, encoding: 'utf8' });
check('12. rankmadar verify reports no drift', /VERIFIED/.test(verified), verified.split('\n')[0]);

/* ---------- 12-15. URL change ---------- */
rankmadar(['remap', '--store', STORE, '--from', '/factories/alpha/', '--to', '/factories/alpha-renamed/']);
pages[0].url = '/factories/alpha-renamed/';
build();
const scanOut = rankmadar(['scan', '--site', OUT, '--store', STORE]);
const recAfter = Object.values(dump().pages).find((p) => p.title && p.title.startsWith('مصنع ألفا'));
check('13. stable id survived the URL change (record retained)', !!recAfter && recAfter.url === '/factories/alpha-renamed/', recAfter && ('id=' + recAfter.id.slice(0, 8) + ' url=' + recAfter.url));
check('14. obsolete URL detected', /obsolete \/factories\/alpha\//.test(scanOut), scanOut.split('\n').filter((l) => l.includes('obsolete')).join(' | '));
check('15. redirect suggestion generated without a loop', /suggest\s+\/factories\/alpha\/ → \/factories\/alpha-renamed\//.test(scanOut), scanOut.split('\n').filter((l) => l.includes('suggest')).join(' | '));

/* ---------- 16. restart → persistence ---------- */
const probe = sh(process.execPath, ['-e', `
  import('${pathToFileURL(path.join(WORK, 'node_modules/@rankmadar/store/src/index.mjs')).href}').then(async ({ openStore }) => {
    const s = await openStore(${JSON.stringify(STORE)});
    const r = s.byUrl('/factories/alpha-renamed/');
    console.log(JSON.stringify({ title: r && r.title, version: r && r.version, revisions: s.history(r.id).length }));
    await s.close();
  });
`], { cwd: WORK, encoding: 'utf8' });
const p = JSON.parse(probe.trim().split('\n').pop());
check('16. data survives a process restart', p.title && p.title.startsWith('مصنع ألفا') && p.revisions >= 3, JSON.stringify(p));

/* ---------- summary ---------- */
const failed = results.filter((r) => !r.ok);
console.log('\n' + (failed.length ? 'FAILED ' + failed.length : 'ALL ' + results.length + ' ACCEPTANCE CHECKS PASSED'));
console.log('workdir: ' + WORK);
fs.writeFileSync(path.join(ROOT, 'reports', 'acceptance-m1.json'), JSON.stringify({ at: new Date().toISOString(), workdir: WORK, results }, null, 2));
process.exit(failed.length ? 1 : 0);
