#!/usr/bin/env node
/**
 * M6: the adapter contract in practice — one resolver, three delivery shapes,
 * with caching, invalidation and failure safety proven against real HTTP.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { openStore, resolveMetadata } from '@rankmadar/store';
import {
  ADAPTER_NAMES, CONTRACT_VERSION, createMetadataSource, assertAdapter,
  appMetadata, pagesProps, expressMetadata, injectResolved, nextAdapter, expressAdapter,
  serializeJsonLd, jsonLdScript, jsonLdText,
} from '@rankmadar/adapters';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-m6-'));
const store = await openStore(path.join(W, 'data'));

const HTML = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>old</title></head><body><h1>Product</h1><p>Body copy for the product page, long enough to matter.</p></body></html>';

try {
  await ok('setup: one website, settings, two pages (no overrides)', async () => {
    await store.putSiteSettings('web_m6', {
      name: 'Beta Site', baseUrl: 'https://m6.test', sep: ' | ',
      templates: { page: { title: '%%title%% %%sep%% %%sitename%%' } },
      defaults: { description: 'Default description for the M6 site.', robots: 'index,follow' },
    });
    await store.put({ id: 'm6_p1', websiteId: 'web_m6', url: '/product/', contentType: 'page', slug: 'product' }, { actor: 'seed' });
    await store.put({ id: 'm6_p2', websiteId: 'web_m6', url: '/manual/', contentType: 'page', slug: 'manual', title: 'Written by a human', states: { title: 'override' } }, { actor: 'seed' });
  });

  await ok('every adapter speaks contract v1 and a broken one is refused', async () => {
    const source = createMetadataSource({ store, websiteId: 'web_m6', baseUrl: 'https://m6.test' });
    for (const a of [source, nextAdapter({ source }), expressAdapter({ source })]) assertAdapter(a);
    assert.equal(CONTRACT_VERSION, 1);
    assert.deepEqual(ADAPTER_NAMES, ['next-app', 'next-pages', 'express', 'static']);
    assert.throws(() => assertAdapter({ contract: 2, adapter: 'x', resolve() {}, invalidate() {} }), /contract 2/);
    assert.throws(() => assertAdapter({ contract: 1, adapter: 'x' }), /missing resolve/);
  });

  await ok('the adapter returns exactly what the shared resolver returns', async () => {
    const source = createMetadataSource({ store, websiteId: 'web_m6', baseUrl: 'https://m6.test' });
    const viaAdapter = await source.resolve({ url: '/product/', generated: { title: 'Product' } });
    const rec = store.byUrl('/product/');
    const direct = resolveMetadata(rec, await store.settingsFor('web_m6'), {
      title: 'Product', description: '', canonical: 'https://m6.test/product/', absoluteUrl: 'https://m6.test/product/',
    });
    assert.deepEqual(viaAdapter, direct, 'adapters must not diverge from the resolver');
    assert.equal(viaAdapter.title.value, 'Product | Beta Site');
    assert.equal(viaAdapter.description.value, 'Default description for the M6 site.');
  });

  await ok('results are cached per URL and single-flighted under concurrency', async () => {
    let reads = 0;
    const counting = Object.create(store, {});
    counting.byUrl = (u) => { reads++; return store.byUrl(u); };
    counting.settingsFor = (id) => store.settingsFor(id);
    const source = createMetadataSource({ store: counting, websiteId: 'web_m6' });
    const [a, b] = await Promise.all([source.resolve({ url: '/product/' }), source.resolve({ url: '/product/' })]);
    assert.equal(a.title.value, b.title.value);
    assert.equal(reads, 1, 'two concurrent resolutions must hit the store once, got ' + reads);
    await source.resolve({ url: '/product/' });
    assert.equal(reads, 1, 'a cached URL must not be read again');
    await source.resolve({ url: '/manual/' });
    assert.equal(reads, 2, 'a different URL is read once');
    assert.deepEqual([...new Set(source.cachedUrls)].sort(), ['/manual/', '/product/']);
  });

  await ok('invalidate drops one URL, or every URL and the settings', async () => {
    const source = createMetadataSource({ store, websiteId: 'web_m6' });
    await source.resolve({ url: '/product/' });
    await source.resolve({ url: '/manual/' });
    source.invalidate('/product/');
    assert.deepEqual([...new Set(source.cachedUrls)], ['/manual/']);
    source.invalidate();
    assert.deepEqual(source.cachedUrls, []);
    const again = await source.resolve({ url: '/manual/' });
    assert.equal(again.title.value, 'Written by a human', 'a human override survives invalidation');
  });

  await ok('a broken store never breaks the page: stale first, then null', async () => {
    const flaky = Object.create(store, {});
    let fail = false;
    flaky.byUrl = (u) => { if (fail) throw Object.assign(new Error('db down'), { code: 'ECONNREFUSED' }); return store.byUrl(u); };
    flaky.settingsFor = (id) => store.settingsFor(id);
    // ttl 1ms lets the cached copy expire while still being present → stale-on-failure.
    const source = createMetadataSource({ store: flaky, websiteId: 'web_m6', ttlMs: 1, onError: () => {} });
    const warm = await source.resolve({ url: '/product/' });
    assert.ok(warm);
    await new Promise((r) => setTimeout(r, 10));
    fail = true;
    const stale = await source.resolve({ url: '/product/' });
    assert.equal(stale && stale.title.value, 'Beta Site', 'the last good value is served (no page title → template + site name)');
    source.invalidate();
    const nothing = await source.resolve({ url: '/product/' });
    assert.equal(nothing, null, 'with no cache the adapter answers null instead of throwing');
  });

  await ok('App Router: generateMetadata produces the Next Metadata API shape once', async () => {
    const source = createMetadataSource({ store, websiteId: 'web_m6', baseUrl: 'https://m6.test' });
    const generateMetadata = appMetadata({ source });
    // No page title in Next's props → the template still composes the site name.
    const bare = await generateMetadata({ params: { slug: 'product' } });
    assert.equal(bare.title, 'Beta Site');
    const meta = await generateMetadata({ params: { slug: 'product' }, title: 'Product' });
    assert.equal(meta.title, 'Product | Beta Site');
    assert.equal(meta.description, 'Default description for the M6 site.');
    assert.equal(meta.alternates.canonical, 'https://m6.test/product/');
    assert.deepEqual(meta.robots, { index: true, follow: true });
    assert.equal(meta.openGraph.type, 'website');
    assert.equal(meta.twitter.card, 'summary_large_image');
    assert.equal(meta.metadataBase instanceof URL, true);
  });

  await ok('Pages Router: props carry the resolved metadata, ISR carries revalidate', async () => {
    const source = createMetadataSource({ store, websiteId: 'web_m6' });
    const ssr = await pagesProps({ source })({ asPath: '/manual/' });
    assert.equal(ssr.props.rankmadar.title, 'Written by a human');
    assert.equal(ssr.props.rankmadar.provenance.title.state, 'override');
    const isr = await pagesProps({ source, revalidate: 30 })({ asPath: '/manual/' });
    assert.equal(isr.revalidate, 30);
    const missing = await pagesProps({ source })({ asPath: '/nope/' });
    assert.deepEqual(missing, { notFound: true });
  });

  await ok('Express middleware rewrites the HTML actually served, and only HTML', async () => {
    const source = createMetadataSource({ store, websiteId: 'web_m6', baseUrl: 'https://m6.test' });
    const mw = expressMetadata({ source });
    const server = http.createServer((req, res) => {
      const fake = { path: req.url.split('?')[0], method: req.method, url: req.url,
        getHeader: (k) => res.getHeader(k), setHeader: (k, v) => res.setHeader(k, v) };
      mw(fake, res, () => {
        if (req.url.startsWith('/json')) { res.setHeader('content-type', 'application/json'); res.end('{"ok":true}'); return; }
        res.setHeader('content-type', 'text/html; charset=utf-8');
        res.end(HTML);
      });
    });
    await new Promise((r) => server.listen(0, r));
    const port = server.address().port;
    const get = (p) => new Promise((resolve, reject) => http.get({ port, path: p }, (res) => {
      let body = ''; res.setEncoding('utf8'); res.on('data', (d) => (body += d)); res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject));

    const html = await get('/product/');
    assert.equal(html.status, 200);
    assert.match(html.body, /<title>Product \| Beta Site<\/title>/, (html.body.match(/<title>[^<]*<\/title>/) || [])[0]);
    assert.match(html.body, /<meta name="description" content="Default description for the M6 site\."/);
    assert.match(html.body, /<link rel="canonical" href="https:\/\/m6\.test\/product\/"/);
    assert.equal((html.body.match(/<title>/g) || []).length, 1, 'exactly one title tag, never duplicated');
    const overridden = await get('/manual/');
    assert.match(overridden.body, /<title>Written by a human<\/title>/, 'the override reaches the raw HTML');
    const json = await get('/json');
    assert.equal(json.body, '{"ok":true}', 'non-HTML responses are untouched');
    await new Promise((r) => server.close(r));
  });

  await ok('JSON-LD is serialized so it cannot close its own script element', async () => {
    const schema = { '@type': 'Product', name: '</script><script>alert(1)</script>', note: 'a & b \u2028 c' };
    const json = serializeJsonLd(schema);
    assert.ok(!json.includes('</script>'), 'no literal closing tag: ' + json);
    assert.ok(!json.includes('<script'), 'no literal opening tag');
    assert.ok(json.includes('\\u003c'), 'angle brackets are escaped');
    const el = jsonLdScript({ schema });
    assert.match(el, /^<script type="application\/ld\+json">.*<\/script>$/);
    assert.equal((el.match(/<\/script>/g) || []).length, 1, 'exactly one closing tag');
    assert.equal(jsonLdScript({ schema: null }), '', 'nothing is invented when there is no schema');
    assert.equal(jsonLdText(schema), json);
  });

  await ok('a failing resolution serves the original HTML and reports the failure', async () => {
    const broken = { settingsFor: async () => { throw new Error('boom'); }, byUrl: () => { throw new Error('boom'); } };
    const seen = [];
    const source = createMetadataSource({ store: broken, websiteId: 'web_m6', onError: (e) => seen.push(e.message) });
    const out = injectResolved(HTML, await source.resolve({ url: '/product/' }));
    assert.equal(out, HTML, 'the page is served byte-identically');
    assert.ok(seen.includes('boom'), 'the failure is reported, not swallowed');
  });
} finally {
  await store.close();
  fs.rmSync(W, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' ADAPTER CHECKS PASSED');
