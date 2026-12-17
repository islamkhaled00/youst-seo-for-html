#!/usr/bin/env node
/**
 * Real Next.js verification — App Router + static export.
 *
 * What it proves:
 *   • the packaged @rankmadar/next installs next to a real Next app
 *   • `next build` (output: 'export') produces out/
 *   • processOutput/withRankMadar fills only what is missing (existing metadata kept)
 *   • nested routes and generated dynamic routes are handled
 *   • a rebuild is idempotent
 *
 * What it does NOT prove: SSR runtime integration. Static export only, as stated.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(process.argv[2] || '.');
const W = path.join(os.tmpdir(), 'rankmadar-next-verify-' + Date.now());
const WIN = process.platform === 'win32';
const NPM = WIN ? 'npm.cmd' : 'npm';
const sh = (cmd, args, opts = {}) => execFileSync(cmd === 'npm' ? NPM : cmd, args,
  Object.assign({ encoding: 'utf8', shell: WIN && cmd === 'npm', stdio: 'pipe' }, opts)).trim();

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log((ok ? '✓ ' : '✗ ') + name + (detail ? ' — ' + detail : '')); };

fs.mkdirSync(path.join(W, 'app/blog/[slug]'), { recursive: true });
fs.mkdirSync(path.join(W, 'app/about'), { recursive: true });
fs.writeFileSync(path.join(W, 'package.json'), JSON.stringify({
  name: 'rankmadar-next-verify', private: true,
  scripts: { build: 'next build' },
  dependencies: { next: '15.1.6', react: '19.0.0', 'react-dom': '19.0.0', '@rankmadar/next': '1.0.0', '@rankmadar/core': '1.0.0' },
}, null, 2));

// pages: home (no metadata), about (own metadata that must survive), dynamic blog post
fs.writeFileSync(path.join(W, 'app/layout.js'), `export default function Root({ children }) { return (<html lang="ar" dir="rtl"><body>{children}</body></html>); }`);
fs.writeFileSync(path.join(W, 'app/page.js'), `export default function Home() { return (<main><h1>الصفحة الرئيسية</h1><p>اختبار إضافة يوست على مشروع Next حقيقي ببناء ثابت.</p></main>); }`);
fs.writeFileSync(path.join(W, 'app/about/page.js'), `
export const metadata = { title: 'عن الشركة — عنوان من Next', description: 'وصف مكتوب يدوياً داخل المشروع ويجب ألا يُلمس.' };
export default function About() { return (<main><h1>عن الشركة</h1><p>هذا الوصف موجود مسبقاً في الكود.</p></main>); }
`);
fs.writeFileSync(path.join(W, 'app/blog/[slug]/page.js'), `
export async function generateStaticParams() { return [{ slug: 'first' }, { slug: 'second' }]; }
export default async function Post({ params }) { const { slug } = await params; return (<main><h1>مقال {slug}</h1><p>محتوى المقال رقم {slug} للاختبار.</p></main>); }
`);
fs.writeFileSync(path.join(W, 'next.config.mjs'), `
import { withRankMadar } from '@rankmadar/next';
export default withRankMadar({ output: 'export', images: { unoptimized: true } }, { base: 'https://next.accept.test', outDir: 'out' });
`);

// install packaged plugin + next
// Resolve the closure instead of naming two packages: the adapter really depends on core, and a
// hardcoded pair stops being true the moment the graph grows.
const { internalClosure } = await import(path.join(ROOT, 'tools/release/workspace-closure.mjs'));
const closure = internalClosure({ packagesDir: path.join(ROOT, 'packages'), roots: ['@rankmadar/next'] });
const tarballs = [];
for (const entry of closure.order) {
  const file = sh('npm', ['pack', '--silent'], { cwd: entry.dir }).split('\n').pop().trim();
  fs.copyFileSync(path.join(entry.dir, file), path.join(W, file));
  tarballs.push(file);
}
console.log('    next closure: ' + closure.order.map((e) => e.name).join(', '));
sh('npm', ['install', ...tarballs, '--no-audit', '--no-fund'], { cwd: W });
check('packages installed with a real Next app', fs.existsSync(path.join(W, 'node_modules/next')) && fs.existsSync(path.join(W, 'node_modules/@rankmadar/next')), tarballs.join(', '));

// build
let buildOk = true, buildOut = '';
try { buildOut = sh('npm', ['run', 'build'], { cwd: W }); } catch (e) { buildOk = false; buildOut = (e.stdout || '') + (e.stderr || '') + (e.message || ''); }
check('next build (output: export) succeeded', buildOk, buildOk ? 'ok' : buildOut.slice(-800));

const out = path.join(W, 'out');
check('out/ directory exists', fs.existsSync(out), out);

// The reliable lifecycle: run the CLI after `next build` (documented in docs/PLUGIN.md).
const cliBin = path.join(W, 'node_modules/@rankmadar/next/bin/rankmadar-next.mjs');
let cliOut = '';
try { cliOut = sh(process.execPath, [cliBin, '--site', out, '--base', 'https://next.accept.test']); }
catch (e) { cliOut = (e.stdout || '') + (e.stderr || ''); }
check('rankmadar-next post-build ran', /changed\s*:\s*\d+/.test(cliOut), cliOut.split('\n')[0] || 'no output');

// Next emits either dir/index.html or dir.html depending on trailingSlash
const findPage = (dir, slug) => {
  for (const cand of [path.join(dir, slug, 'index.html'), path.join(dir, slug + '.html'), path.join(dir, slug)]) {
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
  }
  return null;
};
const homePath = findPage(out, 'index.html') || path.join(out, 'index.html');
const aboutPath = findPage(out, 'about');
const post1Path = findPage(out, 'blog/first');
check('about.html and blog/first rendered', !!aboutPath && !!post1Path, (aboutPath || 'missing') + ' · ' + (post1Path || 'missing'));
if (!aboutPath || !post1Path) { console.log('\nFAILED — cannot continue'); process.exit(1); }
const home = fs.readFileSync(homePath, 'utf8');
const about = fs.readFileSync(aboutPath, 'utf8');
const post1 = fs.readFileSync(post1Path, 'utf8');

check('home got a title + description + canonical', /<title>[^<]+<\/title>/.test(home) && /name="description"/.test(home) && /rel="canonical"/.test(home), (home.match(/<title>([^<]*)/) || [])[1] || 'no title');
check('metadata written in the project is preserved', about.includes('عن الشركة — عنوان من Next') && about.includes('وصف مكتوب يدوياً داخل المشروع ويجب ألا يُلمس'));
check('dynamic route (blog/first) generated and filled', /<title>[^<]+<\/title>/.test(post1), (post1.match(/<title>([^<]*)/) || [])[1] || 'no title');
check('sitemap written', fs.existsSync(path.join(out, 'sitemap.xml')), fs.existsSync(path.join(out, 'sitemap.xml')) ? 'yes' : 'missing');

// idempotency: a second post-build pass must not duplicate tags
const before = [home, about, post1].join('');
try { sh(process.execPath, [cliBin, '--site', out, '--base', 'https://next.accept.test']); } catch {}
const after = [homePath, aboutPath, post1Path].map((f) => fs.readFileSync(f, 'utf8')).join('');
check('second post-build pass does not duplicate tags', (after.match(/<title/g) || []).length === (before.match(/<title/g) || []).length, 'titles before/after: ' + (before.match(/<title/g) || []).length + '/' + (after.match(/<title/g) || []).length);

const failed = results.filter((r) => !r.ok);
console.log('\n' + (failed.length ? 'FAILED ' + failed.length + '/' + results.length : 'ALL ' + results.length + ' NEXT CHECKS PASSED'));
console.log('workdir: ' + W);
fs.mkdirSync(path.join(ROOT, 'reports'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'reports', 'next-verify.json'), JSON.stringify({
  at: new Date().toISOString(), next: (JSON.parse(fs.readFileSync(path.join(W, 'node_modules/next/package.json'), 'utf8')) || {}).version, workdir: W, results,
}, null, 2));
process.exit(failed.length ? 1 : 0);
