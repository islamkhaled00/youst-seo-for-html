#!/usr/bin/env node
/**
 * M5/PG: two websites, two different settings sets, one PostgreSQL store.
 * Proves that `rankmadar apply` resolves per website and that settings never leak.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openStore, resolveMetadata } from '../packages/rankmadar-store/src/index.mjs';
import { main } from '../packages/rankmadar-cli/src/index.mjs';

const URL_ = process.env.DATABASE_URL;
if (!URL_) { console.error('SKIPPED — no DATABASE_URL'); process.exit(3); }

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-m5-pg-'));
const A = path.join(W, 'a'), B = path.join(W, 'b');
const page = (h1, p) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"></head><body><h1>${h1}</h1><p>${p}</p></body></html>`;
for (const [dir, url, h1, p] of [[A, '/a/', 'Alpha page', 'Alpha body copy that is long enough to be a description.'], [B, '/b/', 'Beta page', 'Beta body copy that is long enough to be a description.']]) {
  fs.mkdirSync(path.join(dir, url), { recursive: true });
  fs.writeFileSync(path.join(dir, url, 'index.html'), page(h1, p));
}
const read = (dir, url) => fs.readFileSync(path.join(dir, url, 'index.html'), 'utf8');

const store = await openStore(URL_);
try {
  await ok('two websites persist independent settings', async () => {
    await store.putSiteSettings('web_m5_a', { name: 'Alpha Site', baseUrl: 'https://alpha.test', sep: ' | ', templates: { page: { title: '%%title%% %%sep%% %%sitename%%' } }, defaults: { description: 'Alpha default description.' } });
    await store.putSiteSettings('web_m5_b', { name: 'Beta Site', baseUrl: 'https://beta.test', sep: ' :: ', templates: {}, defaults: { description: 'Beta default description.' } });
    const a = await store.settingsFor('web_m5_a');
    const b = await store.settingsFor('web_m5_b');
    assert.equal(a.sep, ' | ');
    assert.equal(b.sep, ' :: ');
    assert.notEqual(a.defaults.description, b.defaults.description);
  });

  await ok('pages belong to their website and resolve with that website only', async () => {
    await store.put({ id: 'm5_pg_a1', websiteId: 'web_m5_a', url: '/a/', contentType: 'page', slug: 'a' }, { actor: 'seed' });
    await store.put({ id: 'm5_pg_b1', websiteId: 'web_m5_b', url: '/b/', contentType: 'page', slug: 'b' }, { actor: 'seed' });
    const ra = await store.get('m5_pg_a1'), rb = await store.get('m5_pg_b1');
    assert.equal(ra.websiteId, 'web_m5_a');
    const sa = await store.settingsFor(ra.websiteId), sb = await store.settingsFor(rb.websiteId);
    const resA = resolveMetadata(ra, Object.assign({}, sa, { name: sa.name }), { title: 'Alpha page', description: '' });
    const resB = resolveMetadata(rb, Object.assign({}, sb, { name: sb.name }), { title: 'Beta page', description: '' });
    assert.match(resA.title.value || '', /Alpha Site/);
    assert.doesNotMatch(resA.title.value || '', /Beta Site/, 'no leakage from the other website');
    assert.equal(resB.title.state, 'generated');
    assert.equal(resB.description.value, 'Beta default description.');
  });

  await ok('rankmadar apply writes per-website HTML from PostgreSQL', async () => {
    assert.equal(await main(['apply', '--site', A, '--store', URL_, '--base', 'https://alpha.test']), 0);
    assert.equal(await main(['apply', '--site', B, '--store', URL_, '--base', 'https://beta.test']), 0);
    const a = read(A, '/a/'), b = read(B, '/b/');
    assert.match(a, /<title>Alpha page \| Alpha Site<\/title>/, (a.match(/<title>[^<]*<\/title>/) || [])[0]);
    assert.match(a, /content="Alpha default description\."/);
    assert.doesNotMatch(a, /Beta Site/, 'website A must not see website B settings');
    assert.match(b, /content="Beta default description\."/);
  });

  await ok('changing website A settings leaves website B output untouched', async () => {
    const beforeB = read(B, '/b/');
    await store.putSiteSettings('web_m5_a', { name: 'Alpha Renamed', baseUrl: 'https://alpha.test', sep: ' | ', templates: { page: { title: '%%sitename%% %%sep%% %%title%%' } }, defaults: { description: 'Alpha default description.' } });
    assert.equal(await main(['apply', '--site', A, '--store', URL_, '--base', 'https://alpha.test']), 0);
    assert.match(read(A, '/a/'), /<title>Alpha Renamed \| Alpha page<\/title>/, 'the new template order must apply');
    assert.equal(read(B, '/b/'), beforeB, 'website B must be byte-identical');
  });

  await ok('a human override stays authoritative after the template changes', async () => {
    await store.put({ id: 'm5_pg_a1', websiteId: 'web_m5_a', url: '/a/', contentType: 'page', slug: 'a', title: 'Editor wrote this', states: { title: 'override' } }, { actor: 'editor' });
    assert.equal(await main(['apply', '--site', A, '--store', URL_, '--base', 'https://alpha.test']), 0);
    assert.match(read(A, '/a/'), /<title>Editor wrote this<\/title>/);
  });
} finally {
  await store.close();
  fs.rmSync(W, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' POSTGRES APPLY CHECKS PASSED');
