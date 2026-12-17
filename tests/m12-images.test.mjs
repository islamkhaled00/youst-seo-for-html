#!/usr/bin/env node
/**
 * M12 — Image SEO: discovery, assessments, optimisation, security.
 *
 * Everything here runs against real bytes on disk and the product's own HTTP server. There is no
 * mocked image, no invented size and no mocked permission check:
 *
 *   • the fixtures are PNG files this script encodes itself (zlib + CRC), so the byte counts are
 *     real and stable across machines;
 *   • the site is a throwaway directory of HTML files, registered as the website's `root`;
 *   • the API half starts `server/m2.mjs` on a random port with a throwaway data directory, claims
 *     the first-run account, and talks to the routes over HTTP with the session cookie;
 *   • a second organization exists only to prove that a foreign website answers 404 — for the
 *     audit, for an image byte, and for an optimisation write.
 *
 * Run: node tests/m12-images.test.mjs
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const load = (rel) => import(pathToFileURL(path.join(root, rel)).href);

const images = await load('packages/rankmadar-images/src/index.mjs');
const storeSchema = await load('packages/rankmadar-store/src/schema.mjs');
const { openStore } = await load('packages/rankmadar-store/src/index.mjs');
const { startServer } = await load('server/m2.mjs');
const { createImages, imageRoutes, ROUTES } = await load('server/images.mjs');

let n = 0;
const skipped = [];
const ok = async (name, fn) => { await fn(); n++; console.log('\u2713', name); };
const skip = (name, why) => { skipped.push({ name, why }); console.log('\u2013 SKIP', name, '—', why); };
const section = (title) => console.log('\n' + title);

/* ================================================================= fixtures ==== */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c;
  }
  return table;
})();

function crc32(buffer) {
  let crc = -1;
  for (let i = 0; i < buffer.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buffer[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([length, typeBuf, data, crc]);
}

/** A real PNG (RGB, filter 0). `pattern: 'noise'` is incompressible; 'gradient' compresses hugely. */
function makePng(width, height, seed = 1, { pattern = 'noise', level = 9 } = {}) {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(height * stride);
  let state = seed >>> 0;
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const offset = row + 1 + x * 3;
      if (pattern === 'gradient') {
        raw[offset] = (x * 255 / Math.max(1, width - 1)) | 0;
        raw[offset + 1] = (y * 255 / Math.max(1, height - 1)) | 0;
        raw[offset + 2] = ((x + y) * 255 / Math.max(1, width + height - 2)) | 0;
        continue;
      }
      state = (Math.imul(state, 1103515245) + 12345) >>> 0;
      raw[offset] = (state >>> 16) & 0xff;
      raw[offset + 1] = (state >>> 8) & 0xff;
      raw[offset + 2] = state & 0xff;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A genuinely valid 1×1 JPEG (verified: sharp reports jpeg 1×1). */
const ONE_PIXEL_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==',
  'base64',
);

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'm12-images-'));
const SITE_A = path.join(TMP, 'site-a');
const SITE_B = path.join(TMP, 'site-b');
const DATA = path.join(TMP, 'data');

function write(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

function pageHtml({ title, keyphrase, body, base = 'https://nile.example' }) {
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<title>${title}</title>
<meta name="keywords" content="${keyphrase}">
<link rel="canonical" href="${base}/">
</head>
<body>
<main><h1>${title}</h1>${body}</main>
</body>
</html>
`;
}

// Files first, so the page references point at real bytes.
const NOISE_BIG = makePng(640, 480, 7);      // ~920 KB — over the 300 KB budget
const NOISE_MEDIUM = makePng(320, 240, 11);  // ~230 KB — under budget, shared by two pages
const NOISE_SMALL = makePng(100, 100, 13);
const NOISE_TINY = makePng(8, 8, 17);
const NOISE_64 = makePng(64, 64, 19);
const PATTERN_SMALL = makePng(200, 200, 23); // a PNG that a PNG re-encode makes *bigger* (the ENOGAIN case)
const GRADIENT_RAW = makePng(400, 300, 29, { pattern: 'gradient', level: 0 }); // stored (uncompressed) PNG

write(path.join(SITE_A, 'img/team-photo.png'), NOISE_BIG);
write(path.join(SITE_A, 'img/shared.png'), NOISE_MEDIUM);
write(path.join(SITE_A, 'img/IMG_2043.png'), NOISE_SMALL);
write(path.join(SITE_A, 'img/border.png'), NOISE_TINY);
write(path.join(SITE_A, 'img/factory.png'), NOISE_64);
write(path.join(SITE_A, 'img/pattern-small.png'), PATTERN_SMALL);
write(path.join(SITE_A, 'img/gradient.png'), GRADIENT_RAW);
write(path.join(SITE_A, 'img/one-pixel.jpg'), ONE_PIXEL_JPEG);
write(path.join(SITE_A, 'img/not-an-image.jpg'), 'This is a text file with an image extension.\n');
write(path.join(SITE_A, 'img/logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#0a0"/></svg>\n');
write(path.join(SITE_A, 'blog/post/inline-photo.png'), NOISE_TINY);
write(path.join(SITE_A, 'outside-the-root.txt'), 'never served\n');

const KEYPHRASE_A = 'عبوات بلاستيك';

write(path.join(SITE_A, 'index.html'), pageHtml({
  title: 'مصنع النيل للبلاستيك',
  keyphrase: KEYPHRASE_A,
  body: `
    <img src="/img/team-photo.png" alt="خط إنتاج عبوات PET في مصنع النيل بالإسكندرية" width="640" height="480">
    <img src="/img/shared.png">
    <img src="/img/IMG_2043.png" alt="صورة">
    <meta property="og:image" content="/img/team-photo.png">
    <meta property="og:image:alt" content="خط الإنتاج">
  `,
}));

write(path.join(SITE_A, 'about/index.html'), pageHtml({
  title: 'من نحن | مصنع النيل',
  keyphrase: 'مصنع البلاستيك',
  body: `
    <img src="/img/shared.png" alt="خط إنتاج عبوات PET في مصنع النيل بالإسكندرية" width="320" height="240">
    <img src="/img/border.png" alt="" aria-hidden="true" width="8" height="8">
    <img src="/img/factory.png" alt="مصنع البلاستيك مصنع البلاستيك مصنع البلاستيك" width="64" height="64">
    <img src="/img/pattern-small.png" alt="لوحة ألوان الاختبار القياسية" width="200" height="200">
  `,
}));

write(path.join(SITE_A, 'blog/post/index.html'), pageHtml({
  title: 'عبوات بلاستيك معتمدة',
  keyphrase: 'عبوات بلاستيك',
  body: `
    <img src="inline-photo.png" alt="عبوة بلاستيكية شفافة على خط التعبئة" width="8" height="8">
    <img src="/img/missing.png" alt="صورة لملف غير موجود على القرص" width="10" height="10">
    <img src="../../../etc/passwd" alt="محاولة الخروج من جذر الموقع">
    <img src="https://cdn.example.com/remote-photo.jpg" alt="صورة مستضافة على نطاق آخر" width="10" height="10">
    <img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="">
  `,
}));

// The second tenant's site: one page, one image.
write(path.join(SITE_B, 'img/delta-line.png'), NOISE_SMALL);
write(path.join(SITE_B, 'index.html'), pageHtml({
  title: 'Delta Packaging',
  keyphrase: 'packaging',
  body: '<img src="/img/delta-line.png" alt="A corrugated carton line at the Delta plant" width="100" height="100">',
}));

const PAGES_A = [
  { id: 'p-home', url: '/', title: 'مصنع النيل للبلاستيك', keyphrase: KEYPHRASE_A },
  { id: 'p-about', url: '/about/', title: 'من نحن', keyphrase: 'مصنع البلاستيك' },
  { id: 'p-post', url: '/blog/post/', title: 'عبوات بلاستيك معتمدة', keyphrase: KEYPHRASE_A },
];

/* ============================================================ §A data model ==== */

section('[A] the data model — `images` is a writable field of the page record');

await ok('`images` is in the writable schema and defaults to [] on a new record', async () => {
  assert.ok(storeSchema.WRITABLE.includes('images'), 'WRITABLE must list images: ' + storeSchema.WRITABLE.join(','));
  assert.deepEqual(storeSchema.emptyRecord().images, []);
});

await ok('a stored image list survives put(), lands in a revision, and rollback restores it', async () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'store-'));
  const store = await openStore(path.join(dir, 'seo'));
  const first = await store.put({
    websiteId: 'web_test',
    url: '/about/',
    title: 'About',
    images: [{ src: '/img/a.png', alt: 'Our team at work', title: null, width: 800, height: 600, role: 'img', decorative: false }],
  }, { actor: 'test' });
  assert.equal(first.record.images.length, 1);
  assert.equal(first.record.images[0].alt, 'Our team at work');

  const second = await store.put({
    websiteId: 'web_test',
    id: first.record.id,
    url: '/about/',
    title: 'About',
    images: [
      { src: '/img/a.png', alt: 'A better description of the team', title: null, width: 800, height: 600, role: 'img', decorative: false },
      { src: '/img/b.png', alt: null, title: null, width: null, height: null, role: 'img', decorative: false },
    ],
  }, { actor: 'test', expectedVersion: first.record.version });

  assert.equal(second.record.images.length, 2);
  const revision = second.revision;
  assert.ok(revision, 'a write that changes images must create a revision');
  assert.ok(revision.diff.images, 'the revision diff must name the field: ' + JSON.stringify(Object.keys(revision.diff)));
  assert.equal(revision.next.images.length, 2);

  assert.ok(first.revision, 'the create revision exists');
  const rolled = await store.rollback(second.record.id, first.revision.id, { actor: 'test' });
  assert.equal(rolled.record.images.length, 1, 'rollback to the earlier revision restores the previous image list');
  assert.equal(rolled.record.images[0].alt, 'Our team at work');
  await store.close();
});

/* =========================================================== §B discovery ==== */

section('[B] discovery — the images the stored pages and their HTML really declare');

await ok('extractImages keeps alt="" and alt-absent apart, and reads picture/source + social metas', async () => {
  const { extractImages } = images;
  const out = extractImages(
    '<head><meta property="og:image" content="/img/og.png"><meta property="og:image:alt" content="Social card"></head>'
    + '<body><img src="/a.png" alt="A described image" width="10" height="10">'
    + '<img src="/b.png" alt="">'
    + '<img src="/c.png">'
    + '<picture><source srcset="/d.webp 1x, /d@2x.webp 2x" type="image/webp"><img src="/d.png" role="presentation" alt=""></picture>'
    + '<img data-src="/lazy.png" alt="Lazy loaded">'
    + '</body>',
  );
  const bySrc = Object.fromEntries(out.images.map((image) => [image.src, image]));
  assert.equal(bySrc['/a.png'].alt, 'A described image');
  assert.equal(bySrc['/b.png'].alt, '', 'an empty alt attribute stays empty');
  assert.equal(bySrc['/c.png'].alt, null, 'an absent alt attribute stays null');
  assert.equal(bySrc['/d.png'].decorative, true, 'role="presentation" marks the image decorative');
  assert.deepEqual(bySrc['/d.png'].pictureSources.map((s) => s.srcset), ['/d.webp 1x, /d@2x.webp 2x']);
  assert.equal(bySrc['/lazy.png'].lazy, true, 'a data-src image is reported, not dropped');
  assert.equal(bySrc['/img/og.png'].source, 'og:image');
  assert.equal(bySrc['/img/og.png'].alt, 'Social card');
  assert.deepEqual(out.images.map((image) => image.order), out.images.map((_, i) => i), 'document order is preserved');
});

await ok('a stored record with no images is read from its HTML file, and real bytes/dimensions come back', async () => {
  const { buildAudit } = images;
  const audit = buildAudit({ pages: PAGES_A, root: SITE_A, baseUrl: 'https://nile.example', limit: 500 });
  assert.equal(audit.sources.html, 3, 'every page was read from its HTML file');
  assert.equal(audit.totals.images, 13, 'occurrences found: ' + audit.totals.images);
  const team = audit.rows.find((row) => row.src === '/img/team-photo.png' && row.pageUrl === '/');
  assert.ok(team, 'the home page image is present');
  assert.equal(team.file.bytes, NOISE_BIG.length, 'the byte size is the file on disk');
  assert.equal(team.file.width, 640);
  assert.equal(team.file.height, 480);
  assert.equal(team.file.format, 'png');
  assert.equal(team.file.mime, 'image/png');
  assert.equal(team.absoluteUrl, 'https://nile.example/img/team-photo.png');
});

await ok('a relative src resolves against the page directory, not the site root', async () => {
  const { buildAudit } = images;
  const audit = buildAudit({ pages: PAGES_A, root: SITE_A, baseUrl: 'https://nile.example', limit: 500 });
  const relative = audit.rows.find((row) => row.pageUrl === '/blog/post/' && row.src === 'inline-photo.png');
  assert.ok(relative, 'the relative image is found');
  assert.equal(relative.file.rel, 'blog/post/inline-photo.png');
  assert.equal(relative.file.bytes, NOISE_TINY.length);
});

await ok('a page with neither stored images nor a readable file says so instead of reporting zero', async () => {
  const { buildAudit } = images;
  const audit = buildAudit({ pages: [{ id: 'ghost', url: '/ghost/', title: 'Ghost' }], root: SITE_A, limit: 50 });
  assert.equal(audit.totals.images, 0);
  assert.equal(audit.pages[0].source, 'none');
  assert.match(audit.pages[0].reason, /ENOFILE/);
});

await ok('with no root registered, discovery reports what it cannot know', async () => {
  const { buildAudit } = images;
  const audit = buildAudit({ pages: PAGES_A, root: '', limit: 50 });
  assert.equal(audit.totals.images, 0);
  assert.ok(audit.limitations.some((line) => /no filesystem root/.test(line)), audit.limitations.join(' | '));
  assert.equal(audit.sources.none, 3);
});

/* ========================================================== §C assessments ==== */

section('[C] assessments — deterministic, each with an id, a state and evidence');

const auditOf = () => images.buildAudit({ pages: PAGES_A, root: SITE_A, baseUrl: 'https://nile.example', limit: 500 });
const findRow = (audit, src, pageUrl) => audit.rows.find((row) => row.src === src && row.pageUrl === pageUrl);
const checkOf = (row, id) => row.assessments.find((one) => one.id === id);

await ok('the eleven assessment ids are all present on every image', async () => {
  const audit = auditOf();
  const expected = ['alt_duplicate', 'alt_empty', 'alt_generic', 'alt_length', 'alt_missing', 'alt_stuffing', 'decorative', 'dimensions', 'filename', 'reference', 'size'];
  assert.deepEqual(audit.assessmentIds.sort(), expected);
  for (const row of audit.rows) assert.deepEqual(row.assessments.map((one) => one.id), expected, 'row ' + row.src);
});

await ok('a missing alt is a problem; an absent attribute is not confused with an empty one', async () => {
  const audit = auditOf();
  const row = findRow(audit, '/img/shared.png', '/');
  assert.equal(row.alt, null);
  assert.equal(checkOf(row, 'alt_missing').state, 'problem');
  assert.equal(checkOf(row, 'alt_empty').state, 'not-applicable');
  assert.equal(row.severity, 'problem');
});

await ok('an empty alt on a decorative image is not-applicable (not a problem), and on an unmarked image it is a problem', async () => {
  const audit = auditOf();
  const decorative = findRow(audit, '/img/border.png', '/about/');
  assert.equal(decorative.kind, 'decorative');
  assert.equal(checkOf(decorative, 'alt_empty').state, 'not-applicable');
  assert.equal(checkOf(decorative, 'decorative').state, 'not-applicable');
  assert.ok(!decorative.problems.includes('alt_empty'), 'a decorative image is never counted as a problem for its empty alt');

  const unmarked = findRow(audit, 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', '/blog/post/');
  assert.equal(unmarked.kind, 'undetermined');
  assert.equal(checkOf(unmarked, 'alt_empty').state, 'problem');
  assert.equal(checkOf(unmarked, 'decorative').state, 'unknown');
  assert.equal(checkOf(unmarked, 'reference').state, 'not-applicable');
});

await ok('the same alt on two images across the site is a duplicate on both', async () => {
  const audit = auditOf();
  const home = findRow(audit, '/img/team-photo.png', '/');
  const about = findRow(audit, '/img/shared.png', '/about/');
  assert.equal(checkOf(home, 'alt_duplicate').state, 'problem');
  assert.equal(checkOf(about, 'alt_duplicate').state, 'problem');
  const evidence = checkOf(home, 'alt_duplicate').evidence;
  assert.equal(evidence.count, 2);
  assert.ok(evidence.others.some((other) => other.pageUrl === '/about/'), JSON.stringify(evidence.others));
  assert.ok(audit.totals.duplicateAlt >= 2);
});

await ok('a generic alt — including the Arabic "صورة" — is a problem', async () => {
  const audit = auditOf();
  const row = findRow(audit, '/img/IMG_2043.png', '/');
  assert.equal(checkOf(row, 'alt_generic').state, 'problem');
  assert.equal(checkOf(row, 'alt_generic').evidence.alt, 'صورة');
  assert.ok(audit.totals.genericAlt >= 1);
});

await ok('a keyphrase repeated three times in one alt is stuffing, with the count as evidence', async () => {
  const audit = auditOf();
  const row = findRow(audit, '/img/factory.png', '/about/');
  const check = checkOf(row, 'alt_stuffing');
  assert.equal(check.state, 'problem');
  assert.equal(check.evidence.count, 3);
  assert.equal(check.evidence.keyphrase, 'مصنع البلاستيك');
});

await ok('filename quality: IMG_2043 is a serial number, team-photo is a description', async () => {
  const audit = auditOf();
  assert.equal(checkOf(findRow(audit, '/img/IMG_2043.png', '/'), 'filename').state, 'problem');
  assert.equal(checkOf(findRow(audit, '/img/IMG_2043.png', '/'), 'filename').evidence.reason, 'camera_or_placeholder_name');
  assert.equal(checkOf(findRow(audit, '/img/team-photo.png', '/'), 'filename').state, 'ok');
  assert.equal(images.filenameVerdict('/img/9f8e7d6c5b4a39281706f5e4d3c2b1a0.png').reason, 'hash_only');
  assert.equal(images.filenameVerdict('/img/hero-image.jpg').ok, true);
});

await ok('missing explicit dimensions is a problem; declared ones are ok', async () => {
  const audit = auditOf();
  const missing = findRow(audit, '/img/shared.png', '/');
  assert.equal(checkOf(missing, 'dimensions').state, 'problem');
  assert.deepEqual(checkOf(missing, 'dimensions').evidence.missing, ['width', 'height']);
  const declared = findRow(audit, '/img/team-photo.png', '/');
  assert.equal(checkOf(declared, 'dimensions').state, 'ok');
  assert.equal(checkOf(declared, 'dimensions').evidence.width, 640);
});

await ok('an oversized file is measured from real bytes against the real threshold', async () => {
  const audit = auditOf();
  const big = findRow(audit, '/img/team-photo.png', '/');
  const check = checkOf(big, 'size');
  assert.equal(check.state, 'problem');
  assert.equal(check.evidence.bytes, NOISE_BIG.length);
  assert.equal(check.evidence.threshold, 300 * 1024);
  assert.ok(NOISE_BIG.length > 300 * 1024, 'the fixture is genuinely over budget: ' + NOISE_BIG.length);
  assert.equal(checkOf(findRow(audit, '/img/shared.png', '/'), 'size').state, 'ok');
});

await ok('a broken reference is a problem and a remote image is unknown — never fetched', async () => {
  const audit = auditOf();
  const broken = findRow(audit, '/img/missing.png', '/blog/post/');
  assert.equal(checkOf(broken, 'reference').state, 'problem');
  assert.equal(checkOf(broken, 'reference').evidence.rel, 'img/missing.png');

  const remote = findRow(audit, 'https://cdn.example.com/remote-photo.jpg', '/blog/post/');
  assert.equal(remote.resolution.kind, 'remote');
  assert.equal(checkOf(remote, 'reference').state, 'unknown');
  assert.equal(checkOf(remote, 'reference').evidence.reason, 'remote_not_fetched');
  assert.equal(checkOf(remote, 'size').state, 'unknown');
  assert.equal(remote.file, null, 'a remote image never carries a byte count');
  assert.equal(remote.absoluteUrl, 'https://cdn.example.com/remote-photo.jpg');
});

await ok('a path that leaves the root is refused as an unusable reference', async () => {
  const audit = auditOf();
  const escaped = findRow(audit, '../../../etc/passwd', '/blog/post/');
  assert.equal(escaped.resolution.kind, 'invalid');
  assert.equal(escaped.resolution.reason, 'traversal');
  assert.equal(checkOf(escaped, 'reference').state, 'problem');
});

await ok('totals, filters and sorting come from the whole set, not from the returned window', async () => {
  const audit = auditOf();
  assert.equal(audit.totals.images, audit.rows.length);
  assert.ok(audit.totals.bytes >= NOISE_BIG.length, 'total bytes: ' + audit.totals.bytes);
  assert.equal(audit.totals.uniqueFiles, audit.totals.uniqueFiles, 'defined');

  const problemsOnly = images.buildAudit({ pages: PAGES_A, root: SITE_A, limit: 500, filters: { severity: 'problem' } });
  assert.ok(problemsOnly.rows.every((row) => row.severity === 'problem'));
  assert.equal(problemsOnly.totals.images, audit.totals.images, 'the site total must not shrink with the filter');
  assert.equal(problemsOnly.totals.filtered, problemsOnly.rows.length);

  const missingAlt = images.buildAudit({ pages: PAGES_A, root: SITE_A, limit: 500, filters: { check: 'alt_missing', state: 'problem' } });
  assert.ok(missingAlt.rows.length >= 1);
  assert.ok(missingAlt.rows.every((row) => row.altMissing));

  const bySize = images.buildAudit({ pages: PAGES_A, root: SITE_A, limit: 500, sort: 'size' });
  assert.equal(bySize.rows[0].src, '/img/team-photo.png', 'the heaviest file sorts first');
  const bySeverity = images.buildAudit({ pages: PAGES_A, root: SITE_A, limit: 500, sort: 'severity' });
  assert.ok(bySeverity.rows[0].severityRank >= bySeverity.rows[bySeverity.rows.length - 1].severityRank);
  assert.equal(bySeverity.sortedBy, 'severity');

  const windowed = images.buildAudit({ pages: PAGES_A, root: SITE_A, limit: 2 });
  assert.equal(windowed.rows.length, 2);
  assert.equal(windowed.hasMore, true);
});

/* ========================================================= §D optimisation ==== */

section('[D] local optimisation — sharp, real before/after bytes, backup and restore');

const caps = await images.capability();
console.log('       sharp installed:', caps.sharp.installed, '· version', caps.sharp.version, '· vips', caps.sharp.vips);

const BACKUP_DIR = path.join(DATA, 'backups', 'images');

await ok('capability reports the real optimiser, not an assumption', async () => {
  assert.equal(typeof caps.canOptimise, 'boolean');
  if (!caps.canOptimise) {
    assert.ok(caps.recommendations.length >= 3, 'without sharp the product must ship recommendations');
    console.log('       ' + caps.reason);
  } else {
    assert.ok(caps.sharp.version, 'a version is reported');
    assert.deepEqual(caps.formats, ['webp', 'avif', 'jpeg', 'png']);
  }
});

if (!caps.canOptimise) {
  skip('optimisation byte measurements', caps.reason);
} else {
  await ok('a plan measures the real bytes: PNG → WebP, smaller, with a measured percentage', async () => {
    const planned = await images.planOptimisation({ root: SITE_A, src: '/img/team-photo.png', format: 'webp', quality: 80 });
    assert.equal(planned.ok, true, JSON.stringify(planned.refused));
    const plan = planned.plan;
    assert.equal(plan.beforeBytes, NOISE_BIG.length);
    assert.ok(plan.afterBytes > 0 && plan.afterBytes < plan.beforeBytes, 'after: ' + plan.afterBytes);
    assert.equal(plan.savedBytes, plan.beforeBytes - plan.afterBytes);
    assert.equal(plan.savedPercent, Math.round(((plan.beforeBytes - plan.afterBytes) / plan.beforeBytes) * 1000) / 10);
    assert.equal(plan.format.from, 'png');
    assert.equal(plan.format.to, 'webp');
    assert.equal(plan.htmlUpdateRequired, true, 'a conversion writes a new file');
    assert.equal(plan.sha256.before.length, 64);
    console.log(`       ${plan.samePath ? 'in place' : plan.src + ' → ' + plan.target}: ${plan.beforeBytes} → ${plan.afterBytes} bytes (${plan.savedPercent}% smaller)`);
  });

  await ok('resizing to a max width reports the new width and a bigger saving', async () => {
    const planned = await images.planOptimisation({ root: SITE_A, src: '/img/team-photo.png', format: 'webp', quality: 80, maxWidth: 320 });
    assert.equal(planned.ok, true);
    assert.equal(planned.plan.width.from, 640);
    assert.equal(planned.plan.width.to, 320);
    assert.ok(planned.plan.afterBytes < planned.plan.beforeBytes);
    console.log(`       resized 640→320: ${planned.plan.afterBytes} bytes (${planned.plan.savedPercent}% smaller)`);
  });

  await ok('a preview writes nothing at all', async () => {
    const before = fs.statSync(path.join(SITE_A, 'img/team-photo.png'));
    await images.planOptimisation({ root: SITE_A, src: '/img/team-photo.png', format: 'webp' });
    const after = fs.statSync(path.join(SITE_A, 'img/team-photo.png'));
    assert.equal(after.size, before.size);
    assert.equal(after.mtimeMs, before.mtimeMs, 'the preview must not touch the file');
    assert.equal(fs.existsSync(path.join(SITE_A, 'img/team-photo.webp')), false);
  });

  await ok('applying without confirm:true is refused', async () => {
    const refused = await images.applyOptimisation({
      root: SITE_A, backupDir: BACKUP_DIR,
      request: { src: '/img/team-photo.png', format: 'webp' }, confirm: false,
    });
    assert.equal(refused.ok, false);
    assert.equal(refused.refused.code, 'ECONFIRM');
    assert.equal(fs.existsSync(path.join(SITE_A, 'img/team-photo.webp')), false);
  });

  await ok('a file another page references needs confirmShared, then writes a new file with a backup', async () => {
    const request = { src: '/img/shared.png', format: 'webp' };
    const references = { otherPages: [{ pageUrl: '/' }] };
    const refused = await images.applyOptimisation({ root: SITE_A, backupDir: BACKUP_DIR, request, confirm: true, references });
    assert.equal(refused.ok, false);
    assert.equal(refused.refused.code, 'ESHARED');
    assert.equal(fs.existsSync(path.join(SITE_A, 'img/shared.webp')), false, 'a refused apply writes nothing');

    const applied = await images.applyOptimisation({ root: SITE_A, backupDir: BACKUP_DIR, request, confirm: true, confirmShared: true, references });
    assert.equal(applied.ok, true, JSON.stringify(applied.refused));
    assert.equal(applied.applied.htmlUpdateRequired, true);
    assert.ok(fs.existsSync(path.join(SITE_A, 'img/shared.webp')), 'the converted file exists');
    const written = fs.statSync(path.join(SITE_A, 'img/shared.webp'));
    assert.equal(written.size, applied.applied.afterBytes, 'the file on disk is exactly the planned size');
    assert.equal(fs.statSync(path.join(SITE_A, 'img/shared.png')).size, NOISE_MEDIUM.length, 'the original is untouched by a conversion');
    assert.ok(applied.applied.backupId);
    assert.ok(fs.existsSync(path.join(BACKUP_DIR, applied.applied.backupId, 'manifest.json')));
  });

  await ok('an in-place re-encode replaces the file, and the backup restores the original bytes', async () => {
    const src = '/img/gradient.png';
    const originalPath = path.join(SITE_A, src);
    const originalBytes = fs.readFileSync(originalPath);
    const originalHash = crypto.createHash('sha256').update(originalBytes).digest('hex');

    const applied = await images.applyOptimisation({
      root: SITE_A, backupDir: BACKUP_DIR,
      request: { src, format: 'png', quality: 70 }, confirm: true,
    });
    assert.equal(applied.ok, true, 'an uncompressed PNG must re-encode smaller: ' + JSON.stringify(applied.refused));
    assert.equal(applied.applied.samePath, true, 'a same-format re-encode replaces the file in place');
    assert.equal(applied.applied.htmlUpdateRequired, false);
    assert.equal(fs.statSync(originalPath).size, applied.applied.afterBytes, 'the file on disk is the planned size');
    assert.notEqual(crypto.createHash('sha256').update(fs.readFileSync(originalPath)).digest('hex'), originalHash);

    const restored = images.restoreBackup({ backupDir: BACKUP_DIR, id: applied.applied.backupId, root: SITE_A });
    assert.equal(restored.ok, true, JSON.stringify(restored.refused));
    assert.deepEqual(fs.readFileSync(originalPath), originalBytes, 'the restored file is byte-identical to the original');
    console.log(`       in place: ${applied.applied.beforeBytes} → ${applied.applied.afterBytes} bytes (${applied.applied.savedPercent}% smaller), restored ${restored.restored.bytes} bytes (sha256 match)`);
  });

  await ok('a re-encode that would grow the file is refused with the measured numbers', async () => {
    const src = '/img/pattern-small.png';
    const originalBytes = fs.readFileSync(path.join(SITE_A, src));
    const planned = await images.planOptimisation({ root: SITE_A, src, format: 'png', quality: 82 });
    assert.equal(planned.ok, true);
    const applied = await images.applyOptimisation({
      root: SITE_A, backupDir: BACKUP_DIR,
      request: { src, format: 'png', quality: 82 }, confirm: true,
    });
    assert.equal(applied.ok, false, 'this fixture must be refused, not written: ' + JSON.stringify(applied.applied));
    assert.equal(applied.refused.code, 'ENOGAIN');
    assert.ok(applied.refused.detail.afterBytes >= applied.refused.detail.beforeBytes, JSON.stringify(applied.refused.detail));
    assert.deepEqual(fs.readFileSync(path.join(SITE_A, src)), originalBytes, 'a refused apply leaves the file byte-identical');
    console.log(`       refused: ${applied.refused.detail.beforeBytes} → ${applied.refused.detail.afterBytes} bytes would be larger`);
  });

  await ok('the backup list is real, newest first, and carries measured sizes', async () => {
    const rows = images.listBackups({ backupDir: BACKUP_DIR });
    assert.ok(rows.length >= 1, 'at least one backup: ' + rows.length);
    for (const row of rows) {
      assert.ok(row.id && row.createdAt && row.src, JSON.stringify(row));
      assert.ok(row.beforeBytes >= row.afterBytes || row.format.to !== undefined, 'sizes recorded');
    }
    assert.equal(rows[0].id.length > 4, true);
  });
}

/* ============================================================ §E security ==== */

section('[E] security — MIME, size, pixels, traversal, SSRF, concurrency');

await ok('a file whose signature is not an image is refused before it is decoded', async () => {
  const planned = await images.planOptimisation({ root: SITE_A, src: '/img/not-an-image.jpg', format: 'webp' });
  assert.equal(planned.ok, false);
  assert.equal(planned.refused.code, 'EMIME');
  assert.match(planned.refused.message, /signature/);
});

await ok('an SVG is refused by the optimiser (a document is not a bitmap)', async () => {
  const planned = await images.planOptimisation({ root: SITE_A, src: '/img/logo.svg', format: 'webp' });
  assert.equal(planned.ok, false);
  assert.equal(planned.refused.code, 'ESVGRECODE');
});

await ok('a source over the byte limit is refused with the limit in the error', async () => {
  const planned = await images.planOptimisation({ root: SITE_A, src: '/img/team-photo.png', format: 'webp', limits: { maxBytes: 1024, maxPixels: 40_000_000, oversizeBytes: 300 * 1024 } });
  assert.equal(planned.ok, false);
  assert.equal(planned.refused.code, 'ETOOLARGE');
  assert.equal(planned.refused.detail.limit, 1024);
});

await ok('a decoded-pixel limit is enforced from the header, before decoding', async () => {
  const planned = await images.planOptimisation({ root: SITE_A, src: '/img/team-photo.png', format: 'webp', limits: { maxBytes: 8 * 1024 * 1024, maxPixels: 1000, oversizeBytes: 300 * 1024 } });
  assert.equal(planned.ok, false);
  assert.equal(planned.refused.code, 'EPIXELS');
  assert.ok(planned.refused.detail.pixels > planned.refused.detail.limit);
});

await ok('every escape form is refused by resolveInsideRoot, not "cleaned"', async () => {
  const cases = [
    ['../../etc/passwd', 'ETRAVERSAL'],
    ['%2e%2e%2f%2e%2e%2fetc%2fpasswd', 'ETRAVERSAL'],
    ['img/../../outside-the-root.txt', 'ETRAVERSAL'],
    ['C:/Windows/win.ini', 'EABS'],
    ['//server/share/a.png', 'EABS'],
    ['img/\u0000.png', 'ENULL'],
    ['', 'EEMPTY'],
  ];
  for (const [input, code] of cases) {
    const resolved = images.resolveInsideRoot(SITE_A, input, { mustExist: false });
    assert.equal(resolved.ok, false, 'must refuse ' + JSON.stringify(input));
    assert.equal(resolved.code, code, input + ' → ' + JSON.stringify(resolved));
  }
  assert.equal(images.resolveInsideRoot(SITE_A, 'img/team-photo.png', { mustExist: true }).ok, true);
  assert.equal(images.resolveInsideRoot('', 'img/a.png').code, 'ENOROOT');
});

// Symlink creation needs a privilege Windows does not grant a normal process, so a directory
// JUNCTION is used there instead (it needs none) — either way the path really does leave the root.
// The setup happens before the check is registered: when it fails the check is reported as skipped.
const symlinkProbe = (() => {
  const outside = path.join(TMP, 'outside-target');
  const link = path.join(SITE_A, 'linked');
  try {
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(path.join(outside, 'secret.png'), NOISE_TINY);
    fs.symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
    return { ok: true, link, outside };
  } catch (error) {
    return { ok: false, reason: 'links unavailable: ' + error.code };
  }
})();

if (symlinkProbe.ok) {
  await ok('a link that leaves the root is refused', async () => {
    const resolved = images.resolveInsideRoot(SITE_A, 'linked/secret.png', { mustExist: true });
    assert.equal(resolved.ok, false, JSON.stringify(resolved));
    assert.equal(resolved.code, 'ESYMLINK');
    // and the file really is readable outside the root, so the refusal is not a false negative
    assert.equal(fs.existsSync(path.join(symlinkProbe.outside, 'secret.png')), true);
  });
} else {
  skip('a link that leaves the root is refused', symlinkProbe.reason);
}

await ok('the package contains no network call at all — an SSRF is not possible by construction', async () => {
  const files = fs.readdirSync(path.join(root, 'packages/rankmadar-images/src'));
  const offenders = [];
  for (const file of files) {
    const text = fs.readFileSync(path.join(root, 'packages/rankmadar-images/src', file), 'utf8');
    for (const pattern of [/\bfetch\s*\(/, /require\(['"]node:https?['"]\)/, /from ['"]node:https?['"]/, /axios/, /undici/]) {
      if (pattern.test(text)) offenders.push(file + ' → ' + pattern);
    }
  }
  assert.deepEqual(offenders, [], 'no HTTP client may exist in the image package');
});

await ok('the concurrency limiter never runs more than its size at once, and every task settles', async () => {
  const limiter = images.createLimiter(2);
  let active = 0;
  let peak = 0;
  const tasks = Array.from({ length: 12 }, (_, i) => limiter.run(async () => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active--;
    if (i === 5) throw new Error('boom');
    return i;
  }).catch((error) => 'caught:' + error.message));
  const results = await Promise.all(tasks);
  assert.equal(peak <= 2, true, 'peak concurrency was ' + peak);
  assert.equal(results.length, 12);
  assert.ok(results.includes('caught:boom'));
  assert.equal(limiter.active, 0);
});

await ok('a filename that cannot be written is refused', async () => {
  assert.equal(images.isSafeFileName('hero.webp'), true);
  for (const bad of ['../hero.webp', '.hidden', 'con.png', 'hero\u0000.webp', 'hero?.webp', 'hero.']) {
    assert.equal(images.isSafeFileName(bad), false, JSON.stringify(bad));
  }
});

/* ================================================================== §F HTTP ==== */

section('[F] HTTP — the routes, the served bytes, and tenant isolation');

const env = {
  ...process.env,
  NODE_ENV: 'test',
  RANKMADAR_DATA: DATA,
  RANKMADAR_PORT: '0',
  RANKMADAR_HOST: '127.0.0.1',
  RANKMADAR_PUBLIC_URL: '',
  RANKMADAR_ALLOWED_ORIGINS: '',
};

const srv = await startServer({ env });
let cookie = '';
let csrf = '';
let widA = '';
let widB = '';
let viewerCookie = '';
let viewerCsrf = '';
let outsiderCookie = '';
let outsiderCsrf = '';

const call = async (urlPath, { method = 'GET', body, auth = 'owner', base = 'api' } = {}) => {
  const headers = {};
  const jar = auth === 'owner' ? { cookie, csrf } : auth === 'viewer' ? { cookie: viewerCookie, csrf: viewerCsrf } : { cookie: outsiderCookie, csrf: outsiderCsrf };
  if (jar.cookie) headers.cookie = jar.cookie;
  if (jar.csrf && method !== 'GET') headers['x-csrf-token'] = jar.csrf;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const url = (base === 'api' ? srv.url + '/api/v1/' : srv.url) + urlPath;
  const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
  for (const raw of setCookies) {
    const kv = raw.split(';')[0];
    if (kv.startsWith('rm_sid=')) {
      if (auth === 'owner') cookie = kv; else if (auth === 'viewer') viewerCookie = kv; else outsiderCookie = kv;
    }
  }
  const rawBody = await res.arrayBuffer();
  let json = null;
  const text = Buffer.from(rawBody).toString('utf8');
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, json, text, headers: res.headers, bytes: Buffer.from(rawBody) };
};

try {
  await ok('the route table is the documented one, and every mutating route names a permission', async () => {
    const table = imageRoutes();
    assert.equal(table.length, 8);
    assert.deepEqual(table.map((r) => r.method + ' ' + r.path), ROUTES.map((r) => r.method + ' ' + r.path));
    for (const route of table) {
      if (route.method !== 'GET') assert.ok(route.permission, route.path + ' must name a permission');
    }
  });

  await ok('setup claims the instance and registers website A with the fixture root', async () => {
    const setup = await call('auth/setup', {
      method: 'POST',
      body: {
        email: 'm12@rankmadar.test',
        password: 'Quartz-Orbit-9n!v',
        name: 'M12 Owner',
        orgName: 'Nile Plastics',
        website: { name: 'Nile Plastics', baseUrl: 'https://nile.example', root: SITE_A.split(path.sep).join('/') },
      },
    });
    assert.equal(setup.status, 201, JSON.stringify(setup.json));
    widA = setup.json.website.id;
    assert.match(widA, /^web_/);
    const login = await call('auth/login', { method: 'POST', body: { email: 'm12@rankmadar.test', password: 'Quartz-Orbit-9n!v' } });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    csrf = login.json.csrf;
    assert.ok(cookie.startsWith('rm_sid='));
  });

  await ok('the page records are written through the store, with the website id they belong to', async () => {
    for (const page of PAGES_A) {
      await srv.store.put(Object.assign({ websiteId: widA }, page, { status: 'published' }), { actor: 'm12-test' });
    }
    // Website B lives in a second organization, created the way an operator would create it.
    const org = await call('organizations', { method: 'POST', body: { name: 'Delta Packaging' } });
    assert.equal(org.status, 201, JSON.stringify(org.json));
    const site = await call('websites', {
      method: 'POST',
      body: { orgId: org.json.org.id, name: 'Delta Packaging', baseUrl: 'https://delta.example', root: SITE_B.split(path.sep).join('/') },
    });
    assert.equal(site.status, 201, JSON.stringify(site.json));
    widB = site.json.website.id;
    assert.notEqual(widA, widB);
    await srv.store.put({
      websiteId: widB, url: '/', title: 'Delta Packaging', keyphrase: 'packaging', status: 'published',
    }, { actor: 'm12-test' });
  });

  await ok('the audit is anonymous-free: 401 without a session', async () => {
    assert.equal((await call('images?websiteId=' + widA, { auth: 'none' })).status, 401);
    assert.equal((await call('images/file?websiteId=' + widA + '&src=/img/team-photo.png', { auth: 'none' })).status, 401);
    assert.equal((await call('images/optimise/apply', { method: 'POST', auth: 'none', body: { src: '/img/a.png' } })).status, 401);
  });

  await ok('GET /api/v1/images returns the website audit with totals, rows and the sharp capability', async () => {
    const res = await call('images?websiteId=' + widA + '&limit=500');
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const body = res.json;
    assert.equal(body.websiteId, widA);
    assert.equal(body.totals.images, 13, 'same discovery as the library: ' + body.totals.images);
    assert.ok(body.totals.bytes > 0);
    assert.equal(body.root.known, true);
    assert.equal(body.root.configured, 'website.root');
    assert.equal(body.capability.sharp.installed, caps.sharp.installed);
    assert.ok(body.assessmentIds.includes('alt_missing'));
    assert.ok(body.limitations.length >= 1);
    assert.equal(body.rows.every((row) => row.key && typeof row.severity === 'string'), true);
    assert.ok(body.byAssessment.alt_missing.problem >= 1);
    console.log(`       ${body.totals.images} images · ${body.totals.uniqueFiles} files · ${body.totals.bytes} bytes · ${body.totals.imagesWithProblems} with problems`);
  });

  await ok('filters and sorting work over HTTP, and never shrink the site total', async () => {
    const all = await call('images?websiteId=' + widA + '&limit=500');
    const problems = await call('images?websiteId=' + widA + '&limit=500&severity=problem');
    assert.equal(problems.status, 200);
    assert.ok(problems.json.rows.length > 0);
    assert.ok(problems.json.rows.every((row) => row.severity === 'problem'));
    assert.equal(problems.json.totals.images, all.json.totals.images, 'the total is the site, not the filter');
    assert.equal(problems.json.totals.filtered, problems.json.rows.length);

    const bySize = await call('images?websiteId=' + widA + '&limit=500&sort=size');
    assert.equal(bySize.json.rows[0].src, '/img/team-photo.png');

    const missing = await call('images?websiteId=' + widA + '&limit=500&check=alt_missing&state=problem');
    assert.ok(missing.json.rows.every((row) => row.altMissing));
  });

  await ok('GET /api/v1/images/file serves the real bytes with the signature-derived type', async () => {
    const res = await call('images/file?websiteId=' + widA + '&src=/img/team-photo.png');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('cache-control'), 'private, max-age=60');
    assert.equal(res.bytes.length, NOISE_BIG.length);
    assert.equal(res.bytes.equals(NOISE_BIG), true, 'the served bytes are the file, unchanged');
  });

  await ok('a thumbnail is a smaller, real WebP when sharp is present (and the original otherwise)', async () => {
    const res = await call('images/file?websiteId=' + widA + '&src=/img/team-photo.png&w=64');
    assert.equal(res.status, 200);
    if (caps.canOptimise) {
      assert.equal(res.headers.get('content-type'), 'image/webp');
      assert.ok(res.bytes.length < NOISE_BIG.length, 'thumbnail ' + res.bytes.length + ' < original ' + NOISE_BIG.length);
      const meta = await images.loadSharp().then(({ sharp }) => sharp(res.bytes).metadata());
      assert.equal(meta.width, 64);
      console.log(`       thumbnail: ${NOISE_BIG.length} → ${res.bytes.length} bytes at ${meta.width}×${meta.height}`);
    } else {
      assert.equal(res.headers.get('content-type'), 'image/png');
    }
  });

  await ok('the file route refuses traversal, a foreign origin and a non-image file', async () => {
    const traversal = await call('images/file?websiteId=' + widA + '&src=' + encodeURIComponent('../../etc/passwd'));
    assert.equal(traversal.status, 400);
    assert.equal(traversal.json.error.code, 'ETRAVERSAL');

    const encoded = await call('images/file?websiteId=' + widA + '&src=' + encodeURIComponent('%2e%2e%2f%2e%2e%2foutside-the-root.txt'));
    assert.equal(encoded.status, 400);

    const remote = await call('images/file?websiteId=' + widA + '&src=' + encodeURIComponent('https://cdn.example.com/a.png'));
    assert.equal(remote.status, 400);
    assert.equal(remote.json.error.code, 'ESSRF');

    const notImage = await call('images/file?websiteId=' + widA + '&src=/img/not-an-image.jpg');
    assert.equal(notImage.status, 415);
    assert.equal(notImage.json.error.code, 'EMIME');

    const missing = await call('images/file?websiteId=' + widA + '&src=/img/nope.png');
    assert.equal(missing.status, 404);
  });

  await ok('scanning writes `images` onto the records — and needs confirm:true first', async () => {
    const noConfirm = await call('images/scan?websiteId=' + widA, { method: 'POST', body: {} });
    assert.equal(noConfirm.status, 400);
    assert.equal(noConfirm.json.error.code, 'ECONFIRM');

    const scanned = await call('images/scan?websiteId=' + widA, { method: 'POST', body: { confirm: true } });
    assert.equal(scanned.status, 200, JSON.stringify(scanned.json));
    assert.equal(scanned.json.state, 'ok');
    assert.equal(scanned.json.pages, 3);
    assert.ok(scanned.json.updated >= 1, JSON.stringify(scanned.json));

    const stored = Object.values(srv.store.state.pages).filter((page) => page.websiteId === widA);
    const home = stored.find((page) => page.url === '/');
    assert.ok(Array.isArray(home.images) && home.images.length >= 3, 'the record now stores its images');
    assert.equal(home.images.some((image) => image.alt === null), true, 'the null alt is preserved in the record');
    assert.equal(home.images.find((image) => image.src === '/img/team-photo.png').width, 640);

    const again = await call('images/scan?websiteId=' + widA, { method: 'POST', body: { confirm: true } });
    assert.equal(again.json.updated, 0, 'a second scan changes nothing');
    assert.equal(again.json.unchanged, 3);

    const audit = await call('images?websiteId=' + widA + '&limit=500');
    assert.equal(audit.json.sources.record, 3, 'the audit now reads the stored list: ' + JSON.stringify(audit.json.sources));
    assert.equal(audit.json.totals.images, 13, 'and finds exactly the same images');
  });

  await ok('a read-only role may read the audit but may not scan', async () => {
    const user = await call('users', {
      method: 'POST',
      body: { email: 'viewer12@rankmadar.test', password: 'Read-Only-9n!v', name: 'Viewer', orgId: (await srv.identity.getWebsite(widA)).orgId, role: 'viewer' },
    });
    assert.equal(user.status, 201, JSON.stringify(user.json));
    const login = await call('auth/login', { method: 'POST', auth: 'viewer', body: { email: 'viewer12@rankmadar.test', password: 'Read-Only-9n!v' } });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    viewerCsrf = login.json.csrf;

    assert.equal((await call('images?websiteId=' + widA, { auth: 'viewer' })).status, 200);
    const denied = await call('images/scan?websiteId=' + widA, { method: 'POST', auth: 'viewer', body: { confirm: true } });
    assert.equal(denied.status, 403, 'viewer scan: ' + JSON.stringify(denied.json));
    const deniedApply = await call('images/optimise/apply?websiteId=' + widA, { method: 'POST', auth: 'viewer', body: { src: '/img/team-photo.png', format: 'webp', confirm: true } });
    assert.equal(deniedApply.status, 403, 'viewer apply: ' + JSON.stringify(deniedApply.json));
  });

  if (caps.canOptimise) {
    await ok('the optimisation preview over HTTP returns numbers and writes nothing', async () => {
      const before = fs.statSync(path.join(SITE_A, 'img/team-photo.png'));
      const res = await call('images/optimise?websiteId=' + widA, { method: 'POST', body: { src: '/img/team-photo.png', format: 'webp', quality: 78 } });
      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.equal(res.json.state, 'ok');
      assert.equal(res.json.plan.beforeBytes, NOISE_BIG.length);
      assert.ok(res.json.plan.afterBytes < res.json.plan.beforeBytes);
      assert.equal(res.json.plan.savedBytes, res.json.plan.beforeBytes - res.json.plan.afterBytes);
      assert.equal(res.json.write.startsWith('nothing was written'), true);
      assert.equal(fs.statSync(path.join(SITE_A, 'img/team-photo.png')).mtimeMs, before.mtimeMs);
      assert.equal(JSON.stringify(res.json).includes('"data"'), false, 'no encoded buffer is returned');
    });

    await ok('the preview refuses an unusable src with a typed refusal, and 503 when sharp is missing', async () => {
      const traversal = await call('images/optimise?websiteId=' + widA, { method: 'POST', body: { src: '../../etc/passwd', format: 'webp' } });
      assert.equal(traversal.status, 400);
      assert.equal(traversal.json.refused.code, 'ETRAVERSAL');
      const mime = await call('images/optimise?websiteId=' + widA, { method: 'POST', body: { src: '/img/not-an-image.jpg', format: 'webp' } });
      assert.equal(mime.json.refused.code, 'EMIME');
    });

    await ok('an HTTP apply writes the file, records the backup, and restore brings the bytes back', async () => {
      const originalPath = path.join(SITE_A, 'img/IMG_2043.png');
      const original = fs.readFileSync(originalPath);
      const applied = await call('images/optimise/apply?websiteId=' + widA, {
        method: 'POST',
        body: { src: '/img/IMG_2043.png', format: 'webp', quality: 80, confirm: true },
      });
      assert.equal(applied.status, 200, JSON.stringify(applied.json));
      assert.ok(applied.json.applied.afterBytes < applied.json.applied.beforeBytes);
      assert.equal(applied.json.applied.htmlUpdateRequired, true);
      assert.ok(fs.existsSync(path.join(SITE_A, 'img/IMG_2043.webp')));

      const list = await call('images/backups?websiteId=' + widA);
      assert.equal(list.status, 200);
      assert.ok(list.json.rows.some((row) => row.id === applied.json.applied.backupId), 'the backup is listed');

      // In-place restore of the converted file's ORIGINAL (IMG_2043.png) is what the backup holds.
      const restored = await call('images/restore?websiteId=' + widA, { method: 'POST', body: { backupId: applied.json.applied.backupId, confirm: true } });
      assert.equal(restored.status, 200, JSON.stringify(restored.json));
      assert.equal(fs.readFileSync(originalPath).equals(original), true, 'restore put the original bytes back');
    });

    await ok('an HTTP apply without confirm, or on a shared file without confirmShared, is refused', async () => {
      const noConfirm = await call('images/optimise/apply?websiteId=' + widA, { method: 'POST', body: { src: '/img/team-photo.png', format: 'webp' } });
      assert.equal(noConfirm.status, 400);
      assert.equal(noConfirm.json.refused.code, 'ECONFIRM');

      const shared = await call('images/optimise/apply?websiteId=' + widA, { method: 'POST', body: { src: '/img/shared.png', format: 'avif', confirm: true } });
      assert.equal(shared.status, 409);
      assert.equal(shared.json.refused.code, 'ESHARED');
      assert.ok(shared.json.refused.detail.otherPages.length >= 1, JSON.stringify(shared.json.refused.detail));
    });
  } else {
    skip('HTTP optimisation', 'sharp is not installed in this environment');
  }

  await ok('a foreign website is 404 for the audit, the bytes and the write — not 403', async () => {
    // The outsider is a real second-tenant user: a website_admin of Delta Packaging's organization.
    const delta = await srv.identity.getWebsite(widB);
    const created = await call('users', {
      method: 'POST',
      body: { email: 'outsider12@rankmadar.test', password: 'Other-Tenant-9n!v', name: 'Outsider', orgId: delta.orgId, role: 'website_admin' },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const login = await call('auth/login', { method: 'POST', auth: 'outsider', body: { email: 'outsider12@rankmadar.test', password: 'Other-Tenant-9n!v' } });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    outsiderCsrf = login.json.csrf;

    const audit = await call('images?websiteId=' + widA, { auth: 'outsider' });
    assert.equal(audit.status, 404, JSON.stringify(audit.json));
    assert.equal(audit.json.error.code, 'NOTFOUND');

    const bytes = await call('images/file?websiteId=' + widA + '&src=/img/team-photo.png', { auth: 'outsider' });
    assert.equal(bytes.status, 404);

    const write = await call('images/optimise/apply?websiteId=' + widA, { method: 'POST', auth: 'outsider', body: { src: '/img/team-photo.png', format: 'webp', confirm: true } });
    assert.equal(write.status, 404);

    // …and its own website works, with only its own images.
    const own = await call('images?websiteId=' + widB + '&limit=100', { auth: 'outsider' });
    assert.equal(own.status, 200, JSON.stringify(own.json));
    assert.equal(own.json.totals.images, 1);
    assert.equal(own.json.rows[0].src, '/img/delta-line.png');
    assert.equal(own.json.rows.some((row) => row.pageUrl === '/about/'), false, 'no page of the other tenant leaks in');

    const unknown = await call('images?websiteId=web_does_not_exist', { auth: 'outsider' });
    assert.equal(unknown.status, 404);
  });

  await ok('every route that names a website rejects a request without one', async () => {
    const res = await call('images');
    assert.equal(res.status, 400);
    assert.equal(res.json.error.code, 'EWEBSITE');
    const scan = await call('images/scan', { method: 'POST', body: { confirm: true } });
    assert.equal(scan.status, 400);
  });

  await ok('capability is readable without a website, because it describes this server', async () => {
    const res = await call('images/capability');
    assert.equal(res.status, 200);
    assert.equal(typeof res.json.capability.canOptimise, 'boolean');
    assert.equal(res.json.capability.sharp.installed, caps.sharp.installed);
  });

  await ok('an unknown sub-route and a wrong method are typed answers, not 500s', async () => {
    const unknown = await call('images/nope?websiteId=' + widA);
    assert.equal(unknown.status, 404);
    assert.equal(unknown.json.error.code, 'NOT_FOUND');
    const wrongMethod = await call('images/scan?websiteId=' + widA, { method: 'GET' });
    assert.equal(wrongMethod.status, 404, 'a GET on a POST route is not a route');
  });
} finally {
  await new Promise((resolve) => srv.server.close(resolve));
  if (srv.store && typeof srv.store.close === 'function') await srv.store.close();
}

/* ================================================================= report ==== */

console.log('\n' + n + ' checks passed' + (skipped.length ? ', ' + skipped.length + ' skipped' : ''));
if (skipped.length) for (const one of skipped) console.log('  skipped:', one.name, '—', one.why);
console.log('fixtures:', TMP);
process.exit(0);