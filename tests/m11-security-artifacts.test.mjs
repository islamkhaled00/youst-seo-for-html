#!/usr/bin/env node
/**
 * M11 security artifacts — the gate that makes the security claims falsifiable.
 *
 * Five things are asserted, and each one is exercised rather than described:
 *
 *  1. dependency audit — `npm audit --omit=dev --json` is run for real. No critical advisory is ever
 *     acceptable; a high advisory is acceptable only if this file's ACCEPTED_ADVISORIES table names
 *     it with a reason *and* `docs/M11-ACCEPTANCE.md` documents it. A fixed advisory that stays in
 *     the table fails the suite, so the table cannot rot into a blanket suppression.
 *  2. secret scan — the tracked tree is scanned; zero findings. The scanner is then run against a
 *     directory with a planted private key and a planted token and must find them, so "clean" can
 *     never mean "the rules never fire".
 *  3. SBOM — the committed CycloneDX 1.5 file is byte-identical to a fresh generation from
 *     `package-lock.json` (`--check`), is structurally valid, has unique bom-refs, carries the same
 *     versions the installed packages report, and regenerates identically in a directory that has
 *     no `node_modules` at all — the platform-independence that made the old generator red on Linux.
 *  4. checksums — `scripts/checksums.mjs` is run over a temporary directory: the manifest format is
 *     the `sha256sum` one, every digest matches an independently computed SHA-256, and a tampered
 *     file, a deleted file and an added file are each detected with their own verdict.
 *  5. no fabricated signature — the repository contains no signature/checksum file that pretends to
 *     be a release signature, and M11-ACCEPTANCE says "PENDING" in the release-signing row.
 *
 * Nothing here needs the network except `npm audit` (which reads the advisories endpoint).
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const node = process.execPath;

let n = 0;
const ok = (name, fn) => {
  fn();
  n++;
  console.log('\u2713', name);
};
const run = (args, opts = {}) =>
  spawnSync(node, args, { cwd: root, encoding: 'utf8', ...opts });

/**
 * Accepted production advisories. Key = `<package>@<vulnerable range as npm reports it>`, which means
 * an upgrade that changes the range invalidates the entry and forces a re-review.
 *
 * `ghsa` ids must also appear in docs/M11-ACCEPTANCE.md — that link is what keeps "accepted with a
 * reason" from turning into "ignored".
 */
const ACCEPTED_ADVISORIES = [
  {
    key: 'postcss@<=8.5.22',
    severity: 'high',
    reason:
      'Transitive dependency of next@15 (build-time CSS tooling). The runtime this product ships is the ' +
      'engine + adapters + server, none of which import postcss; the advisories require an ' +
      'attacker-controlled CSS string or sourceMappingURL to be processed by the build, which our ' +
      'pipeline never does (esbuild bundles JS; Next only builds the framework test fixture). ' +
      'The only fix npm offers is next@16.5.1, a semver-major jump that would break the M6 Next ' +
      'adapter contract that is already verified. Revisit before any release that lets end users ' +
      'submit CSS through this product. Owner: release manager. Review date recorded in M11.',
    ghsa: ['GHSA-qx2v-qp2m-jg93', 'GHSA-6g55-p6wh-862q', 'GHSA-fxqj-rqcc-2cmp', 'GHSA-r28c-9q8g-f849'],
  },
];

/* =============================================================== 1. npm audit ==== */

const audit = (() => {
  // npm is a .cmd on Windows and Node refuses to spawn one without a shell.
  const res = spawnSync('npm audit --omit=dev --json', {
    cwd: root,
    encoding: 'utf8',
    shell: true,
    maxBuffer: 32 * 1024 * 1024,
  });
  assert.ok(res.stdout, `npm audit produced no JSON (exit ${res.status}): ${res.stderr}`);
  try {
    return JSON.parse(res.stdout);
  } catch (e) {
    throw new Error(`npm audit --omit=dev --json is not JSON: ${e.message}\n${res.stdout.slice(0, 400)}`);
  }
})();

const counts = audit.metadata.vulnerabilities;
const prodDeps = audit.metadata.dependencies;

console.log(
  `  npm audit --omit=dev → prod ${prodDeps.prod} · dev ${prodDeps.dev} · total ${prodDeps.total} | ` +
    `critical ${counts.critical} · high ${counts.high} · moderate ${counts.moderate} · low ${counts.low} · total ${counts.total}`,
);

ok('npm audit --omit=dev was actually executed and reports zero critical production advisories', () => {
  assert.equal(typeof counts.critical, 'number', 'audit metadata has no vulnerability counts');
  assert.equal(counts.critical, 0, `${counts.critical} critical advisory(ies) in the production tree`);
});

ok('every high/critical production advisory is documented as accepted, with a reason', () => {
  const doc = fs.readFileSync(path.join(root, 'docs/M11-ACCEPTANCE.md'), 'utf8');
  const offending = Object.entries(audit.vulnerabilities || {}).filter(
    ([, v]) => v.severity === 'critical' || v.severity === 'high',
  );
  for (const [name, v] of offending) {
    const key = `${name}@${v.range}`;
    const accepted = ACCEPTED_ADVISORIES.find((a) => a.key === key);
    assert.ok(accepted, `undocumented ${v.severity} advisory: ${key} — document it or fix it`);
    assert.ok(accepted.reason.length > 40, `accepted advisory ${key} has no real reason`);
    for (const id of accepted.ghsa) {
      assert.ok(doc.includes(id), `${id} (${key}) is not documented in docs/M11-ACCEPTANCE.md`);
    }
    assert.ok(doc.includes(key.split('@')[0]), `docs/M11-ACCEPTANCE.md never names ${name}`);
  }
});

ok('the accepted-advisory table is not stale (a fixed advisory must be removed from it)', () => {
  const live = new Set(
    Object.entries(audit.vulnerabilities || {})
      .filter(([, v]) => v.severity === 'critical' || v.severity === 'high')
      .map(([name, v]) => `${name}@${v.range}`),
  );
  for (const a of ACCEPTED_ADVISORIES) {
    assert.ok(live.has(a.key), `${a.key} is in the accepted table but no longer vulnerable — drop the entry`);
  }
});

ok('the SBOM covers every registry package the lockfile installs, with no stubs', () => {
  const bom = JSON.parse(fs.readFileSync(path.join(root, 'sbom/rankmadar-sbom.cdx.json'), 'utf8'));
  // The workspace marker was renamed with the product; match the suffix so a rebrand cannot silently
  // turn the twelve internal packages into 'registry' components and break the counts.
  const registry = bom.components.filter((c) => !(c.properties || []).some((p) => /:workspace$/.test(p.name)));
  // The SBOM is generated FROM package-lock.json, so the expectation must come from the same file:
  // npm's own counts differ between npm 10 and npm 11 (it resolves a different dev tree), and a
  // threshold built out of those numbers made this gate fail on Node 22 only. Compare against the
  // lockfile's unique name@version registry entries — deterministic on every npm version.
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  const expected = new Set();
  for (const [key, meta] of Object.entries(lock.packages || {})) {
    if (!key || meta.link || !key.startsWith('node_modules/')) continue;
    if (!meta.version) continue;
    const name = meta.name || key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
    expected.add(`${name}@${meta.version}`);
  }
  assert.ok(expected.size > 0, 'package-lock.json yielded no registry packages');
  assert.equal(
    registry.length,
    expected.size,
    `SBOM has ${registry.length} registry components, the lockfile installs ${expected.size} unique name@version packages`,
  );
  const missing = [...expected].filter((id) => !registry.some((c) => `${c.name}@${c.version}` === id));
  assert.deepEqual(missing.slice(0, 5), [], `SBOM is missing lockfile packages: ${missing.slice(0, 5).join(', ')}`);
});

/* ============================================================ 2. secret scan ==== */

const scan = (() => {
  const res = run(['scripts/secret-scan.mjs', '--json']);
  assert.ok(res.stdout, `secret-scan produced no output (exit ${res.status}): ${res.stderr}`);
  return JSON.parse(res.stdout);
})();

ok('the tracked tree contains no private key, provider token or .env file', () => {
  assert.equal(scan.findings.length, 0, `findings: ${JSON.stringify(scan.findings, null, 2)}`);
  assert.equal(scan.summary.findings, 0);
  assert.ok(scan.summary.filesScanned > 250, `only ${scan.summary.filesScanned} files scanned — the walk is broken`);
});

ok('the secret scanner actually detects a planted private key and a planted token (not a vacuous pass)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-secrets-'));
  try {
    // Assembled from parts on purpose: a literal PEM header committed in this file would (correctly)
    // be a finding in its own right when the scanner runs over the tracked tree.
    const pem = '-----BEGIN' + ' RSA PRIVATE KEY' + '-----' + '\nMIIEogIBAAKCAQEA0bc9\n';
    fs.writeFileSync(path.join(dir, 'leaked.pem'), pem);
    fs.writeFileSync(path.join(dir, 'config.mjs'), `export const token = "ghp_${'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'.slice(0, 36)}";\n`);
    fs.writeFileSync(path.join(dir, '.env'), 'STRIPE=sk_live_' + 'x'.repeat(24) + '\n');
    const res = run(['scripts/secret-scan.mjs', '--root', dir, '--json']);
    const parsed = JSON.parse(res.stdout);
    const rules = new Set(parsed.findings.map((f) => f.rule));
    assert.equal(res.status, 1, 'the scanner exited 0 on a directory full of secrets');
    assert.ok(rules.has('private-key-block'), 'private key not detected');
    assert.ok(rules.has('github-token'), 'ghp_ token not detected');
    assert.ok(rules.has('env-or-key-file'), '.env file not detected');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

ok('a documentation mention of a pattern prefix is not a finding (no noise on this repo)', () => {
  // docs/EXTERNAL-CREDENTIALS.md quotes `ghp_` and the private-key header as *forbidden shapes*;
  // the rules require credential-length payloads and the full PEM header, so it stays clean.
  const doc = fs.readFileSync(path.join(root, 'docs/EXTERNAL-CREDENTIALS.md'), 'utf8');
  assert.match(doc, /ghp_/);
  assert.ok(!scan.findings.some((f) => f.path === 'docs/EXTERNAL-CREDENTIALS.md'));
});

/* ==================================================================== 3. SBOM ==== */

ok('the committed SBOM is byte-identical to a fresh generation from package-lock.json', () => {
  const res = run(['scripts/sbom.mjs', '--check']);
  assert.equal(res.status, 0, res.stderr || res.stdout);
  assert.match(res.stdout, /sbom consistent/);
});

const bom = JSON.parse(fs.readFileSync(path.join(root, 'sbom/rankmadar-sbom.cdx.json'), 'utf8'));

ok('the SBOM generator reads no node_modules: it regenerates identically in a tree without one', () => {
  // Platform-optional packages exist in node_modules on exactly one OS, so a generator that peeked
  // there produced a file that was only valid on the machine that made it. This copies only the
  // inputs the generator is allowed to read — lockfile, root manifest, first-party manifests — and
  // demands the same bytes.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-sbom-portable-'));
  try {
    fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
    for (const f of ['scripts/sbom.mjs', 'package.json', 'package-lock.json']) {
      fs.cpSync(path.join(root, f), path.join(dir, f));
    }
    for (const p of fs.readdirSync(path.join(root, 'packages'))) {
      const manifest = path.join(root, 'packages', p, 'package.json');
      if (!fs.existsSync(manifest)) continue;
      fs.mkdirSync(path.join(dir, 'packages', p), { recursive: true });
      fs.cpSync(manifest, path.join(dir, 'packages', p, 'package.json'));
    }
    assert.ok(!fs.existsSync(path.join(dir, 'node_modules')), 'the fixture must have no node_modules');
    const out = path.join(dir, 'out', 'sbom.json');
    const res = spawnSync(node, [path.join(dir, 'scripts', 'sbom.mjs'), '--out', out], { cwd: dir, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr || res.stdout);
    const committed = fs.readFileSync(path.join(root, 'sbom/rankmadar-sbom.cdx.json'), 'utf8');
    assert.equal(fs.readFileSync(out, 'utf8'), committed, 'the SBOM bytes depend on the installed tree — they must not');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

ok('platform-optional components carry their licence from the lockfile (the defect that reddened CI)', () => {
  // Each of these is installed on one platform only; the committed SBOM must describe them either
  // way, with the same licence, or the file cannot be current on two operating systems at once.
  for (const name of ['@esbuild/linux-x64', '@esbuild/win32-x64', '@img/sharp-libvips-linux-x64', '@next/swc-win32-x64-msvc']) {
    const component = bom.components.find((c) => c.name === name);
    assert.ok(component, name + ' is missing from the SBOM (the lockfile resolved it, so it belongs there)');
    assert.ok(component.licenses && component.licenses.length, name + ' has no licence — the generator is reading node_modules again');
    assert.ok(
      component.properties.some((p) => /:license-source$/.test(p.name) && p.value === 'package-lock.json'),
      name + ' does not record the lockfile as its licence source',
    );
  }
});

ok('the SBOM is a valid CycloneDX 1.5 document with a deterministic serial', () => {
  assert.equal(bom.bomFormat, 'CycloneDX');
  assert.equal(bom.specVersion, '1.5');
  assert.match(bom.serialNumber, /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(bom.metadata.component.name, 'rankmadar');
  assert.ok(!JSON.stringify(bom).includes('"timestamp"'), 'a timestamp would make the file churn every run');
  assert.ok(bom.components.length > 100, `only ${bom.components.length} components`);
});

ok('every SBOM component has type, name, version, unique bom-ref and a purl', () => {
  const refs = new Set();
  for (const c of bom.components) {
    assert.equal(c.type, 'library');
    assert.ok(c.name && c.version, `component without name/version: ${JSON.stringify(c)}`);
    assert.match(c['bom-ref'], /^pkg:npm\//);
    assert.equal(c['bom-ref'], c.purl);
    assert.ok(!refs.has(c['bom-ref']), `duplicate bom-ref ${c['bom-ref']}`);
    refs.add(c['bom-ref']);
  }
});

ok('SBOM versions are the installed ones, not placeholders', () => {
  const read = (name) => JSON.parse(fs.readFileSync(path.join(root, 'node_modules', name, 'package.json'), 'utf8'));
  for (const name of ['pg', 'nodemailer', 'next', 'postcss']) {
    const installed = read(name);
    const component = bom.components.find((c) => c.name === name);
    assert.ok(component, `${name} missing from the SBOM`);
    assert.equal(component.version, installed.version, `${name}: SBOM ${component.version} ≠ installed ${installed.version}`);
    assert.ok(component.hashes?.[0]?.content?.length === 128, `${name} has no SHA-512 hash from the lockfile`);
  }
  assert.ok(bom.components.some((c) => c.name === '@rankmadar/core' && c.properties.some((p) => /:workspace$/.test(p.name))));
});

/* =============================================================== 4. checksums ==== */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-checksums-'));
try {
  const art = path.join(tmp, 'artifacts');
  fs.mkdirSync(path.join(art, 'nested'), { recursive: true });
  fs.writeFileSync(path.join(art, 'rankmadar.zip'), crypto.randomBytes(2048));
  fs.writeFileSync(path.join(art, 'nested', 'readme.txt'), 'release note\n');
  fs.writeFileSync(path.join(art, 'empty.txt'), '');
  const manifest = path.join(tmp, 'SHA256SUMS');

  const emit = run(['scripts/checksums.mjs', art, '--out', manifest]);
  ok('scripts/checksums.mjs writes a sha256sum-format manifest over a supplied directory', () => {
    assert.equal(emit.status, 0, emit.stderr || emit.stdout);
    assert.match(emit.stdout, /3 entries/);
    const lines = fs.readFileSync(manifest, 'utf8').trimEnd().split('\n');
    assert.equal(lines.length, 3);
    for (const line of lines) assert.match(line, /^[0-9a-f]{64} {2}\S/, `bad manifest line: ${line}`);
    assert.deepEqual(
      lines.map((l) => l.slice(66)),
      ['empty.txt', 'nested/readme.txt', 'rankmadar.zip'],
      'manifest is not sorted by path or uses backslashes',
    );
  });

  ok('every manifest digest equals an independently computed SHA-256 of the file', () => {
    for (const line of fs.readFileSync(manifest, 'utf8').trimEnd().split('\n')) {
      const [digest, rel] = [line.slice(0, 64), line.slice(66)];
      const expected = crypto.createHash('sha256').update(fs.readFileSync(path.join(art, rel))).digest('hex');
      assert.equal(digest, expected, `digest mismatch for ${rel}`);
    }
  });

  ok('an untouched directory verifies clean', () => {
    const res = run(['scripts/checksums.mjs', art, '--verify', manifest]);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /OK — 3 files/);
  });

  ok('a tampered artifact is detected and the run fails', () => {
    const target = path.join(art, 'rankmadar.zip');
    const original = fs.readFileSync(target);
    fs.appendFileSync(target, Buffer.from([0x00]));
    try {
      const res = run(['scripts/checksums.mjs', art, '--verify', manifest]);
      assert.equal(res.status, 1, 'tampering was not detected');
      assert.match(res.stderr, /MISMATCH {2}rankmadar\.zip/);
    } finally {
      fs.writeFileSync(target, original);
    }
  });

  ok('a deleted artifact is MISSING and an added file is EXTRA', () => {
    const target = path.join(art, 'empty.txt');
    const original = fs.readFileSync(target);
    fs.rmSync(target);
    try {
      const res = run(['scripts/checksums.mjs', art, '--verify', manifest]);
      assert.equal(res.status, 1);
      assert.match(res.stderr, /MISSING {2}empty\.txt/);
    } finally {
      fs.writeFileSync(target, original);
    }
    fs.writeFileSync(path.join(art, 'smuggled.dll'), 'x');
    try {
      const res = run(['scripts/checksums.mjs', art, '--verify', manifest]);
      assert.equal(res.status, 1);
      assert.match(res.stderr, /EXTRA {2}smuggled\.dll/);
    } finally {
      fs.rmSync(path.join(art, 'smuggled.dll'));
    }
  });

  ok('the manifest is usable by coreutils sha256sum (format is not ours alone)', () => {
    // The two-space separator and LF line ending are what `sha256sum -c` parses; assert the literal.
    const text = fs.readFileSync(manifest, 'utf8');
    assert.ok(text.endsWith('\n'), 'manifest must end with a newline');
    assert.ok(!text.includes('\r'), 'manifest must be LF-only');
    assert.ok(!text.includes(' *'), 'manifest must not use binary-mode markers');
  });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

/* ==================================================== 5. signing is not faked ==== */

const tracked = execFileSync('git', ['-C', root, 'ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean);

ok('no file in the tree pretends to be a release signature or a signed checksum', () => {
  const suspicious = tracked.filter((f) => /\.(sig|asc|p7s|gpg)$/i.test(f) || /SHA256SUMS\.(sig|asc)$/i.test(f));
  assert.deepEqual(suspicious, [], `signature-shaped files without a signing step: ${suspicious.join(', ')}`);
});

ok('release signing is declared PENDING in docs/M11-ACCEPTANCE.md (not claimed as done)', () => {
  const doc = fs.readFileSync(path.join(root, 'docs/M11-ACCEPTANCE.md'), 'utf8');
  assert.match(doc, /signing/i);
  assert.match(doc, /PENDING/);
  // And it must not claim a verified signature anywhere.
  assert.ok(!/signature verified/i.test(doc), 'document claims a verified signature');
});

console.log(`\nALL ${n} M11 SECURITY ARTIFACT CHECKS PASSED`);
