#!/usr/bin/env node
/**
 * CycloneDX 1.5 SBOM from the *installed* dependency tree.
 *
 * Why not `npx @cyclonedx/cyclonedx-npm` (what CI does today): that tool has to be downloaded from
 * the registry, so the SBOM step needs network access and its output changes shape between tool
 * versions. This script reads `package-lock.json` (which `npm ci` materialises exactly into
 * `node_modules/`) plus each installed package's own `package.json` for the license, and needs
 * nothing but Node's standard library. It is byte-stable: identical tree → identical file.
 *
 * Deliberate omission: `metadata.timestamp`. A build time would make the committed example churn on
 * every run and turn a real diff into noise. `serialNumber` is derived from a hash of the component
 * list instead, so it changes *only* when the dependency set changes.
 *
 * Usage
 *   node scripts/sbom.mjs                        # writes sbom/youst-sbom.cdx.json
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
const DEFAULT_OUT = path.join(root, 'sbom', 'youst-sbom.cdx.json');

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
  console.error('sbom: no package-lock.json — run `npm ci` first');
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

const readInstalledPkg = (relPath) => {
  const p = path.join(root, relPath, 'package.json');
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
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

/** name@version → merged record. Nested duplicates and npm-dedupe copies collapse to one component. */
const merged = new Map();
let installedFiles = 0;

for (const [key, entry] of Object.entries(lock.packages)) {
  if (!key || !key.includes('node_modules/')) continue;
  const name = entry.name || key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
  const version = entry.version || null;
  if (entry.dev && omitDev) continue;
  const installed = readInstalledPkg(key);
  if (installed) installedFiles++;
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
    installed: installed || null,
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
      installed: pkg,
      workspace: true,
    });
  }
}

/* ---------------------------------------------------------------- components ---- */

const components = [...merged.values()]
  .sort((a, b) => (a.name === b.name ? String(a.version).localeCompare(String(b.version)) : a.name.localeCompare(b.name)))
  .map((c) => {
    const license = licenseEntry(c.installed?.license || c.installed?.licenses);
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
    if (c.workspace) properties.push({ name: 'youst:workspace', value: 'true' });
    if (c.dev) properties.push({ name: 'youst:dependency', value: 'dev' });
    if (c.optional) properties.push({ name: 'youst:dependency', value: 'optional' });
    if (!c.hashes.length && !c.workspace) properties.push({ name: 'youst:integrity', value: 'recorded-in-lock-but-unparsed' });
    if (c.workspace) properties.push({ name: 'youst:integrity', value: 'local-workspace-no-registry-hash' });
    properties.push({ name: 'youst:paths', value: [...c.paths].sort().join(',') });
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
          name: 'youst-sbom',
          version: '1.0.0',
          description: 'First-party CycloneDX generator (scripts/sbom.mjs), stdlib only',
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
      { name: 'youst:generated-by', value: 'node scripts/sbom.mjs' },
      { name: 'youst:source', value: 'package-lock.json + installed package.json files' },
      { name: 'youst:timestamp-omitted', value: 'true (deterministic output; the file changes only when the tree changes)' },
      { name: 'youst:include-dev', value: omitDev ? 'false' : 'true' },
    ],
  },
  components,
};

const text = JSON.stringify(bom, null, 2) + '\n';
const summary = {
  specVersion: bom.specVersion,
  components: components.length,
  dev: components.filter((c) => c.properties.some((p) => p.value === 'dev')).length,
  workspaces: components.filter((c) => c.properties.some((p) => p.name === 'youst:workspace')).length,
  withHashes: components.filter((c) => c.hashes).length,
  installedPackageJsonFilesRead: installedFiles,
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
