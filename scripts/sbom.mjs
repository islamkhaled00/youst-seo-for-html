#!/usr/bin/env node
/**
 * CycloneDX 1.5 SBOM from `package-lock.json` — never from the installed tree.
 *
 * Why the installed tree is the WRONG source (this was a defect, not a preference): `node_modules`
 * only holds the packages that resolved for *this* platform and CPU. npm records every
 * platform-optional package in the lockfile (`@esbuild/linux-x64`, `@img/sharp-darwin-arm64`,
 * `@next/swc-win32-x64-msvc`, …) but installs only the matching ones, so a licence read from
 * `node_modules/<pkg>/package.json` exists on one platform and is absent on the next. A generator
 * that reads the installed tree can only be "current" on the machine that produced it: `--check`
 * passed on win32 and failed on every Linux runner, which is what turned CI red. The lockfile is
 * the platform-independent truth — name, version, integrity and licence for every resolved package,
 * installed here or not — so this script reads it and nothing else outside the repository.
 *
 * Why not `npx @cyclonedx/cyclonedx-npm`: that tool has to be downloaded from the registry, so the
 * SBOM step would need network access and its output changes shape between tool versions. This
 * script needs nothing but Node's standard library.
 *
 * Field sources:
 *   name, version   lockfile `packages` entries
 *   integrity       lockfile `integrity` (sha512 → hex); omitted only when the lockfile has none
 *   licence         lockfile `license`; for a first-party workspace, its in-repository
 *                   `package.json` — a tracked file, byte-identical on every platform
 *
 * Byte-stable by construction: same lockfile → same bytes, on win32, darwin and linux alike.
 * Deliberate omission: `metadata.timestamp`. A build time would make the committed example churn on
 * every run and turn a real diff into noise. `serialNumber` is derived from a hash of the component
 * list instead, so it changes *only* when the dependency set changes.
 *
 * Usage
 *   node scripts/sbom.mjs                        # writes sbom/rankmadar-sbom.cdx.json
 *   node scripts/sbom.mjs --out <path>           # write somewhere else
 *   node scripts/sbom.mjs --stdout               # print, write nothing
 *   node scripts/sbom.mjs --check                # exit 1 if the committed file is stale
 *   node scripts/sbom.mjs --omit-dev             # runtime components only
 *
 * Regenerate the committed example with:  node scripts/sbom.mjs
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const DEFAULT_OUT = path.join(root, 'sbom', 'rankmadar-sbom.cdx.json');

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const opt = (name, fallback = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};

const outPath = path.resolve(opt('--out', DEFAULT_OUT));
const toStdout = flag('--stdout');
const checkMode = flag('--check');
const omitDev = flag('--omit-dev');

/* ------------------------------------------------------------------ lockfile ---- */

const lockPath = path.join(root, 'package-lock.json');
if (!fs.existsSync(lockPath)) {
  console.error('sbom: no package-lock.json — it is the only dependency source this generator reads');
  process.exit(2);
}
const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
if (!lock.packages) {
  console.error('sbom: package-lock.json has no "packages" map (lockfileVersion 2+ is required)');
  process.exit(2);
}

const rootPkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const SPDX_LIKE = /^[A-Za-z0-9.+-]+$/;

const licenseEntry = (value) => {
  if (!value) return null;
  // `license` may be a string, an object with `type`, or the legacy `licenses` array.
  const text = typeof value === 'string' ? value : value.type || value.name || null;
  if (!text) return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  // A single SPDX id, no operators inside.
  if (SPDX_LIKE.test(trimmed) && !trimmed.includes(' ')) return { license: { id: trimmed } };
  return { license: { name: trimmed } };
};

const purlName = (name) => (name.startsWith('@') ? '%40' + name.slice(1).replace('/', '%2F') : name);
const purl = (name, version) => `pkg:npm/${purlName(name)}${version ? '@' + version : ''}`;

const hashFromIntegrity = (integrity) => {
  if (typeof integrity !== 'string') return null;
  for (const token of integrity.split(/\s+/)) {
    const m = token.match(/^(sha512|sha384|sha256|sha1)-([A-Za-z0-9+/=]+)$/);
    if (!m) continue;
    const hex = Buffer.from(m[2], 'base64').toString('hex');
    const alg = m[1].toUpperCase().replace('SHA', 'SHA-');
    return { alg, content: hex };
  }
  return null;
};

/**
 * name@version → merged record. Nested duplicates and npm-dedupe copies collapse to one component.
 * `link` entries (`node_modules/@rankmadar/core` → `packages/rankmadar-core`) are not components of their
 * own; the workspace loop below emits each first-party package once, from its manifest.
 */
const merged = new Map();

for (const [key, entry] of Object.entries(lock.packages)) {
  if (!key || !key.includes('node_modules/')) continue;
  if (entry.link) continue;
  const name = entry.name || key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
  const version = entry.version || null;
  if (entry.dev && omitDev) continue;
  const id = `${name}@${version || 'workspace'}`;
  const existing = merged.get(id);
  const hash = hashFromIntegrity(entry.integrity);
  if (existing) {
    existing.paths.add(key);
    if (!existing.hashes.length && hash) existing.hashes.push(hash);
    continue;
  }
  merged.set(id, {
    name,
    version,
    dir: key,
    dev: entry.dev === true,
    optional: entry.optional === true,
    hashes: hash ? [hash] : [],
    paths: new Set([key]),
    // From the lockfile entry, which exists for every resolved package on every platform. Never
    // from node_modules: see the header comment.
    license: entry.license || null,
    licenseSource: entry.license ? 'package-lock.json' : null,
  });
}

/* ---------------------------------------------------------------- workspaces ---- */
// First-party packages are part of the shipped build, so they belong in the SBOM even though they
// are not fetched from a registry (no integrity hash exists for them — that is recorded, not faked).

for (const ws of rootPkg.workspaces || []) {
  const base = ws.replace(/\/\*$/, '');
  const dir = path.join(root, base);
  if (!fs.existsSync(dir)) continue;
  for (const name of fs.readdirSync(dir)) {
    const pkgPath = path.join(dir, name, 'package.json');
    if (!fs.existsSync(pkgPath)) continue;
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    merged.set(`${pkg.name}@${pkg.version}`, {
      name: pkg.name,
      version: pkg.version,
      dir: path.join(base, name).replace(/\\/g, '/'),
      dev: false,
      optional: false,
      hashes: [],
      paths: new Set([path.join(base, name).replace(/\\/g, '/')]),
      license: pkg.license || null,
      licenseSource: pkg.license ? 'workspace-package.json' : null,
      workspace: true,
    });
  }
}

/* ---------------------------------------------------------------- components ---- */

const components = [...merged.values()]
  .sort((a, b) => (a.name === b.name ? String(a.version).localeCompare(String(b.version)) : a.name.localeCompare(b.name)))
  .map((c) => {
    const license = licenseEntry(c.license);
    const component = {
      type: 'library',
      'bom-ref': purl(c.name, c.version),
      name: c.name,
      version: c.version || '0.0.0',
      purl: purl(c.name, c.version),
      scope: c.dev ? 'optional' : 'required',
    };
    if (license) component.licenses = [license];
    if (c.hashes.length) component.hashes = c.hashes.map((h) => ({ alg: h.alg, content: h.content }));
    const properties = [];
    if (c.workspace) properties.push({ name: 'rankmadar:workspace', value: 'true' });
    if (c.dev) properties.push({ name: 'rankmadar:dependency', value: 'dev' });
    if (c.optional) properties.push({ name: 'rankmadar:dependency', value: 'optional' });
    if (!c.hashes.length && !c.workspace) properties.push({ name: 'rankmadar:integrity', value: 'recorded-in-lock-but-unparsed' });
    if (c.workspace) properties.push({ name: 'rankmadar:integrity', value: 'local-workspace-no-registry-hash' });
    properties.push({ name: 'rankmadar:license-source', value: c.licenseSource || 'not-recorded-in-lockfile' });
    properties.push({ name: 'rankmadar:paths', value: [...c.paths].sort().join(',') });
    component.properties = properties;
    return component;
  });

/* ------------------------------------------------------------------ envelope ---- */

const serialSeed = crypto
  .createHash('sha256')
  .update(components.map((c) => `${c['bom-ref']}|${c.hashes?.[0]?.content || 'nohash'}`).join('\n'))
  .digest('hex');
// Deterministic UUID-shaped serial (version 5 nibble, RFC 4122 variant) — changes with the tree only.
const serialNumber = `urn:uuid:${serialSeed.slice(0, 8)}-${serialSeed.slice(8, 12)}-5${serialSeed.slice(13, 16)}-a${serialSeed.slice(17, 20)}-${serialSeed.slice(20, 32)}`;

const bom = {
  bomFormat: 'CycloneDX',
  specVersion: '1.5',
  serialNumber,
  version: 1,
  metadata: {
    tools: {
      components: [
        {
          type: 'application',
          name: 'rankmadar-sbom',
          version: '1.1.0',
          description: 'First-party CycloneDX generator (scripts/sbom.mjs) — reads package-lock.json, never node_modules',
        },
      ],
    },
    component: {
      type: 'application',
      'bom-ref': purl(rootPkg.name, rootPkg.version),
      name: rootPkg.name,
      version: rootPkg.version,
      description: rootPkg.description,
      licenses: licenseEntry(rootPkg.license) ? [licenseEntry(rootPkg.license)] : undefined,
      purl: purl(rootPkg.name, rootPkg.version),
    },
    properties: [
      { name: 'rankmadar:generated-by', value: 'node scripts/sbom.mjs' },
      { name: 'rankmadar:source', value: 'package-lock.json (first-party licences from their tracked package.json)' },
      { name: 'rankmadar:installed-tree-read', value: 'false — platform-optional packages differ per OS, so node_modules is not a source' },
      { name: 'rankmadar:timestamp-omitted', value: 'true (deterministic output; the file changes only when the tree changes)' },
      { name: 'rankmadar:include-dev', value: omitDev ? 'false' : 'true' },
    ],
  },
  components,
};

const text = JSON.stringify(bom, null, 2) + '\n';
const summary = {
  specVersion: bom.specVersion,
  components: components.length,
  dev: components.filter((c) => c.properties.some((p) => p.value === 'dev')).length,
  workspaces: components.filter((c) => c.properties.some((p) => p.name === 'rankmadar:workspace')).length,
  optional: components.filter((c) => c.properties.some((p) => p.value === 'optional')).length,
  withHashes: components.filter((c) => c.hashes).length,
  withoutLicense: components.filter((c) => !c.licenses).length,
  source: 'package-lock.json',
  serialNumber,
};

if (checkMode) {
  if (!fs.existsSync(outPath)) {
    console.error(`sbom: ${path.relative(root, outPath)} does not exist — run: node scripts/sbom.mjs`);
    process.exit(1);
  }
  const current = fs.readFileSync(outPath, 'utf8');
  if (current !== text) {
    console.error(`sbom: ${path.relative(root, outPath)} is stale — run: node scripts/sbom.mjs`);
    process.exit(1);
  }
  console.log('sbom consistent:', JSON.stringify(summary));
  process.exit(0);
}

if (toStdout) {
  process.stdout.write(text);
} else {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, text);
  console.log(`sbom written: ${path.relative(root, outPath)}`);
}
console.log('sbom summary:', JSON.stringify(summary));
