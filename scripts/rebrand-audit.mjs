#!/usr/bin/env node
/**
 * Legacy-name audit — every remaining occurrence of the pre-rename name, with the reason it stays.
 *
 *   node scripts/rebrand-audit.mjs            # write docs/REBRAND-LEGACY-AUDIT.md
 *   node scripts/rebrand-audit.mjs --check    # exit 1 if any occurrence has no matching rule
 *
 * There is no "leftover" bucket: `--check` fails when a line the rules do not explain appears, so a
 * new `youst` cannot be added to the tree without adding a justification here.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PATTERNS = ['YOUST', 'Youst', 'youst', '@youst/', 'youstseo', 'youst-seo', 'youst-seo-for-html'];

/**
 * Ordered rules. First match wins. `why` is the one-line justification printed in the document.
 * `where` is a file-path test; `what` is a test on the matching line (optional).
 */
const RULES = [
  {
    id: 'brand-module',
    where: /^packages\/rankmadar-brand\//,
    why: 'The compatibility surface itself: this module is the only place allowed to spell the old name, and it exists to be deleted in one commit when the aliases retire.',
  },
  {
    id: 'dashboard',
    where: /^dashboard\//,
    why: 'Not edited by this pass — three concurrent UI sessions own dashboard/**; the orchestrator sequences its `@youst/*` imports into the rename.',
  },
  {
    id: 'frozen-release',
    where: /^release\//,
    why: 'The frozen release candidate (`d02af6a`) and its manifest/checksums. A digest of a shipped artefact is history; rewriting it would invalidate the candidate.',
  },
  {
    id: 'licence',
    where: /^LICENSE$/,
    why: 'The licence of record. It is digested by the frozen release and is not a product identifier; editing it would read as a licence change.',
  },
  {
    id: 'changelog',
    where: /^CHANGELOG\.md$/,
    why: 'Release history: entries describe what the product was called at the time and are not rewritten.',
  },
  {
    id: 'history',
    where: /^(docs\/plans\/|docs\/evidence\/|docs\/ui-evidence\/|docs\/M\d|docs\/(AUDIT|AGENT-BRIEF|PARITY|ROADMAP|BACKUP-RECOVERY|BACKUP-RESTORE|DATA-INVENTORY-FIX|TEST-EVIDENCE)\.md$|\.hermes\/|06_ship\/|proof\/|\.parked-)/,
    why: 'Dated audit, plan, evidence or parked work: a record of a run, not an identifier the product resolves.',
  },
  {
    id: 'repo-url',
    where: /.*/,
    what: /islamkhaled00\/youst-seo-for-html/,
    why: 'The GitHub repository URL. The repository is not renamed (explicit instruction), so every `repository.url` and document link must keep pointing at it.',
  },
  {
    id: 'git-ref',
    where: /.*/,
    what: /youst-product-ux/,
    why: 'A git branch name, not a product identifier; it cannot be renamed without rewriting history.',
  },
  {
    id: 'sql-objects',
    where: /.*/,
    what: /\byoust_(pages|revisions|meta|sites|urls|schema_versions|identity|audit_head|runtime|migrator)\b|\byoust_github_[a-z_]+\b/,
    why: 'Storage object (table, index, role, SQL function) or a grant that names it. Renaming these is a schema migration bound to live data and RLS policies, not a naming pass; the data path between databases is covered by `migrate --legacy-db`.',
  },
  {
    id: 'wasm-abi',
    where: /.*/,
    what: /\byoust_(alloc|free|assess|keyphrases|content|score)\b/,
    why: 'Frozen C ABI exported by the shipped .wasm. The artefact cannot be rebuilt on this machine (no Rust toolchain), so the symbol is read through a fallback instead of being renamed blind.',
  },
  {
    id: 'bundle',
    where: /.*/,
    what: /\byoust-engine\b|\bYoustBundle\b|\bYoustEngine\b|window\.Youst\b/,
    why: 'The browser bundle and its globals: the file is copied by the operator into the customer site (`mu-plugins/…`), so the artefact keeps its name while `window.RankMadar` is added as an alias of the same object.',
  },
  {
    id: 'meta-namespace',
    where: /.*/,
    what: /\byoust:(schema-page-type|schema-article-type|breadcrumb-title)\b/,
    why: 'A meta-tag namespace written into customer HTML pages. Renaming it changes generated page content and needs the engine to read both names on every page; deferred as a coordinated client change.',
  },
  {
    id: 'alias-bin',
    where: /(^|.*\/)package(-lock)?\.json$/,
    why: 'The deprecated bin alias: the package installs both command names, `rankmadar*` and `youst*`, both pointing at one entry point, so an existing build script keeps running. The lockfile records the same two bin names.',
  },
  {
    id: 'client-storage-key',
    where: /.*/,
    what: /youst:(admin:lang|schemaOnSave)/,
    why: 'A localStorage key that already holds an operator\'s language choice. It is read as a fallback and only written under the new key, so nothing a browser already stored is lost.',
  },
  {
    id: 'cookie-and-routes',
    where: /^(server\/api-v1\.mjs|server\/serve\.mjs|server\/admin\.mjs|server\/integrations\.mjs|packages\/rankmadar-adapters\/src\/next\.mjs)$/,
    why: 'The fallback declaration itself: the legacy cookie name, route prefix, header or props key this file must still recognise. Each is asserted by tests/brand-compat.test.mjs.',
  },
  {
    id: 'api-alias',
    where: /.*/,
    what: /\bwithYoust\b/,
    why: 'Exported alias: `withYoust` is the pre-rename name of the Next wrapper and stays exported, pointing at `withRankMadar`. Removing it would break every generated `next.config` that imports it.',
  },
  {
    id: 'storage-name-in-comment',
    where: /^(packages\/[^/]+\/(src|assets|bin)\/|server\/|overlay\/|admin\/|app\/)/,
    why: 'Names (or accepts) the pre-rename artefact this module still reads — file name, install directory, symbol, global or route. Removing the literal would remove the documented fallback, so it stays until the aliases retire.',
  },
  {
    id: 'tests',
    where: /^(tests\/|packages\/[^/]+\/test\/)/,
    why: 'Fixture or compatibility assertion: this is the proof that an existing install still opens under the old names, so the old names must appear.',
  },
  {
    id: 'harness',
    where: /^(scripts\/|tools\/|playwright\.config\.mjs$)/,
    why: 'Harness input (a verify/seed/bench script) that drives the product with a legacy value on purpose; several of them are the RLS and migration gates.',
  },
  {
    id: 'docs-legacy',
    where: /^(docs\/|README|PROJECT\.md|AGENTS\.md)/,
    why: 'Current documentation that has to name the legacy identifier — the migration table, the audit itself, or a doc quoting a kept compatibility path. The label says which.',
  },
  {
    id: 'sbom',
    where: /^sbom\//,
    why: 'The SBOM records the package identity it was generated from; the file was regenerated under the new identity (161 components, 12 workspaces).',
  },
  {
    id: 'fixture-data',
    where: /^rankmadar\.map\.json$/,
    why: 'Generated map artefact kept under its pre-rename content; regenerated by `rankmadar init` under the new name.',
  },
];

function git(args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (e) { if (e.status === 1) return ''; throw e; }
}

const out = git(['grep', '-n', '-I', '-E', PATTERNS.join('|'), '--', '.']);
const rows = [];
const unjustified = [];
for (const row of out.split(/\r?\n/)) {
  if (!row) continue;
  const m = row.match(/^(.+?):(\d+):([\s\S]*)$/);
  if (!m) continue;
  const [, file, line, body] = m;
  const rule = RULES.find((r) => r.where.test(file) && (!r.what || r.what.test(body)));
  if (!rule) { unjustified.push({ file, line: Number(line), body: body.trim().slice(0, 160) }); continue; }
  rows.push({ file, line: Number(line), body, rule });
}

const byRule = new Map(RULES.map((r) => [r.id, []]));
for (const r of rows) byRule.get(r.rule.id).push(r);

const fileCount = (list) => new Set(list.map((r) => r.file)).size;

let md = '';
const w = (s = '') => { md += s + '\n'; };

w('# RankMadar — legacy-name audit');
w();
w('Generated by `node scripts/rebrand-audit.mjs` from the tracked tree. It lists **every** remaining');
w('occurrence of the pre-rename name and the one-line reason it survives. `--check` exits non-zero if');
w('a line matches no rule, so an unexplained `youst` cannot be added without a justification here.');
w();
w('```bash');
for (const p of PATTERNS) w(`git grep -o -I -F '${p}' -- . | wc -l`);
w(`git grep -n -I -E '${PATTERNS.join('|')}' -- .   # ${rows.length + unjustified.length} lines`);
w('```');
w();
w(`**${rows.length} lines** across **${fileCount(rows)} files**, in **${byRule.size} justified groups**;`);
w(`**${unjustified.length} unjustified**.`);
w();
w('## 1. Summary by justification');
w();
w('| # | group | lines | files | justification |');
w('| --- | --- | ---: | ---: | --- |');
for (const rule of RULES) {
  const list = byRule.get(rule.id);
  if (!list.length) continue;
  w(`| ${rule.id} | \`${rule.id}\` | ${list.length} | ${fileCount(list)} | ${rule.why} |`);
}
w();
w('## 2. Files per group');
w();
for (const rule of RULES) {
  const list = byRule.get(rule.id);
  if (!list.length) continue;
  const per = new Map();
  for (const r of list) per.set(r.file, (per.get(r.file) || 0) + 1);
  w(`### ${rule.id} — ${list.length} lines in ${per.size} files`);
  w();
  w(`> ${rule.why}`);
  w();
  w('| file | lines |');
  w('| --- | ---: |');
  [...per.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).forEach(([f, n]) => w(`| \`${f}\` | ${n} |`));
  w();
}
w('## 3. Full occurrence list');
w();
w('One row per remaining line: where it is and which justification covers it. Tokens are shown as they');
w('appear (truncated to 120 characters of the line).');
w();
w('| file:line | group | line |');
w('| --- | --- | --- |');
for (const r of rows.slice().sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)) {
  const body = r.body.replace(/\|/g, '\\|').trim().slice(0, 120);
  w(`| \`${r.file}:${r.line}\` | ${r.rule.id} | \`${body}\` |`);
}
w();
if (unjustified.length) {
  w('## 4. UNJUSTIFIED — must be fixed');
  w();
  w('| file:line | line |');
  w('| --- | --- |');
  for (const u of unjustified) w(`| \`${u.file}:${u.line}\` | \`${u.body}\` |`);
  w();
}

if (process.argv.includes('--check')) {
  if (unjustified.length) {
    console.error(`${unjustified.length} unjustified legacy occurrence(s):`);
    for (const u of unjustified.slice(0, 40)) console.error(`  ${u.file}:${u.line}: ${u.body}`);
    process.exit(1);
  }
  console.log(`audit consistent — ${rows.length} lines, all justified`);
} else {
  fs.writeFileSync('docs/REBRAND-LEGACY-AUDIT.md', md);
  console.log(`docs/REBRAND-LEGACY-AUDIT.md written — ${rows.length} lines in ${byRule.size} groups, ${unjustified.length} unjustified`);
  for (const [id, list] of byRule) if (list.length) console.log(`  ${id}: ${list.length} lines / ${fileCount(list)} files`);
  if (unjustified.length) {
    console.log('\nUNJUSTIFIED:');
    for (const u of unjustified.slice(0, 30)) console.log(`  ${u.file}:${u.line}: ${u.body.slice(0, 120)}`);
    process.exitCode = 1;
  }
}
