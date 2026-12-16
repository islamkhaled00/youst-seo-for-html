#!/usr/bin/env node
/**
 * M10 sitemaps and robots — deterministic output from stored data, compared byte-for-byte with the
 * fixtures in tests/fixtures/m10.
 *
 * The fixtures are the contract: if a generator changes its whitespace, element order or which
 * records it excludes, this suite fails. Nothing here depends on the clock — `lastmod` comes from
 * each record's own `modifiedAt`, so the same store always emits the same bytes.
 *
 * The HTTP half runs the real server (server/m2.mjs) because robots.txt and sitemap.xml are public
 * files a crawler fetches anonymously: the route, the content type and the cached-vs-invalid
 * behaviour all matter as much as the text.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const load = (rel) => import(pathToFileURL(path.join(root, rel)).href);

const sitemaps = await load('packages/rankmadar-integrations/src/sitemaps.mjs');
const robots = await load('packages/rankmadar-integrations/src/robots.mjs');
const { startServer } = await load('server/m2.mjs');

const fx = (name) => fs.readFileSync(path.join(here, 'fixtures/m10', name), 'utf8');
const readJson = (name) => JSON.parse(fx(name));

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('\u2713', name); };

const BASE = 'https://example.com';
const RECORDS = [
  { url: '/', title: 'Home', modifiedAt: '2026-01-05T09:00:00.000Z' },
  { url: '/about/', title: 'About', modifiedAt: '2026-01-03T10:30:00.000Z' },
  { url: '/blog/why-seo/', title: 'Why SEO', modifiedAt: '2026-01-04T08:15:00.000Z', og: { image: '/media/why-seo.jpg' } },
  { url: '/private/', title: 'Secret', robots: 'noindex, nofollow', modifiedAt: '2026-01-02T07:00:00.000Z' },
  { url: '/draft-post/', title: 'Draft', status: 'draft', modifiedAt: '2026-01-01T07:00:00.000Z' },
  { url: '/old-home/', title: 'Old', canonical: 'https://other.example/old-home/', modifiedAt: '2025-12-30T07:00:00.000Z' },
];

/* ===================================================================== urlset ==== */

await ok('urlset is byte-identical to the fixture, with absolute URLs sorted and lastmod from modifiedAt', async () => {
  const built = sitemaps.buildSitemaps({ records: RECORDS, baseUrl: BASE });
  assert.equal(built.kind, 'urlset');
  assert.equal(built.xml, fx('sitemap-urlset.xml'));
  assert.equal(built.count, 3);
  assert.doesNotMatch(built.xml, /\/private\//);
  assert.doesNotMatch(built.xml, /\/draft-post\//);
  assert.doesNotMatch(built.xml, /\/old-home\//);
  assert.match(built.xml, /<loc>https:\/\/example\.com\/about\/<\/loc>\n {4}<lastmod>2026-01-03T10:30:00\.000Z<\/lastmod>/);
});

await ok('every exclusion states a reason, so an empty sitemap can be explained', async () => {
  const built = sitemaps.buildSitemaps({ records: RECORDS, baseUrl: BASE });
  const reasons = Object.fromEntries(built.excluded.map((e) => [e.url, e.reason]));
  assert.deepEqual(reasons, {
    'https://example.com/private/': 'noindex',
    'https://example.com/draft-post/': 'status_draft',
    'https://example.com/old-home/': 'canonicalised_elsewhere',
  });
  assert.deepEqual(sitemaps.entriesFor({ records: [{ url: '/' }], baseUrl: '' }).excluded, [{ url: '/', reason: 'no_base_url' }]);
  assert.deepEqual(sitemaps.entriesFor({ records: [{ title: 'no url' }], baseUrl: BASE }).excluded, [{ url: null, reason: 'no_url' }]);
});

await ok('noindex is read from the stored directive in either spelling, and can be opted out', async () => {
  assert.equal(sitemaps.isNoindex({ robots: 'noindex' }), true);
  assert.equal(sitemaps.isNoindex({ robots: 'NOINDEX, follow' }), true);
  assert.equal(sitemaps.isNoindex({ robots: ['noindex', 'nofollow'] }), true);
  assert.equal(sitemaps.isNoindex({ robots: 'index,follow,max-snippet:-1' }), false);
  assert.equal(sitemaps.isNoindex({ robots: null }), false);

  const withoutFilter = sitemaps.buildSitemaps({ records: RECORDS, baseUrl: BASE, excludeNoindex: false });
  assert.match(withoutFilter.xml, /\/private\//, 'the flag exists so the exclusion is a decision, not an accident');
});

await ok('a record without a usable modifiedAt gets no lastmod element (nothing is invented)', async () => {
  const built = sitemaps.buildSitemaps({ records: [{ url: '/a' }, { url: '/b', modifiedAt: 'not-a-date' }], baseUrl: BASE });
  assert.equal(built.xml, '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + '  <url>\n    <loc>https://example.com/a</loc>\n  </url>\n'
    + '  <url>\n    <loc>https://example.com/b</loc>\n  </url>\n'
    + '</urlset>\n');
});

await ok('an empty store produces a valid empty urlset rather than an error', async () => {
  const built = sitemaps.buildSitemaps({ records: [], baseUrl: BASE });
  assert.equal(built.xml, '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</urlset>\n');
  assert.equal(built.count, 0);
  assert.deepEqual(built.excluded, []);
});

await ok('XML special characters in a URL are escaped, and absolute record URLs are kept as they are', async () => {
  const built = sitemaps.buildSitemaps({
    records: [{ url: '/search?a=1&b=2' }, { url: 'https://cdn.example.com/amp?a=1&b=2', modifiedAt: '2026-02-02T00:00:00.000Z' }],
    baseUrl: BASE,
  });
  assert.match(built.xml, /<loc>https:\/\/example\.com\/search\?a=1&amp;b=2<\/loc>/);
  assert.match(built.xml, /<loc>https:\/\/cdn\.example\.com\/amp\?a=1&amp;b=2<\/loc>/);
  assert.doesNotMatch(built.xml, /&(?!amp;|lt;|gt;|quot;|apos;)/);
});

await ok('baseUrl joins without a double slash, and a missing baseUrl is an error, not a relative sitemap', async () => {
  assert.equal(sitemaps.absoluteUrl('https://example.com/', '/about/'), 'https://example.com/about/');
  assert.equal(sitemaps.absoluteUrl('https://example.com', 'about/'), 'https://example.com/about/');
  assert.equal(sitemaps.absoluteUrl('', '/about/'), null);
  assert.throws(() => sitemaps.buildSitemaps({ records: [], baseUrl: '' }), /baseUrl is required/);
});

/* =============================================================== sitemap index ==== */

await ok('a large site is split into a sitemap index plus parts, byte-identical to the fixtures', async () => {
  const built = sitemaps.buildSitemaps({ records: RECORDS, baseUrl: BASE, maxUrls: 2 });
  assert.equal(built.kind, 'index');
  assert.equal(built.xml, fx('sitemap-index.xml'));
  assert.deepEqual(built.parts.map((p) => [p.filename, p.count]), [['sitemap-1.xml', 2], ['sitemap-2.xml', 1]]);
  assert.equal(built.parts[0].xml, fx('sitemap-parts/sitemap-1.xml'));
  assert.equal(built.parts[1].xml, fx('sitemap-parts/sitemap-2.xml'));
  assert.equal(built.parts[0].lastmod, '2026-01-05T09:00:00.000Z', 'the index lastmod is the newest record in that part');
  assert.equal(built.parts[1].lastmod, '2026-01-04T08:15:00.000Z');
  assert.equal(built.count, 3);
});

await ok('index mode is explicit when needed: never, always, or auto by size', async () => {
  assert.equal(sitemaps.buildSitemaps({ records: RECORDS, baseUrl: BASE, index: 'never' }).kind, 'urlset');
  assert.equal(sitemaps.buildSitemaps({ records: RECORDS, baseUrl: BASE, index: 'always' }).kind, 'index');
  assert.equal(sitemaps.buildSitemaps({ records: RECORDS, baseUrl: BASE, maxUrls: 50000 }).kind, 'urlset');
  assert.equal(sitemaps.DEFAULT_MAX_URLS, 50000);
  const custom = sitemaps.buildSitemaps({ records: RECORDS, baseUrl: BASE, index: 'always', partPattern: (i) => 'part-' + i + '.xml' });
  assert.match(custom.xml, /<loc>https:\/\/example\.com\/part-1\.xml<\/loc>/);
});

/* ============================================================== image extension ==== */

await ok('the image extension is emitted only for records that already store og.image', async () => {
  const built = sitemaps.buildSitemaps({ records: RECORDS, baseUrl: BASE, images: true });
  assert.equal(built.xml, fx('sitemap-urlset-images.xml'));
  assert.match(built.xml, /xmlns:image="http:\/\/www\.google\.com\/schemas\/sitemap-image\/1\.1"/);
  const blocks = built.xml.split('<url>').slice(1);
  const withImage = blocks.filter((b) => b.includes('<image:image>'));
  assert.equal(withImage.length, 1, 'only the record with og.image carries an image block');
  assert.match(withImage[0], /<image:loc>https:\/\/example\.com\/media\/why-seo\.jpg<\/image:loc>/);

  const off = sitemaps.buildSitemaps({ records: RECORDS, baseUrl: BASE, images: false });
  assert.doesNotMatch(off.xml, /image:/, 'without the flag the document is a plain urlset');
});

await ok('news and video sitemaps are not implemented today, and the module says so by not having them', async () => {
  // The record has no publication date and no video metadata, so a news/video sitemap could only be
  // emitted by inventing values. Documented in docs/INTEGRATIONS.md; pinned here so a future addition
  // has to be deliberate.
  const surface = Object.keys(sitemaps);
  assert.equal(surface.filter((k) => /news|video/i.test(k)).length, 0, 'unexpected news/video builder: ' + surface.join(','));
  const built = sitemaps.buildSitemaps({ records: RECORDS, baseUrl: BASE });
  assert.doesNotMatch(built.xml, /news|video/i);
});

/* ====================================================================== robots ==== */

const ROBOTS_SETTINGS = {
  groups: [
    { userAgent: ['*'], rules: [{ type: 'disallow', path: '/admin/' }, { type: 'allow', path: '/admin/public/' }], crawlDelay: 10 },
    { userAgent: ['Googlebot', 'Bingbot'], rules: [{ type: 'disallow', path: '/search' }], crawlDelay: null },
  ],
  sitemaps: ['https://example.com/sitemap.xml', 'https://example.com/sitemap-products.xml'],
};

await ok('robots.txt is byte-identical to the fixture, groups and sitemaps in settings order', async () => {
  assert.equal(robots.buildRobotsTxt({ settings: ROBOTS_SETTINGS, baseUrl: BASE }), fx('robots.txt'));
});

await ok('default robots.txt allows everything and points at the sitemap', async () => {
  const settings = robots.defaultRobotsSettings({ baseUrl: BASE });
  assert.equal(robots.buildRobotsTxt({ settings, baseUrl: BASE }), fx('robots-default.txt'));
  assert.match(fx('robots-default.txt'), /\nUser-agent: \*\nDisallow:\n\nSitemap: https:\/\/example\.com\/sitemap\.xml\n$/);
});

await ok('the shorthand settings spelling produces the same file as the canonical one', async () => {
  const shorthand = robots.buildRobotsTxt({
    settings: { userAgent: '*', disallow: ['/admin/'], allow: ['/admin/public/'], crawlDelay: 10, sitemap: 'https://example.com/sitemap.xml' },
    baseUrl: BASE,
  });
  assert.equal(shorthand, robots.buildRobotsTxt({
    settings: { groups: [{ userAgent: ['*'], rules: [{ type: 'disallow', path: '/admin/' }, { type: 'allow', path: '/admin/public/' }], crawlDelay: 10 }], sitemaps: ['https://example.com/sitemap.xml'] },
    baseUrl: BASE,
  }));
});

await ok('validation rejects the mistakes that would quietly de-index a site', async () => {
  const cases = [
    [{ groups: [], sitemaps: [] }, 'NO_GROUPS'],
    [{ groups: [{ userAgent: [''], rules: [] }] }, 'BAD_USER_AGENT'],
    [{ groups: [{ userAgent: ['Google bot'], rules: [] }] }, 'BAD_USER_AGENT'],
    [{ groups: [{ userAgent: ['*'], rules: [{ type: 'disallow', path: 'admin' }] }] }, 'BAD_PATH'],
    [{ groups: [{ userAgent: ['*'], rules: [{ type: 'disallow', path: '' }] }] }, 'BAD_PATH'],
    [{ groups: [{ userAgent: ['*'], rules: [{ type: 'disallow', path: '/a b' }] }] }, 'BAD_PATH'],
    [{ groups: [{ userAgent: ['*'], rules: [{ type: 'disallow', path: 'https://example.com/a' }] }] }, 'BAD_PATH'],
    [{ groups: [{ userAgent: ['*'], rules: [{ type: 'deny', path: '/a' }] }] }, 'BAD_TYPE'],
    [{ groups: [{ userAgent: ['*'], rules: [], crawlDelay: -1 }] }, 'BAD_CRAWL_DELAY'],
    [{ groups: [{ userAgent: ['*'], rules: [] }], sitemaps: ['/sitemap.xml'] }, 'BAD_SITEMAP'],
    [{ groups: [{ userAgent: ['*'], rules: [] }], sitemaps: ['https://example.com/sitemap.xml', 'https://example.com/sitemap.xml'] }, 'DUPLICATE_SITEMAP'],
    [{ groups: [{ userAgent: ['*'], rules: [] }], sitemapz: ['https://example.com/sitemap.xml'] }, 'UNKNOWN_KEY'],
  ];
  for (const [settings, code] of cases) {
    const check = robots.validateRobotsSettings(settings);
    assert.equal(check.valid, false, code + ' should be invalid');
    assert.ok(check.errors.some((e) => e.code === code), code + ' missing, got ' + check.errors.map((e) => e.code).join(','));
  }
  assert.throws(() => robots.buildRobotsTxt({ settings: cases[3][0], baseUrl: BASE }), /invalid robots settings/);
});

await ok('a full site block is a warning the caller must show, not a silent file', async () => {
  const check = robots.validateRobotsSettings({ groups: [{ userAgent: ['*'], rules: [{ type: 'disallow', path: '/' }] }] });
  assert.equal(check.valid, true);
  assert.ok(check.warnings.some((w) => w.code === 'BLOCKS_ALL'));
  assert.match(robots.buildRobotsTxt({ settings: { groups: [{ userAgent: ['*'], rules: [{ type: 'disallow', path: '/' }] }] }, baseUrl: BASE }), /Disallow: \/$/m);
});

await ok('a Host directive is emitted when configured, and the file always ends with exactly one newline', async () => {
  const text = robots.buildRobotsTxt({ settings: Object.assign({}, ROBOTS_SETTINGS, { host: 'example.com' }), baseUrl: BASE });
  assert.match(text, /\nHost: example\.com\n/);
  assert.equal(text.endsWith('\n'), true);
  assert.equal(text.endsWith('\n\n'), false);
  assert.equal(robots.validateRobotsSettings(Object.assign({}, ROBOTS_SETTINGS, { host: 'example.com/x' })).valid, false);
});

/* ========================================================================= http ==== */

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-m10-http-'));
const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-m10-empty-'));
const env = { ...process.env, RANKMADAR_DATA: path.join(dataDir, 'data'), RANKMADAR_PORT: '0', NODE_ENV: 'test' };
delete env.RANKMADAR_PUBLIC_URL;
delete env.RANKMADAR_INDEXNOW_KEY;
delete env.RANKMADAR_INTEGRATIONS_KEY;
const srv = await startServer({ env });
const empty = await startServer({ env: { ...env, RANKMADAR_DATA: path.join(emptyDir, 'data') } });

try {
  await ok('GET /sitemap.xml serves the stored pages as application/xml, with noindex excluded', async () => {
    await srv.store.putSiteSettings(null, { name: 'Example', baseUrl: BASE });
    await srv.store.put({ url: '/', title: 'Home' });
    await srv.store.put({ url: '/about/', title: 'About' });
    await srv.store.put({ url: '/private/', title: 'Private', robots: 'noindex,follow' });

    const res = await fetch(srv.url + '/sitemap.xml');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /^application\/xml/);
    assert.equal(res.headers.get('cache-control'), 'public, max-age=3600');
    const body = await res.text();

    const stored = srv.store.list({}).rows;
    assert.equal(body, sitemaps.buildSitemaps({ records: stored, baseUrl: BASE }).xml, 'the route serves exactly what the builder produces for the same records');
    assert.match(body, /<loc>https:\/\/example\.com\/about\/<\/loc>/);
    assert.doesNotMatch(body, /\/private\//, 'a noindex page must not be listed');
    const lastmod = (body.match(/<lastmod>([^<]+)<\/lastmod>/) || [])[1];
    assert.ok(stored.some((r) => r.modifiedAt === lastmod), 'lastmod comes from the record, not from the request time');
  });

  await ok('GET /sitemap.xml answers 503 (not a relative sitemap) when the website has no baseUrl', async () => {
    const res = await fetch(empty.url + '/sitemap.xml');
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.error.code, 'NOT_CONFIGURED');
  });

  await ok('GET /robots.txt serves the default file for a website without robots settings', async () => {
    const res = await fetch(srv.url + '/robots.txt');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /^text\/plain/);
    assert.equal(res.headers.get('cache-control'), 'public, max-age=300');
    assert.equal(await res.text(), fx('robots-default.txt'));
  });

  await ok('GET /robots.txt serves the stored per-website settings byte-for-byte', async () => {
    await srv.integrations.vault.putSettings({ tenantId: 'default', websiteId: null, name: 'robots', value: ROBOTS_SETTINGS });
    const res = await fetch(srv.url + '/robots.txt');
    assert.equal(res.status, 200);
    assert.equal(await res.text(), fx('robots.txt'));
  });

  await ok('invalid stored robots settings are refused with 500 instead of being emitted', async () => {
    await srv.integrations.vault.putSettings({ tenantId: 'default', websiteId: null, name: 'robots', value: { groups: [{ userAgent: ['*'], rules: [{ type: 'disallow', path: 'admin' }] }] } });
    const res = await fetch(srv.url + '/robots.txt');
    assert.equal(res.status, 500);
    const body = await res.json();
    assert.equal(body.error.code, 'ROBOTS_INVALID');
    assert.ok(body.error.errors.some((e) => e.code === 'BAD_PATH'));
    // restore a valid file for the remaining checks
    await srv.integrations.vault.putSettings({ tenantId: 'default', websiteId: null, name: 'robots', value: ROBOTS_SETTINGS });
  });

  await ok('the JSON API stays anonymous-free: /api/v1/integrations/status is 401 without a session', async () => {
    const res = await fetch(srv.url + '/api/v1/integrations/status');
    assert.equal(res.status, 401);
    assert.equal((await res.json()).error.code, 'UNAUTHENTICATED');
  });

  await ok('the integration routes do not swallow the existing JSON API or the editor', async () => {
    const health = await fetch(srv.url + '/healthz');
    assert.equal(health.status, 200);
    const editor = await fetch(srv.url + '/editor?lang=en');
    assert.equal(editor.status, 200, 'the editor shell still renders');
    const api = await fetch(srv.url + '/api/v1/auth/state');
    assert.equal(api.status, 200, 'the JSON API still answers');
  });

  await ok('the IndexNow key file is only served when it matches a configured key', async () => {
    const missing = await fetch(srv.url + '/abc123def456abc123def456abc123de.txt');
    assert.equal(missing.status, 404, 'no key configured means no key file');
  });

  await ok('a per-website sitemap settings object is honoured by the route (index mode)', async () => {
    await srv.integrations.vault.putSettings({ tenantId: 'default', websiteId: null, name: 'sitemap', value: { maxUrls: 1, index: 'auto' } });
    const res = await fetch(srv.url + '/sitemap.xml');
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.match(body, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<sitemapindex/);
    const part = body.match(/<loc>(https:\/\/example\.com\/sitemap-1\.xml)<\/loc>/);
    assert.ok(part, 'the index points at the first part');
    const partRes = await fetch(srv.url + '/sitemap-1.xml');
    assert.equal(partRes.status, 200);
    const partBody = await partRes.text();
    assert.match(partBody, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<urlset/);
    assert.equal((await fetch(srv.url + '/sitemap-9.xml')).status, 404, 'an unknown part is a 404, not an empty sitemap');
    await srv.integrations.vault.putSettings({ tenantId: 'default', websiteId: null, name: 'sitemap', value: { index: 'never' } });
  });
} finally {
  srv.server.close();
  empty.server.close();
}

console.log('\nM10 sitemaps + robots: ' + n + ' checks passed');
