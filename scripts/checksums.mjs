#!/usr/bin/env node
/**
 * SHA-256 manifest for a directory of release artifacts, and a verifier that actually notices a
 * changed file.
 *
 * Format is the `sha256sum` one (`<64 hex>  <relative path>`, two spaces, LF, sorted by path), so
 * `sha256sum -c SHA256SUMS` works on Linux and macOS without this script, and the manifest itself is
 * reviewable in a diff. Paths use forward slashes on every platform.
 *
 * Usage
 *   node scripts/checksums.mjs <dir>                      # print the manifest
 *   node scripts/checksums.mjs <dir> --out SHA256SUMS     # write it
 *   node scripts/checksums.mjs <dir> --verify SHA256SUMS  # exit 1 on any mismatch/missing file
 *   node scripts/checksums.mjs <dir> --json               # machine-readable manifest
 *
 * The verifier compares the directory against the manifest itself; it never trusts the digest stored
 * next to the file. A tampered artifact, a missing artifact and a file that appeared after signing
 * are three distinct failures (`MISMATCH`, `MISSING`, `EXTRA`).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const VALUE_FLAGS = new Set(['--out', '--verify', '--dir']);
const options = {};
const positionals = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (VALUE_FLAGS.has(a)) { options[a] = argv[++i]; continue; }
  if (a.startsWith('--')) { options[a] = true; continue; }
  positionals.push(a);
}
const opt = (name) => (typeof options[name] === 'string' ? options[name] : null);
const flag = (name) => options[name] === true;

const target = positionals[0] || opt('--dir');
if (!target) {
  console.error('usage: node scripts/checksums.mjs <dir> [--out FILE | --verify FILE | --json]');
  process.exit(2);
}
const baseDir = path.resolve(target);
if (!fs.existsSync(baseDir) || !fs.statSync(baseDir).isDirectory()) {
  console.error(`checksums: not a directory: ${baseDir}`);
  process.exit(2);
}

const sha256 = (file) =>
  crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** Deterministic walk: sorted names, no symlink following, no hidden-directory surprises. */
const walk = (dir, rel = '') => {
  const out = [];
  for (const name of fs.readdirSync(dir).sort()) {
    const abs = path.join(dir, name);
    const relPath = rel ? `${rel}/${name}` : name;
    const st = fs.lstatSync(abs);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) out.push(...walk(abs, relPath));
    else if (st.isFile()) out.push({ relPath, abs, size: st.size });
  }
  return out;
};

const files = walk(baseDir).filter((f) => {
  // A manifest written *into* the directory it describes must not list itself (that would make the
  // second run see a new file and fail as EXTRA).
  const manifestArgs = [opt('--out'), opt('--verify')].filter(Boolean).map((p) => path.resolve(p));
  return !manifestArgs.includes(path.resolve(f.abs));
});
if (!files.length) {
  console.error(`checksums: ${baseDir} contains no files`);
  process.exit(2);
}

const entries = files.map((f) => ({ path: f.relPath, size: f.size, sha256: sha256(f.abs) }));

const manifest = entries.map((e) => `${e.sha256}  ${e.path}`).join('\n') + '\n';

/* ---------------------------------------------------------------- verify mode ---- */

const verifyFile = opt('--verify');
if (verifyFile) {
  const manifestPath = path.resolve(verifyFile);
  if (!fs.existsSync(manifestPath)) {
    console.error(`checksums: manifest not found: ${manifestPath}`);
    process.exit(2);
  }
  const expected = new Map();
  let malformed = 0;
  for (const line of fs.readFileSync(manifestPath, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const m = line.match(/^([0-9a-f]{64}) {2}(.+)$/);
    if (!m) { malformed++; continue; }
    expected.set(m[2], m[1]);
  }
  if (malformed) {
    console.error(`checksums: ${malformed} malformed manifest line(s)`);
    process.exit(2);
  }

  const actual = new Map(entries.map((e) => [e.path, e.sha256]));
  const problems = [];
  for (const [p, digest] of expected) {
    if (!actual.has(p)) problems.push({ kind: 'MISSING', path: p });
    else if (actual.get(p) !== digest) problems.push({ kind: 'MISMATCH', path: p, expected: digest, actual: actual.get(p) });
  }
  for (const p of actual.keys()) if (!expected.has(p)) problems.push({ kind: 'EXTRA', path: p });

  if (problems.length) {
    for (const p of problems) console.error(`${p.kind}  ${p.path}${p.actual ? `  (manifest ${p.expected.slice(0, 12)}…, file ${p.actual.slice(0, 12)}…)` : ''}`);
    console.error(`checksums: ${problems.length} problem(s) in ${expected.size} manifest entries`);
    process.exit(1);
  }
  console.log(`checksums: OK — ${expected.size} files match ${path.basename(manifestPath)}`);
  process.exit(0);
}

/* --------------------------------------------------------------- emit modes ---- */

if (flag('--json')) {
  const doc = { algorithm: 'sha256', dir: path.basename(baseDir), count: entries.length, files: entries };
  const json = JSON.stringify(doc, null, 2) + '\n';
  const out = opt('--out');
  if (out) fs.writeFileSync(path.resolve(out), json);
  else process.stdout.write(json);
  console.log(`checksums: ${entries.length} files (json)`);
  process.exit(0);
}

const out = opt('--out');
if (out) {
  fs.writeFileSync(path.resolve(out), manifest);
  console.log(`checksums: wrote ${entries.length} entries to ${out}`);
} else {
  process.stdout.write(manifest);
}
