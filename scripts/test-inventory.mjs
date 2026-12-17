/**
 * Machine-verified test inventory.
 *
 * `npm run test:all` is only one chain. Several suites (installer E2E, Express, Pages Router, the
 * packaging/lifecycle matrix, the Postgres and browser runs) lived outside it, and two of them were
 * silently red through a whole rebrand because nothing mapped them to a gate. This script reads the
 * repository and prints that map: every test file, every npm script, every CI command, and for each
 * one whether it is inside test:all, its own gate, or an environment-specific gate.
 *
 * Usage: node scripts/test-inventory.mjs [--json] [--check]
 *   --check exits 1 when a test file is referenced by no script and no workflow (an orphan).
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : '.');
const wantJson = process.argv.includes('--json');
const check = process.argv.includes('--check');

const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const pkg = JSON.parse(read('package.json'));
const scripts = pkg.scripts || {};

const testFiles = [];
for (const dir of ['tests', 'tests/browser', 'packages']) {
  const base = path.join(ROOT, dir);
  if (!fs.existsSync(base)) continue;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) { walk(full); continue; }
      if (/\.(test|spec)\.(mjs|cjs|js|ts)$/.test(e.name)) testFiles.push(path.relative(ROOT, full).split(path.sep).join('/'));
    }
  };
  walk(base);
}

const chain = String(scripts['test:all'] || '');
const inChain = (scriptName) => chain.includes('npm run ' + scriptName);

const scriptMap = Object.entries(scripts)
  .filter(([name, cmd]) => /^test[:$]|^accept[:$]|^verify[:$]/.test(name) || /node .*\.test\.|node .*accept/.test(cmd))
  .map(([name, cmd]) => {
    const files = [...cmd.matchAll(/(?:node|--test)\s+([\w./-]+\.(?:test|spec)\.(?:mjs|cjs|js|ts))/g)].map((m) => m[1]);
    return { script: name, command: cmd, files, inTestAll: name === 'test:all' || inChain(name) };
  });

const workflows = [];
const wfDir = path.join(ROOT, '.github/workflows');
if (fs.existsSync(wfDir)) {
  for (const f of fs.readdirSync(wfDir).filter((n) => n.endsWith('.yml') || n.endsWith('.yaml'))) {
    const body = read(path.join('.github/workflows', f));
    const runs = [...body.matchAll(/run:\s*([^\n]+)/g)].map((m) => m[1].trim());
    workflows.push({ file: f, commands: [...new Set(runs)], body });
  }
}

// A script may name a file, a glob (`tests/m2-*.test.mjs`) or a runner that discovers them
// (playwright test). Resolve globs against the filesystem so a suite is never "unmapped" merely
// because it is collected by pattern.
const referenced = new Set();
const has = (glob) => {
  const re = new RegExp('^' + glob.replace(/[.]/g, '\\.').replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*') + '$');
  for (const f of testFiles) if (re.test(f)) referenced.add(f);
  if (glob && testFiles.includes(glob)) referenced.add(glob);
};
const resolveRefs = (text) => {
  for (const m of text.matchAll(/tests\/[\w./*-]+\.(?:test|spec)?\.?(?:mjs|cjs|js|ts)?/g)) if (m[0].includes('*')) has(m[0]);
  for (const m of text.matchAll(/tests\/[\w./-]+\.(?:test|spec)\.(?:mjs|cjs|js|ts)/g)) has(m[0]);
  if (/playwright\s+test/.test(text)) for (const f of testFiles) if (f.includes('/browser/')) referenced.add(f);
};
for (const s of scriptMap) { for (const f of s.files) referenced.add(f); resolveRefs(s.command); }
for (const w of workflows) { for (const c of w.commands) resolveRefs(c); resolveRefs(w.body || ''); }
// playwright.config.ts decides which spec files run under the browser gate
if (fs.existsSync(path.join(ROOT, 'playwright.config.ts'))) {
  for (const f of testFiles) if (f.includes('/browser/')) referenced.add(f);
}

const orphan = testFiles.filter((f) => !referenced.has(f));
const rows = testFiles.map((f) => ({
  file: f,
  gate: referenced.has(f) ? 'script-or-workflow' : 'unmapped',
  inTestAll: chain.includes(path.basename(f)) || scriptMap.some((s) => s.inTestAll && s.files.includes(f)),
}));

const report = {
  generatedFor: pkg.name + '@' + pkg.version,
  testFiles: testFiles.length,
  scripts: scriptMap,
  workflows,
  rows,
  orphan,
  environmentGates: {
    postgres: 'needs RANKMADAR_TEST_PG_URL + RANKMADAR_RUNTIME_PASSWORD (real server, restricted role)',
    browser: 'needs a running server + Playwright Chromium',
    rust: 'needs cargo/rustc; verified in CI where the toolchain exists',
  },
};

if (wantJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log('test files: ' + report.testFiles + ' · npm scripts mapped: ' + scriptMap.length + ' · workflows: ' + workflows.length);
  console.log('inside test:all: ' + rows.filter((r) => r.inTestAll).length + ' · mapped elsewhere: ' + rows.filter((r) => r.gate === 'script-or-workflow' && !r.inTestAll).length);
  if (orphan.length) { console.log('UNMAPPED:'); for (const o of orphan) console.log('  - ' + o); }
  else console.log('unmapped test files: 0');
}
if (check && orphan.length) process.exit(1);
