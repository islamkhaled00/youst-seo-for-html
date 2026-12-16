#!/usr/bin/env node
/**
 * M3: Plugin SDK — manifest validation, deterministic hooks, isolation, permissions.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { definePlugin, createRegistry, validateManifest, loadPlugin, HOOKS } from '../packages/rankmadar-plugin-sdk/src/index.mjs';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const code = (fn) => { try { fn(); return null; } catch (e) { return e.code || e.message; } };
const plugin = (name, order, hooks = ['page:beforeRender'], extra = {}) => ({
  name, version: '1.0.0', hooks, order,
  handlers: Object.fromEntries(hooks.map((h) => [h, async () => h + ':' + name])),
  ...extra,
});

await ok('manifest validation names every broken field', async () => {
  const v = validateManifest({ name: 'A B', version: '1', main: '../x.mjs', hooks: ['page:beforeRender', 'nope'], permissions: ['root.everything'] });
  assert.equal(v.ok, false);
  const joined = v.errors.join(' | ');
  assert.match(joined, /name:/);
  assert.match(joined, /version:/);
  assert.match(joined, /main:/);
  assert.match(joined, /unknown hook "nope"/);
  assert.match(joined, /unknown permission "root\.everything"/);
});

await ok('a valid manifest passes and the hook catalogue is frozen', async () => {
  assert.equal(validateManifest({ name: 'my-plugin', version: '1.2.3', main: 'index.mjs', hooks: ['page:beforeRender'] }).ok, true);
  assert.equal(Object.isFrozen(HOOKS), true);
  assert.ok(HOOKS.includes('install:afterPlan'));
});

await ok('definePlugin refuses a handler for an undeclared hook and a missing handler', async () => {
  assert.equal(code(() => definePlugin({ name: 'x-plugin', version: '1.0.0', hooks: ['page:beforeRender'], handlers: { 'page:afterRender': () => 1 } })), 'EPLUGIN');
  assert.equal(code(() => definePlugin({ name: 'x-plugin', version: '1.0.0', hooks: ['page:beforeRender'], handlers: {} })), 'EPLUGIN');
});

await ok('hooks run in a deterministic order (order, then name)', async () => {
  const reg = createRegistry();
  reg.register(plugin('b-plugin', 5));
  reg.register(plugin('a-plugin', 5));
  reg.register(plugin('z-plugin', 1));
  const res = await reg.run('page:beforeRender', { page: { id: 'p1' } });
  assert.deepEqual(res.map((r) => r.plugin), ['z-plugin', 'a-plugin', 'b-plugin']);
  assert.ok(res.every((r) => r.ok));
  assert.deepEqual(reg.list().map((p) => p.name), ['z-plugin', 'a-plugin', 'b-plugin']);
});

await ok('the payload a plugin receives is frozen, so it cannot mutate the host state', async () => {
  const reg = createRegistry();
  let frozen = null;
  reg.register({ name: 'probe-plugin', version: '1.0.0', hooks: ['page:beforeRender'], handlers: { 'page:beforeRender': (payload) => { frozen = Object.isFrozen(payload); return 1; } } });
  const payload = { page: { id: 'p1', title: 't' } };
  await reg.run('page:beforeRender', payload);
  assert.equal(frozen, true);
  assert.equal(Object.isFrozen(payload), false, 'the caller keeps its own object');
});

await ok('a throwing plugin is reported and the host keeps running', async () => {
  const reg = createRegistry();
  reg.register(plugin('boom-plugin', 1));
  reg.register({ name: 'bad-plugin', version: '1.0.0', hooks: ['page:beforeRender'], order: 2, handlers: { 'page:beforeRender': () => { throw Object.assign(new Error('kaboom'), { code: 'EBOOM' }); } } });
  reg.register(plugin('late-plugin', 3));
  const res = await reg.run('page:beforeRender');
  assert.deepEqual(res.map((r) => r.plugin), ['boom-plugin', 'bad-plugin', 'late-plugin']);
  assert.deepEqual(res.map((r) => r.ok), [true, false, true]);
  assert.equal(res[1].error.code, 'EBOOM');
});

await ok('a hanging plugin is cut off by the timeout without blocking the rest', async () => {
  const reg = createRegistry({ timeoutMs: 25 });
  reg.register({ name: 'slow-plugin', version: '1.0.0', order: 1, hooks: ['analysis:afterRun'], handlers: { 'analysis:afterRun': () => new Promise((r) => setTimeout(r, 5000)) } });
  reg.register({ name: 'fast-plugin', version: '1.0.0', order: 2, hooks: ['analysis:afterRun'], handlers: { 'analysis:afterRun': async () => 'done' } });
  const t0 = Date.now();
  const res = await reg.run('analysis:afterRun');
  assert.ok(Date.now() - t0 < 1000, 'the timeout must actually cut the wait');
  assert.equal(res[0].ok, false);
  assert.equal(res[0].error.code, 'EPLUGIN_TIMEOUT');
  assert.equal(res[1].ok, true);
});

await ok('unknown hooks, duplicate names and the plugin limit are refused', async () => {
  const reg = createRegistry({ maxPlugins: 2 });
  assert.equal(code(() => reg.register(plugin('one-plugin', 1))), null);
  assert.equal(code(() => reg.register(plugin('one-plugin', 1))), 'EPLUGIN_DUPLICATE');
  assert.equal(code(() => reg.register(plugin('two-plugin', 1))), null);
  assert.equal(code(() => reg.register(plugin('three-plugin', 1))), 'EPLUGIN_LIMIT');
  await assert.rejects(() => reg.run('does:notExist'), (e) => e.code === 'EPLUGIN_HOOK');
});

await ok('a plugin cannot take a permission the host did not grant', async () => {
  const reg = createRegistry({ allowedPermissions: ['org.read'] });
  assert.equal(code(() => reg.register(plugin('perm-plugin', 1, ['page:beforeRender'], { permissions: ['audit.read'] }))), 'EPLUGIN_PERMISSION');
  assert.equal(code(() => reg.register(plugin('perm-plugin', 1, ['page:beforeRender'], { permissions: ['org.read'] }))), null);
});

await ok('loadPlugin validates the directory, refuses escapes and honours the allow-list', async () => {
  const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-plugin-'));
  const dir = path.join(W, 'ok-plugin');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'rankmadar-plugin.json'), JSON.stringify({ name: 'ok-plugin', version: '1.0.0', main: 'index.mjs', hooks: ['page:afterRender'], permissions: ['org.read'] }));
  fs.writeFileSync(path.join(dir, 'index.mjs'), "export const handlers = { 'page:afterRender': async () => 'ok' };\n");
  const reg = createRegistry({ allowedPermissions: ['org.read'] });
  const manifest = await loadPlugin({ dir, registry: reg, allow: ['org.read'] });
  assert.equal(manifest.name, 'ok-plugin');
  const res = await reg.run('page:afterRender');
  assert.deepEqual(res.map((r) => r.output), ['ok']);

  const reg2 = createRegistry({ allowedPermissions: ['org.read'] });
  await assert.rejects(() => loadPlugin({ dir, registry: reg2, allow: [] }), (e) => e.code === 'EPLUGIN_PERMISSION');

  fs.writeFileSync(path.join(dir, 'rankmadar-plugin.json'), JSON.stringify({ name: 'ok-plugin', version: '1.0.0', main: '../escape.mjs', hooks: ['page:afterRender'] }));
  await assert.rejects(() => loadPlugin({ dir, registry: reg2, allow: ['org.read'] }), (e) => e.code === 'EPLUGIN');
  fs.rmSync(W, { recursive: true, force: true });
});

console.log('\nALL ' + n + ' PLUGIN SDK CHECKS PASSED');
