#!/usr/bin/env node
/**
 * RankMadar rebrand inventory — reproducible classification of every legacy
 * "youst" occurrence in the tracked tree.
 *
 * From the repository root:
 *   node scripts/rebrand-inventory.mjs            # write docs/REBRAND-INVENTORY.md
 *   node scripts/rebrand-inventory.mjs --stdout   # print the markdown only
 *
 * It shells out to `git grep` (the same commands it prints into the document)
 * and classifies every occurrence with the ordered rules below. It writes only
 * docs/REBRAND-INVENTORY.md.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const PATTERNS = ['YOUST', 'Youst', 'youst', '@youst/', 'youstseo', 'youst-seo', 'youst-seo-for-html'];

/* ------------------------------------------------------------------ rules */

// (b) History, notices and frozen artifacts. Never renamed.
const HISTORICAL = [
  /^CHANGELOG\.md$/,
  /^LICENSE$/,
  /^release\//,
  /^proof\//,
  /^\.hermes\//,
  /^06_ship\//,
  /^\.parked-/,
  /^docs\/plans\//,
  /^docs\/evidence\//,
  /^docs\/ui-evidence\//,
  /^docs\/(M\d+-[A-Z-]*|M7-PARITY-AUDIT|TEST-EVIDENCE|DATA-INVENTORY-FIX)\.md$/,
  /^docs\/REBRAND-[A-Z-]+\.md$/,
];

// (c) Fixtures, harnesses and the compatibility tests that must keep the old
// name: they are the proof that the alias still works.
const FIXTURE = [
  /^tests\//,
  /^packages\/[^/]+\/test\//,
  /\.test\.mjs$/,
  /^tools\/[^/]*test\.mjs$/,
  /^scripts\/(verify|accept|seed|bench)-.*\.mjs$/,
  /^playwright\.config\.mjs$/,
];

const NOTICE = /\b(copyright|licen[cs]e|licence|SPDX|GPL|third[- ]party|vendor|notice|trademark)\b/i;

// (a) Technical identifiers we own and must rename. Ordered: first match wins.
const IDENTIFIERS = [
  ['env variable', /\bYOUST_[A-Z0-9_]+\b/],
  ['workspace path', /\bpackages\/youst-[a-z-]+/],
  ['package directory', /\byoust-(core|store|auth|adapters|cli|editor|github|installer|integrations|next|plugin-sdk)\//],
  ['npm scope', /@youst\//],
  ['npm package name', /\byoust-(seo-for-html|core|store|auth|adapters|cli|editor|github|installer|integrations|next|plugin-sdk)\b/],
  ['CLI binary', /\byoust(-install|-next)?\b(?=[\s`"'.]|$)/],
  ['store file name', /\byoust-(seo\.json|seo\.db|identity\.json|github\.json|report\.json|plugin\.json|schema|sbom)\b/],
  ['data directory', /\byoust-data\b/],
  ['install directory', /(^|[^A-Za-z0-9_-])\.youst(-tmp)?\b/],
  ['session cookie', /\byse_sid\b/],
  ['http header', /\bx-youst-(token|secret)\b/],
  ['http route', /\/__youst\b/],
  ['wasm artifact', /\byoust_keyphrase_distribution\b/],
  ['wasm export symbol', /\byoust_(alloc|free|assess)\b/],
  ['rust crate', /\byoust-keyphrase-distribution\b/],
  ['sql identifier', /\byoust_(runtime|pages|revisions|meta|sites|identity|github_installations|github_deliveries|alloc|audit_head|schema_versions|migrator|probe|assess|export|lock|ci_store)\b/],
  ['db name', /\byoust_(ci_test|seo_test)\b/],
  ['browser global', /\b(?:window\.)?(Youst|YoustBundle|YoustEngine|withYoust|youstMetadata|youstProps|__youst[A-Za-z]+)\b/],
  ['html data attribute', /\bdata-youst-(editing|author)\b/],
  ['meta name', /\byoust:(schema-page-type|schema-article-type|breadcrumb-title)\b/],
  ['http path segment', /\/assets\/youst\/|plugin\/youst\b|app\/youst-seo\.html/],
  ['generated map file', /\byoust\.map\.json\b/],
  ['bundle artifact', /\byoust-engine\.js\b/],
  ['tarball', /\byoust-[a-z-]+-\d+\.\d+\.\d+\.tgz\b|\byoust-\*\.tgz\b/],
  ['service / container name', /\b(youst-pg|youst_ci_store|systemctl \w+ youst|--name youst)\b/],
  ['dev path literal', /_youst_(site_out|plugin_site)\b/],
  ['template placeholder', /__YOUST_[A-Z_]+__/],
  ['git branch prefix', /\byoust\/seo-/],
  ['log prefix', /\[youst\]/],
  ['http user-agent', /\bYoustSEO\/[\d.]+/],
  ['python snippet', /\byoust_overrides\b/],
  ['query flag', /\?noyoust\b/],
  ['object key', /\byoust: (null|\{|\[)/],
  ['demo/site literal', /\b(youst-demo|youst\.test|youst-site)\b/],
];

// Anything else that still has a legacy name welded to identifier characters is an
// identifier too; only a bare `Youst` / `YOUST` / `youst` standing alone is prose.
const TOKEN = /[A-Za-z0-9_@/.:$-]*[Yy][Oo][Uu][Ss][Tt][A-Za-z0-9_@/.:$-]*/g;
const BARE = new Set(['Youst', 'YOUST', 'youst']);

const PROSE = /\b(Youst|YOUST|youst)\b/;

const CATS = {
  a: 'Technical identifier we own — renamed',
  b: 'Historical / notice / frozen artifact — preserved',
  c: 'Fixture or compatibility alias — kept on purpose',
  d: 'Product-name prose — renamed in copy',
  x: 'Dashboard — out of scope this pass (UI-F1/F2/F3)',
};

function classify(file, line) {
  if (file.startsWith('dashboard/')) return { cat: 'x', why: 'dashboard owned by UI-F1/F2/F3' };
  if (NOTICE.test(line)) return { cat: 'b', why: 'notice / licence text' };
  if (HISTORICAL.some((re) => re.test(file))) return { cat: 'b', why: 'history or frozen artifact' };
  if (FIXTURE.some((re) => re.test(file))) return { cat: 'c', why: 'fixture or compatibility harness' };
  for (const [kind, re] of IDENTIFIERS) if (re.test(line)) return { cat: 'a', why: kind };
  if ((line.match(TOKEN) || []).some((t) => !BARE.has(t))) return { cat: 'a', why: 'other token (path, flag, symbol, literal)' };
  if (PROSE.test(line)) return { cat: 'd', why: 'product name in prose' };
  return { cat: 'd', why: 'product name in prose' };
}

/* ------------------------------------------------------------------ gather */

function git(args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (e) {
    // git grep exits 1 when nothing matches — that is an empty result, not a failure.
    if (e.status === 1) return '';
    throw e;
  }
}

const commands = [];
const rawCounts = [];
for (const p of PATTERNS) {
  const occN = git(['grep', '-o', '-I', '-F', p, '--', '.']).split('\n').filter(Boolean).length;
  const filesN = git(['grep', '-l', '-I', '-F', p, '--', '.']).split('\n').filter(Boolean).length;
  rawCounts.push({ p, occN, filesN });
  commands.push(`git grep -o -I -F '${p}' -- . | wc -l   # ${occN} occurrences in ${filesN} files`);
}

const out = git(['grep', '-n', '-I', '-E', PATTERNS.join('|'), '--', '.']);
const occ = [];
for (const row of out.split(/\r?\n/)) {
  if (!row) continue;
  // `[\s\S]` — a CRLF checkout puts `\r` in the line body and `.` will not match it.
  const m = row.match(/^(.+?):(\d+):([\s\S]*)$/);
  if (!m) continue;
  const file = m[1];
  const line = Number(m[2]);
  const body = m[3];
  const { cat, why } = classify(file, body);
  occ.push({ file, line, body, cat, why });
}

/* ----------------------------------------------------------------- report */

const byCat = new Map(Object.keys(CATS).map((k) => [k, []]));
for (const o of occ) byCat.get(o.cat).push(o);
const fileCount = (list) => new Set(list.map((o) => o.file)).size;
const within = (prefix) => occ.filter((o) => o.file.startsWith(prefix));

const scopeRows = [
  ['`packages/**`', within('packages/')],
  ['`server/**`', within('server/')],
  ['`cli/**`', within('cli/')],
  ['`tests/**`', within('tests/')],
  ['`docs/**`', within('docs/')],
  ['`.github/**`', within('.github/')],
  ['`scripts/**`', within('scripts/')],
  ['`tools/**`', within('tools/')],
  ['`rust/**`', within('rust/')],
  ['`release/**` (frozen)', within('release/')],
  ['`sbom/**`', within('sbom/')],
  ['`dashboard/**` (excluded)', within('dashboard/')],
  ['root files', occ.filter((o) => !o.file.includes('/'))],
];

const tokRe = /[A-Za-z0-9_@/.:$-]*[Yy][Oo][Uu][Ss][Tt][A-Za-z0-9_@/.:$-]*/g;
const distinct = new Map();
for (const o of occ) for (const t of o.body.match(tokRe) || []) distinct.set(t, (distinct.get(t) || 0) + 1);
const distinctSorted = [...distinct.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

let md = '';
const w = (s = '') => { md += s + '\n'; };

w('# RankMadar rebrand — naming inventory');
w();
w('Generated by `node scripts/rebrand-inventory.mjs` from the tracked tree of the commit that');
w('introduces it. Every number below comes from the `git grep` commands printed here — nothing is');
w('estimated. Regenerate with the same command after any edit.');
w();
w('## 1. Commands and raw counts');
w();
w('```bash');
commands.forEach((c) => w(c));
w('# the rows the classification runs over:');
w(`git grep -n -I -E '${PATTERNS.join('|')}' -- .   # ${occ.length} lines, ${fileCount(occ)} files`);
w('```');
w();
w('The patterns overlap on purpose (`youst` also matches `@youst/` and `youst-seo`), so these raw');
w('counts are not additive. §3 is the exclusive classification.');
w();
w('| pattern | occurrences | files |');
w('| --- | ---: | ---: |');
for (const r of rawCounts) w(`| \`${r.p}\` | ${r.occN} | ${r.filesN} |`);
w();
w('## 2. Classification rules');
w();
w('Each matching *line* gets exactly one category; first rule wins:');
w();
w('1. `dashboard/**` → **x** (excluded — three sibling sessions own that tree).');
w('2. Licence/notice/vendor wording on the line → **b** (preserve).');
w('3. File is history or a frozen artifact (`CHANGELOG.md`, `LICENSE`, `release/**`, `proof/**`,');
w('   `docs/plans/**`, `docs/evidence/**`, `docs/ui-evidence/**`, `docs/M*-*`, `.hermes/**`,');
w('   `.parked-*/**`) → **b** (preserve).');
w('4. File is a test, fixture, or a verify/accept/seed harness → **c** (keep on purpose).');
w('5. The line carries one of the identifier shapes in §4 → **a** (rename).');
w('6. Otherwise it is the product name in prose → **d** (rename in copy).');
w();
w('## 3. Totals per category');
w();
w('| # | category | lines | files |');
w('| --- | --- | ---: | ---: |');
for (const k of ['a', 'b', 'c', 'd', 'x']) {
  const list = byCat.get(k);
  w(`| ${k} | ${CATS[k]} | ${list.length} | ${fileCount(list)} |`);
}
w(`| — | **in scope** (a+b+c+d) | **${occ.filter((o) => o.cat !== 'x').length}** | ${fileCount(occ.filter((o) => o.cat !== 'x'))} |`);
w();
w('## 4. Identifier shapes found (category a)');
w();
const kinds = new Map();
for (const o of byCat.get('a')) kinds.set(o.why, (kinds.get(o.why) || 0) + 1);
w('| shape | lines |');
w('| --- | ---: |');
[...kinds.entries()].sort((a, b) => b[1] - a[1]).forEach(([k, n]) => w(`| ${k} | ${n} |`));
w();
w('## 5. Files per category');
w();
for (const k of ['a', 'b', 'c', 'd', 'x']) {
  const list = byCat.get(k);
  const per = new Map();
  for (const o of list) per.set(o.file, (per.get(o.file) || 0) + 1);
  w(`### ${k} — ${CATS[k]} (${list.length} lines in ${per.size} files)`);
  w();
  w('| file | lines |');
  w('| --- | ---: |');
  [...per.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).forEach(([f, n]) => w(`| ${'`'}${f}${'`'} | ${n} |`));
  w();
}
w('## 6. Occurrences per top-level area');
w();
w('| area | lines | a | b | c | d | x |');
w('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const [label, list] of scopeRows) {
  const c = (k) => list.filter((o) => o.cat === k).length;
  w(`| ${label} | ${list.length} | ${c('a')} | ${c('b')} | ${c('c')} | ${c('d')} | ${c('x')} |`);
}
w();
w('## 7. Distinct tokens seen');
w();
w('Every distinct token the grep matched, most frequent first — the raw material of the rename');
w('table in `docs/REBRAND-MIGRATION.md`.');
w();
w('| token | lines |');
w('| --- | ---: |');
distinctSorted.forEach(([t, n]) => w(`| ${'`'}${t}${'`'} | ${n} |`));
w();

if (process.argv.includes('--stdout')) {
  process.stdout.write(md);
} else {
  fs.writeFileSync('docs/REBRAND-INVENTORY.md', md);
  console.log(`docs/REBRAND-INVENTORY.md written — ${occ.length} lines classified`);
  for (const k of ['a', 'b', 'c', 'd', 'x']) console.log(`  ${k}: ${byCat.get(k).length} lines / ${fileCount(byCat.get(k))} files`);
}
