#!/usr/bin/env node
/**
 * RankMadar SEO — batch scanner for a folder of static HTML pages.
 *
 *   node cli/scan.mjs <folder> [--out reports] [--match "/factories/"] [--every N] [--limit N]
 *                     [--keyword "عبارة"] [--locale ar] [--workers 6] [--fail-on bad] [--verbose]
 *
 * Parallel by default: the folder is split across `--workers` child processes, each scanning its
 * own slice; the parent merges the rows in a stable path order. Same files + same options = the
 * same report whether it ran on one worker or eight (tests/scan.test.mjs proves it).
 *
 * Writes <out>/scan-<stamp>.json and .csv, prints the first rows and a summary.
 * The keyphrase defaults to the first term of <meta name="keywords"> on that page; the language
 * defaults to the page's own <html lang> and only falls back when the page declares nothing.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeIndependent, pickMeta, htmlToText, headingOutline, headingLines, headingText } from '@rankmadar/core';

const SELF = fileURLToPath(import.meta.url);
const args = process.argv.slice(2);
const target = args.find((a) => !a.startsWith('--')) || '.';
const flag = (name, def) => {
  const i = args.indexOf('--' + name);
  return i === -1 ? def : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true);
};

const outDir = flag('out', path.join(process.cwd(), 'reports'));
const fixedKeyword = flag('keyword', null);
const limit = Number(flag('limit', 0)) || 0;
// No default language: without --locale every page is analysed in the language it declares in
// <html lang>. An explicit --locale still wins, because that is what the caller asked for.
const localeFlag = flag('locale', null);
const locale = localeFlag && localeFlag !== true ? String(localeFlag) : null;
// The engine implements Arabic and English thresholds only; anything else would silently be scored
// as English, so an unusable value fails loudly instead of being accepted and ignored.
const SUPPORTED_LANGS = new Set(['ar', 'en']);
const languageOf = (value) => (String(value || '').toLowerCase().match(/^([a-z]{2,3})(?:[-_]|$)/) || [])[1] || '';
if (locale && !SUPPORTED_LANGS.has(languageOf(locale))) {
  console.error('unsupported --locale "' + locale + '": the analysis engine implements ar and en');
  process.exit(2);
}
const failOn = flag('fail-on', null);
const match = flag('match', null);
const every = Number(flag('every', 0)) || 0;
const verbose = !!flag('verbose', false);
const workers = Math.max(1, Math.min(Number(flag('workers', 0)) || Math.min(8, Math.max(1, (os.cpus() || [{}]).length - 1)), 16));
const filesFile = flag('files-file', null);
const workerOut = flag('worker-out', null);

const SKIP_DIRS = new Set(['node_modules', '.git', '.github', 'reports', 'dist', 'img', 'media', 'downloads']);
const MAX_BYTES = 2 * 1024 * 1024;

function walk(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(full, acc);
    } else if (/\.html?$/i.test(entry.name)) {
      const st = fs.statSync(full);
      if (st.size <= MAX_BYTES) acc.push({ full, size: st.size });
    }
  }
  return acc;
}

function keywordFor(html) {
  if (fixedKeyword && fixedKeyword !== true) return String(fixedKeyword);
  const m = String(html).match(/<meta\s+[^>]*name=["']keywords["'][^>]*content=["']([^"']*)["']/i);
  if (!m) return '';
  return m[1].split(/[,،]/).map((s) => s.trim()).filter(Boolean)[0] || '';
}

/** The language a page declares, or the explicit --locale. `ar` last, only when nothing is said. */
const LANG_FALLBACK = 'ar';
const langFor = (html) => {
  if (locale) return languageOf(locale) || LANG_FALLBACK;
  const attr = (String(html).match(/<html\b[^>]*\blang\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
  return languageOf(attr) || LANG_FALLBACK;
};

/** Scans one file and returns its report row (never throws). */
async function scanOne(absPath) {
  let html;
  try { html = fs.readFileSync(absPath, 'utf8'); } catch (e) { return { absPath, error: e.message }; }
  try {
    const meta = pickMeta(html);
    const relDir = path.relative(target, path.dirname(absPath)).replace(/\\/g, '/');
    const slug = relDir ? relDir.split('/').filter(Boolean).pop() : '';
    // The independent analyser is the only engine: it takes the visible text, not the markup, so
    // tags never inflate the word count. Everything else (scores, ratings, states) comes from the
    // Rust component — there is no vendor assessor to fall back to.
    //
    // The text comes from `htmlToText`, the same extraction `rankmadar analyze` and the analysis
    // endpoint use, so the two shipped commands cannot disagree about the same page. In particular
    // it keeps one line per block element: the keyphrase distribution verdict counts *regions*, and
    // a flattened page is a single region, which makes the verdict `not_applicable` and silently
    // drops a 2.0-weight assessment from the score (the audit's D1: 77 on the scan, 43 via the
    // analysis path, for a page that never mentions the keyphrase).
    const lang = langFor(html);
    // The page's own outline. `htmlToText` flattens `<h1>Title</h1>` into a line, so without this
    // the structure assessment reports a missing H1 on a page that has one — and this scanner then
    // disagrees with `rankmadar analyze` about the same file (they must agree: it is the same engine).
    const outline = headingOutline(html);
    const res = await analyzeIndependent({
      content: htmlToText(html),
      headings: headingLines(outline),
      headingsText: headingText(outline),
      keyphrase: keywordFor(html),
      title: meta.title,
      description: meta.description,
      slug,
      permalink: meta.canonical || ('https://local.test/' + relDir + '/'),
      lang,
    });
    const all = [...(res.checks.seo || []), ...(res.checks.readability || [])].filter((r) => r.text);
    const by = (tag) => all.filter((r) => r.rating === tag);
    return {
      absPath,
      row: {
        title: meta.title,
        descriptionLength: meta.description.length,
        hasCanonical: !!meta.canonical,
        robots: meta.robots,
        language: lang,
        words: res.measurements.wordCount,
        seoScore: res.scores.seo,
        readabilityScore: res.scores.readability,
        distribution: res.distribution ? res.distribution.state : null,
        bad: by('bad').length,
        ok: by('ok').length,
        good: by('good').length,
        problems: by('bad').map((r) => r.id),
        checks: (res.checks.seo || []).length + (res.checks.readability || []).length,
      },
    };
  } catch (e) {
    return { absPath, error: e.message };
  }
}

/* ---------------------------------------------------------- worker mode */
if (filesFile && workerOut) {
  const list = fs.readFileSync(filesFile, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean);
  const fd = fs.openSync(workerOut, 'w');
  for (const absPath of list) fs.writeSync(fd, JSON.stringify(await scanOne(absPath)) + '\n');
  fs.closeSync(fd);
  process.exit(0);
}

/* ---------------------------------------------------------- parent mode */
let files = walk(path.resolve(target));
if (match && match !== true) {
  const needle = String(match);
  files = files.filter((f) => f.full.replace(/\\/g, '/').includes(needle));
}
if (every > 1) files = files.filter((_, i) => i % every === 0);
const subset = limit ? files.slice(0, limit) : files;
const list = subset.map((f) => f.full);

console.log(`scanning ${list.length} of ${files.length} HTML files in ${path.resolve(target)} — ${workers} worker(s)`);

const t0 = Date.now();
fs.mkdirSync(outDir, { recursive: true });
const tmpDir = path.join(outDir, '.work');
fs.mkdirSync(tmpDir, { recursive: true });

function runWorker(index, slice) {
  const chunkFile = path.join(tmpDir, `chunk-${index}.txt`);
  const outFile = path.join(tmpDir, `out-${index}.jsonl`);
  fs.writeFileSync(chunkFile, slice.join('\n'), 'utf8');
  const childArgs = [SELF, target, '--files-file', chunkFile, '--worker-out', outFile, '--out', outDir];
  if (locale) childArgs.push('--locale', locale);
  if (fixedKeyword && fixedKeyword !== true) childArgs.push('--keyword', String(fixedKeyword));
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, childArgs, { stdio: ['ignore', 'ignore', 'inherit'] });
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error('worker ' + index + ' exited ' + code))));
    child.on('error', reject);
  }).then(() => {
    const lines = fs.readFileSync(outFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    fs.unlinkSync(chunkFile);
    fs.unlinkSync(outFile);
    return lines;
  });
}

const slices = Array.from({ length: workers }, () => []);
list.forEach((file, i) => slices[i % workers].push(file));

const results = workers === 1
  ? await runWorker(0, slices[0])
  : (await Promise.all(slices.map((slice, i) => (slice.length ? runWorker(i, slice) : Promise.resolve([]))))).flat();

const rows = results
  .map((r) => {
    const rel = path.relative(target, r.absPath).replace(/\\/g, '/');
    return r.error ? { file: rel, error: r.error } : Object.assign({ file: rel }, r.row);
  })
  .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));

const skipped = rows.filter((r) => r.error).length;
const elapsed = ((Date.now() - t0) / 1000).toFixed(1);

const csvCell = (v) => {
  const s = Array.isArray(v) ? v.join(' | ') : (v === null || v === undefined ? '' : String(v));
  return '"' + s.replace(/"/g, '""').replace(/\r?\n/g, ' ') + '"';
};
const headers = ['file', 'title', 'language', 'words', 'seoScore', 'readabilityScore', 'distribution', 'bad', 'ok', 'good', 'checks', 'descriptionLength', 'hasCanonical', 'robots', 'problems', 'error'];
const csv = [headers.join(',')].concat(rows.map((r) => headers.map((h) => csvCell(r[h])).join(','))).join('\n');

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const jsonPath = path.join(outDir, `scan-${stamp}.json`);
const csvPath = path.join(outDir, `scan-${stamp}.csv`);
fs.writeFileSync(jsonPath, JSON.stringify({ target: path.resolve(target), locale, workers, elapsed, count: rows.length, rows }, null, 2));
fs.writeFileSync(csvPath, '\uFEFF' + csv, 'utf8');
try { fs.rmdirSync(tmpDir); } catch (e) { /* leaves an empty .work dir only */ }

const scored = rows.filter((r) => !r.error);
const shown = verbose ? scored : scored.slice(0, 40);
for (const r of shown) {
  console.log([String(r.language || '--').padEnd(2), String(r.seoScore).padStart(3), String(r.readabilityScore).padStart(3), String(r.distribution || '--').padEnd(14), String(r.bad).padStart(2) + 'م', r.file].join('  '));
}
if (scored.length > shown.length) console.log('  … و' + (scored.length - shown.length) + ' صفحة أخرى في التقرير');

const avg = (key) => (scored.length ? Math.round(scored.reduce((s, r) => s + r[key], 0) / scored.length) : 0);
const worstIds = {};
for (const r of scored) for (const id of r.problems) worstIds[id] = (worstIds[id] || 0) + 1;
const worst = Object.entries(worstIds).sort((a, b) => b[1] - a[1]).slice(0, 8);

console.log('\n--- summary ---');
console.log('pages     :', scored.length, skipped ? `(+${skipped} skipped/errors)` : '');
console.log('avg SEO   :', avg('seoScore'), '| avg readability:', avg('readabilityScore'), '| avg checks:', avg('checks'));
console.log('time      :', elapsed + 's', '(' + (scored.length ? (Number(elapsed) / scored.length).toFixed(2) : 0) + 's/page, ' + workers + ' workers)');
console.log('top problems:');
for (const [id, n] of worst) console.log('  ' + String(n).padStart(4) + '×  ' + id);
console.log('report    :', csvPath);

if (failOn === 'bad') {
  const bad = scored.filter((r) => r.bad > 0);
  console.log('\nfail-on bad →', bad.length, 'page(s) with problems');
  process.exit(bad.length ? 1 : 0);
}
