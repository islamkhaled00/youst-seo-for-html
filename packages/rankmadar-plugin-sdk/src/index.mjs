/**
 * RankMadar Plugin SDK — a small, strict contract.
 *
 * A plugin is data plus handlers: a manifest (`rankmadar-plugin.json`) and a module
 * that exports handlers for a fixed set of hooks. The host never trusts either:
 * manifests are validated field by field, permissions must be a subset of what
 * the host allows, handlers run isolated (a throwing or hanging plugin cannot
 * take the host down) and every call gets a frozen copy of the payload.
 */

const HOOKS = Object.freeze([
  'install:afterPlan',
  'page:beforeRender',
  'page:afterRender',
  'metadata:validate',
  'analysis:afterRun',
  'audit:append',
]);

const PLUGIN_PERMISSIONS = Object.freeze([
  'org.read', 'website.read', 'metadata.read', 'metadata.edit', 'metadata.publish',
  'analysis.run', 'apply.run', 'revision.read', 'schema.read', 'schema.manage',
  'sitemap.read', 'report.read', 'audit.read', 'export.run', 'import.run',
]);

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

const fail = (errors) => ({ ok: false, errors });
const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** Validate a manifest; returns {ok, errors} and never throws for bad input. */
export function validateManifest(manifest) {
  const errors = [];
  if (!isPlainObject(manifest)) return fail(['manifest: expected an object']);
  if (!SLUG.test(String(manifest.name || ''))) errors.push('name: 3-40 chars, lowercase letters, digits and dashes');
  if (!SEMVER.test(String(manifest.version || ''))) errors.push('version: expected semver (1.2.3)');
  if (typeof manifest.main !== 'string' || !manifest.main.trim()) errors.push('main: expected a module path');
  else if (manifest.main.startsWith('/') || manifest.main.includes('..')) errors.push('main: must be a relative path inside the plugin directory');
  if (!Array.isArray(manifest.hooks) || manifest.hooks.length === 0) errors.push('hooks: expected a non-empty array');
  else {
    for (const h of manifest.hooks) if (!HOOKS.includes(h)) errors.push('hooks: unknown hook "' + h + '"');
    if (new Set(manifest.hooks).size !== manifest.hooks.length) errors.push('hooks: duplicated entries');
  }
  if (manifest.permissions !== undefined) {
    if (!Array.isArray(manifest.permissions)) errors.push('permissions: expected an array');
    else for (const p of manifest.permissions) if (!PLUGIN_PERMISSIONS.includes(p)) errors.push('permissions: unknown permission "' + p + '"');
  }
  if (manifest.order !== undefined && (!Number.isInteger(manifest.order) || Math.abs(manifest.order) > 1000)) errors.push('order: expected an integer between -1000 and 1000');
  return errors.length ? fail(errors) : { ok: true, errors: [] };
}

/**
 * Normalise a plugin definition (manifest + handlers) before registration.
 * Handlers must exist for exactly the hooks the manifest declares.
 */
export function definePlugin(def) {
  if (!isPlainObject(def)) throw Object.assign(new Error('plugin definition must be an object'), { code: 'EPLUGIN' });
  const manifest = { name: def.name, version: def.version, main: def.main || 'index.mjs', hooks: def.hooks, permissions: def.permissions || [], order: def.order ?? 0 };
  const v = validateManifest(manifest);
  if (!v.ok) throw Object.assign(new Error('invalid plugin manifest: ' + v.errors.join('; ')), { code: 'EPLUGIN', errors: v.errors });
  const handlers = def.handlers || {};
  for (const hook of manifest.hooks) {
    if (typeof handlers[hook] !== 'function') throw Object.assign(new Error('missing handler for hook ' + hook), { code: 'EPLUGIN', errors: ['handlers: missing ' + hook] });
  }
  for (const key of Object.keys(handlers)) {
    if (!manifest.hooks.includes(key)) throw Object.assign(new Error('handler for undeclared hook ' + key), { code: 'EPLUGIN', errors: ['handlers: undeclared ' + key] });
  }
  return Object.freeze({ manifest: Object.freeze({ ...manifest }), handlers: Object.freeze({ ...handlers }) });
}

const deepFreeze = (v, seen = new Set()) => {
  if (!v || typeof v !== 'object' || seen.has(v)) return v;
  seen.add(v);
  for (const k of Object.keys(v)) deepFreeze(v[k], seen);
  return Object.freeze(v);
};

const withTimeout = (promise, ms) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Object.assign(new Error('plugin handler timed out after ' + ms + 'ms'), { code: 'EPLUGIN_TIMEOUT' })), ms);
  Promise.resolve(promise).then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
});

/** Registry: deterministic order, isolated execution, no surprise exceptions. */
export function createRegistry({ timeoutMs = 2000, maxPlugins = 50, allowedPermissions = PLUGIN_PERMISSIONS } = {}) {
  const plugins = new Map();

  const register = (plugin) => {
    const p = plugin && plugin.manifest && plugin.handlers ? plugin : definePlugin(plugin);
    const name = p.manifest.name;
    if (plugins.has(name)) throw Object.assign(new Error('plugin already registered: ' + name), { code: 'EPLUGIN_DUPLICATE' });
    if (plugins.size >= maxPlugins) throw Object.assign(new Error('plugin limit reached (' + maxPlugins + ')'), { code: 'EPLUGIN_LIMIT' });
    for (const perm of p.manifest.permissions || []) {
      if (!allowedPermissions.includes(perm)) throw Object.assign(new Error('permission not granted by the host: ' + perm), { code: 'EPLUGIN_PERMISSION' });
    }
    plugins.set(name, p);
    return p.manifest;
  };

  const unregister = (name) => plugins.delete(name);
  const list = () => [...plugins.values()]
    .sort((a, b) => (a.manifest.order - b.manifest.order) || a.manifest.name.localeCompare(b.manifest.name))
    .map((p) => ({ name: p.manifest.name, version: p.manifest.version, hooks: [...p.manifest.hooks], permissions: [...(p.manifest.permissions || [])], order: p.manifest.order }));

  /**
   * Run one hook. Returns a result per plugin; a failure is reported, never thrown,
   * and the host's own work goes on.
   */
  const run = async (hook, payload = {}, opts = {}) => {
    if (!HOOKS.includes(hook)) throw Object.assign(new Error('unknown hook: ' + hook), { code: 'EPLUGIN_HOOK' });
    const frozen = deepFreeze(structuredClone(payload));
    const results = [];
    for (const p of [...plugins.values()].filter((x) => x.manifest.hooks.includes(hook))
      .sort((a, b) => (a.manifest.order - b.manifest.order) || a.manifest.name.localeCompare(b.manifest.name))) {
      const handler = p.handlers[hook];
      const t0 = Date.now();
      try {
        const out = await withTimeout(Promise.resolve().then(() => handler(frozen, { hook, plugin: p.manifest.name })), opts.timeoutMs || timeoutMs);
        results.push({ plugin: p.manifest.name, ok: true, ms: Date.now() - t0, output: out === undefined ? null : out });
      } catch (e) {
        results.push({ plugin: p.manifest.name, ok: false, ms: Date.now() - t0, error: { code: e.code || 'EPLUGIN_ERROR', message: e.message } });
      }
    }
    return results;
  };

  return { register, unregister, list, run, hooks: () => [...HOOKS] };
}

/** Read + validate a plugin directory, then register it. Never executes outside `dir`. */
export async function loadPlugin({ dir, registry, allow = [] }) {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const abs = path.resolve(dir);
  const manifestPath = path.join(abs, 'rankmadar-plugin.json');
  let raw;
  try { raw = JSON.parse(await fs.readFile(manifestPath, 'utf8')); }
  catch (e) { throw Object.assign(new Error('manifest unreadable: ' + e.message), { code: 'EPLUGIN' }); }
  const v = validateManifest(raw);
  if (!v.ok) throw Object.assign(new Error('invalid manifest: ' + v.errors.join('; ')), { code: 'EPLUGIN', errors: v.errors });
  for (const perm of raw.permissions || []) {
    if (!allow.includes(perm)) throw Object.assign(new Error('permission not allowed by the host: ' + perm), { code: 'EPLUGIN_PERMISSION' });
  }
  const mainPath = path.resolve(abs, raw.main);
  if (mainPath !== abs && !mainPath.startsWith(abs + path.sep)) throw Object.assign(new Error('main escapes the plugin directory'), { code: 'EPLUGIN' });
  const mod = await import('file://' + mainPath.replace(/\\/g, '/'));
  const handlers = mod.handlers || mod.default || {};
  return registry.register({ manifest: { ...raw, permissions: raw.permissions || [], order: raw.order ?? 0 }, handlers });
}

export { HOOKS, PLUGIN_PERMISSIONS, SEMVER, SLUG };
