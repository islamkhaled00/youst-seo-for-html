#!/usr/bin/env node
/**
 * M5/CLI: `rankmadar apply` must write what the resolver resolved from the
 * website's own settings — templates, separator, defaults — into real HTML.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main } from '../packages/rankmadar-cli/src/index.mjs';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-m5-apply-'));
const SITE = path.join(W, 'out');
const STORE = path.join(W, 'data');
const page = (h1, p) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"></head><body><h1>${h1}</h1><p>${p}</p></body></html>`;
for (const [url, h1, p] of [['/plain/', 'Plain page', 'A page that never got a title in the editor.'], ['/manual/', 'Manual page', 'Human wrote this one.']]) {
  fs.mkdirSync(path.join(SITE, url), { recursive: true });
  fs.writeFileSync(path.join(SITE, url, 'index.html'), page(h1, p));
}
const dumpPath = STORE + '/rankmadar-seo.json';
const dump = () => JSON.parse(fs.readFileSync(dumpPath, 'utf8'));

try {
  await ok('init: two pages, no overrides', async () => {
    assert.equal(await main(['init', '--site', SITE, '--store', STORE, '--base', 'https://apply.test']), 0);
    assert.equal(Object.keys(dump().pages).length, 2);
  });

  await ok('site settings get a template, a separator and a default description', async () => {
    const d = dump();
    d.site = { name: 'Alfa Plastics', baseUrl: 'https://apply.test', sep: ' | ', templates: { page: { title: '%%title%% %%sep%% %%sitename%%' } }, defaults: { description: 'Default description for this site.' } };
    fs.writeFileSync(dumpPath, JSON.stringify(d, null, 2));
    assert.equal(dump().site.sep, ' | ');
  });

  await ok('apply writes the template-derived title into the HTML', async () => {
    assert.equal(await main(['apply', '--site', SITE, '--store', STORE, '--base', 'https://apply.test']), 0);
    const html = fs.readFileSync(path.join(SITE, 'plain/index.html'), 'utf8');
    assert.match(html, /<title>Plain page \| Alfa Plastics<\/title>/, 'the template must render with the site separator: ' + (html.match(/<title>[^<]*<\/title>/) || [])[0]);
    assert.match(html, /<meta name="description" content="Default description for this site\."/);
    assert.match(html, /<link rel="canonical" href="https:\/\/apply\.test\/plain\/"/);
  });

  await ok('a human override stays authoritative over the template', async () => {
    assert.equal(await main(['set', '--store', STORE, '--page', '/manual/', '--title', 'Hand-written title']), 0);
    assert.equal(await main(['apply', '--site', SITE, '--store', STORE, '--base', 'https://apply.test']), 0);
    const html = fs.readFileSync(path.join(SITE, 'manual/index.html'), 'utf8');
    assert.match(html, /<title>Hand-written title<\/title>/, 'override must win');
    assert.doesNotMatch(html, /Alfa Plastics/, 'no template text on an overridden field');
  });

  await ok('a template that renders empty falls back instead of leaving a dangling separator', async () => {
    // %%keyphrase%% with no keyphrase renders to nothing → the default title must win,
    // and the empty template must not leave a dangling separator before the default.
    const d = dump();
    d.site.defaults.title = 'Site default title';
    d.site.templates.page = { title: '%%keyphrase%% %%sep%%' };
    fs.writeFileSync(dumpPath, JSON.stringify(d, null, 2));
    assert.equal(await main(['apply', '--site', SITE, '--store', STORE, '--base', 'https://apply.test']), 0);
    const html = fs.readFileSync(path.join(SITE, 'plain/index.html'), 'utf8');
    assert.match(html, /<title>Site default title<\/title>/, 'an empty template falls back to the default: ' + (html.match(/<title>[^<]*<\/title>/) || [])[0]);
  });

  await ok('apply is idempotent: a second run changes nothing', async () => {
    const before = fs.readFileSync(path.join(SITE, 'plain/index.html'), 'utf8');
    assert.equal(await main(['apply', '--site', SITE, '--store', STORE, '--base', 'https://apply.test']), 0);
    assert.equal(fs.readFileSync(path.join(SITE, 'plain/index.html'), 'utf8'), before);
  });
} finally {
  fs.rmSync(W, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' CLI APPLY CHECKS PASSED');
