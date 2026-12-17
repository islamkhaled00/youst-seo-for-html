/**
 * Resolve the internal dependency closure of a set of workspace packages from their manifests.
 *
 * Every acceptance script used to hardcode `['rankmadar-core', 'rankmadar-store', 'rankmadar-cli']`.
 * When `@rankmadar/brand` was added the list stayed valid-looking, so a clean install asked the
 * registry for an unpublished package and failed with 404 — the list and the tree had drifted apart
 * with nothing to notice. This module is the single place that answers "what must be installed":
 * names come from each `packages/<name>/package.json`, edges come from each package's own dependencies, and the
 * result is ordered so internal packages install before their dependents.
 */
import fs from 'node:fs';
import path from 'node:path';

export function workspaceManifests(packagesDir) {
  const out = new Map();
  for (const entry of fs.readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = path.join(packagesDir, entry.name, 'package.json');
    if (!fs.existsSync(file)) continue;
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    out.set(manifest.name, { dir: path.join(packagesDir, entry.name), manifest });
  }
  return out;
}

/** Recursive closure of `roots` over internal dependencies, dependencies first. */
export function internalClosure({ packagesDir, roots }) {
  const all = workspaceManifests(packagesDir);
  const order = [];
  const state = new Map(); // name -> 'visiting' | 'done'
  const cycles = [];
  const visit = (name, trail) => {
    if (state.get(name) === 'done') return;
    if (state.get(name) === 'visiting') { cycles.push([...trail, name].join(' -> ')); return; }
    const entry = all.get(name);
    if (!entry) return; // external dependency: not ours to pack
    state.set(name, 'visiting');
    const deps = { ...(entry.manifest.dependencies || {}), ...(entry.manifest.peerDependencies || {}) };
    for (const dep of Object.keys(deps)) if (all.has(dep)) visit(dep, [...trail, name]);
    state.set(name, 'done');
    order.push({ name, dir: entry.dir, version: entry.manifest.version });
  };
  for (const rootName of roots) {
    if (!all.has(rootName)) throw new Error('unknown workspace package: ' + rootName);
    visit(rootName, []);
  }
  return { order, cycles, all: [...all.keys()] };
}

/** Convenience: the closure of every workspace package (the safest default for acceptance scripts). */
export function fullClosure(packagesDir) {
  const all = workspaceManifests(packagesDir);
  return internalClosure({ packagesDir, roots: [...all.keys()] });
}

export default { internalClosure, fullClosure, workspaceManifests };
