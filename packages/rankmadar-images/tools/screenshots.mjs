#!/usr/bin/env node
/**
 * Screenshot evidence for the Image SEO screen.
 *
 * It provisions a throwaway site + data directory, encodes real PNG fixtures, starts the product's
 * own server (server/m2.mjs) on a random port, seeds the page records through the store, and drives
 * the **built dashboard** with Chromium — no mock, no fixture server, no synthetic HTML.
 *
 *   node packages/rankmadar-images/tools/screenshots.mjs
 *
 * Output: docs/ui-evidence/images/*.png
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../..');
const OUT = path.join(REPO, 'docs', 'ui-evidence', 'images');

const { chromium } = await import('@playwright/test');
const { startServer } = await import(pathToFileURL(path.join(REPO, 'server/m2.mjs')).href);

/* ------------------------------------------------------------------ fixtures -- */

const TABLE = (() => {
  const table = new Int32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c;
  }
  return table;
})();

const crc32 = (buffer) => {
  let crc = -1;
  for (let i = 0; i < buffer.length; i++) crc = (crc >>> 8) ^ TABLE[(crc ^ buffer[i]) & 0xff];
  return (crc ^ -1) >>> 0;
};

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([length, typeBuf, data, crc]);
}

function makePng(width, height, seed = 1, pattern = 'noise') {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(height * stride);
  let state = seed >>> 0;
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    for (let x = 0; x < width; x++) {
      const o = row + 1 + x * 3;
      if (pattern === 'gradient') {
        raw[o] = (x * 255 / Math.max(1, width - 1)) | 0;
        raw[o + 1] = (y * 255 / Math.max(1, height - 1)) | 0;
        raw[o + 2] = 140;
        continue;
      }
      state = (Math.imul(state, 1103515245) + 12345) >>> 0;
      raw[o] = (state >>> 16) & 0xff;
      raw[o + 1] = (state >>> 8) & 0xff;
      raw[o + 2] = state & 0xff;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'm12-shots-'));
const SITE = path.join(TMP, 'site');
const DATA = path.join(TMP, 'data');

const write = (rel, body) => {
  const file = path.join(SITE, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
};

write('img/team-photo.png', makePng(640, 480, 7));
write('img/shared.png', makePng(320, 240, 11));
write('img/IMG_2043.png', makePng(100, 100, 13));
write('img/border.png', makePng(8, 8, 17, 'gradient'));
write('img/factory.png', makePng(64, 64, 19, 'gradient'));
write('img/hero-gradient.png', makePng(400, 300, 29, 'gradient'));
write('img/logo.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#0a0"/></svg>');

const page = (title, body) => `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${title}</title></head><body><main>${body}</main></body></html>`;

write('index.html', page('مصنع النيل للبلاستيك', `
  <img src="/img/team-photo.png" alt="خط إنتاج عبوات PET في مصنع النيل بالإسكندرية" width="640" height="480">
  <img src="/img/shared.png">
  <img src="/img/IMG_2043.png" alt="صورة">
  <img src="/img/hero-gradient.png" alt="لوحة ألوان الاختبار القياسية" width="400" height="300">
`));
write('about/index.html', page('من نحن', `
  <img src="/img/shared.png" alt="خط إنتاج عبوات PET في مصنع النيل بالإسكندرية" width="320" height="240">
  <img src="/img/border.png" alt="" aria-hidden="true" width="8" height="8">
  <img src="/img/factory.png" alt="مصنع البلاستيك مصنع البلاستيك مصنع البلاستيك" width="64" height="64">
`));
write('blog/post/index.html', page('عبوات بلاستيك معتمدة', `
  <img src="/img/missing.png" alt="صورة لملف غير موجود على القرص" width="10" height="10">
  <img src="https://cdn.example.com/remote-photo.jpg" alt="صورة مستضافة على نطاق آخر" width="10" height="10">
`));

/* -------------------------------------------------------------------- server -- */

fs.mkdirSync(DATA, { recursive: true });
const srv = await startServer({
  env: {
    ...process.env,
    NODE_ENV: 'test',
    RANKMADAR_DATA: DATA,
    RANKMADAR_PORT: '0',
    RANKMADAR_HOST: '127.0.0.1',
  },
});

const call = async (urlPath, { method = 'GET', body, cookie, csrf } = {}) => {
  const headers = { accept: 'application/json' };
  if (cookie) headers.cookie = cookie;
  if (csrf && method !== 'GET') headers['x-csrf-token'] = csrf;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(srv.url + urlPath, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, json, headers: res.headers };
};

const setup = await call('/api/v1/auth/setup', {
  method: 'POST',
  body: {
    email: 'shots@rankmadar.test',
    password: 'Sh0t-Evidence!2026',
    name: 'Screenshot Owner',
    orgName: 'Nile Plastics',
    website: { name: 'مصنع النيل', baseUrl: 'https://nile.example', root: SITE.split(path.sep).join('/') },
  },
});
if (setup.status !== 201) throw new Error('setup failed: ' + JSON.stringify(setup.json));
const wid = setup.json.website.id;

const login = await call('/api/v1/auth/login', { method: 'POST', body: { email: 'shots@rankmadar.test', password: 'Sh0t-Evidence!2026' } });
if (login.status !== 200) throw new Error('login failed: ' + JSON.stringify(login.json));
const rawCookie = login.headers.getSetCookie().find((one) => one.startsWith('rm_sid='));
const sid = rawCookie.split(';')[0].slice('rm_sid='.length);
const csrf = login.json.csrf;

for (const row of [
  { url: '/', title: 'مصنع النيل للبلاستيك', keyphrase: 'عبوات بلاستيك' },
  { url: '/about/', title: 'من نحن', keyphrase: 'مصنع البلاستيك' },
  { url: '/blog/post/', title: 'عبوات بلاستيك معتمدة', keyphrase: 'عبوات بلاستيك' },
]) {
  await srv.store.put(Object.assign({ websiteId: wid, status: 'published' }, row), { actor: 'screenshots' });
}

// The scan writes `images` onto the records, so the screenshot shows the stored-list path too.
const scan = await call('/api/v1/images/scan?websiteId=' + wid, {
  method: 'POST',
  cookie: 'rm_sid=' + sid,
  csrf,
  body: { confirm: true },
});
console.log('scan:', scan.status, JSON.stringify(scan.json && { updated: scan.json.updated, pages: scan.json.pages }));

const audit = await call('/api/v1/images?websiteId=' + wid + '&limit=500', { cookie: 'rm_sid=' + sid });
console.log('audit:', audit.status, audit.json && audit.json.totals && {
  images: audit.json.totals.images,
  files: audit.json.totals.uniqueFiles,
  bytes: audit.json.totals.bytes,
  problems: audit.json.totals.imagesWithProblems,
});

/* ---------------------------------------------------------------- screenshots -- */

fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const base = srv.url;
const shots = [];

async function open({ width = 1440, height = 1000, lang = 'ar' } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, locale: lang === 'ar' ? 'ar-EG' : 'en-GB' });
  await context.addCookies([{ name: 'rm_sid', value: sid, url: base }]);
  const tab = await context.newPage();
  await tab.goto(base + '/admin/app/images', { waitUntil: 'domcontentloaded' });
  await tab.waitForSelector('[data-testid="images-filter"]', { timeout: 30000 });
  await tab.waitForTimeout(600);
  return { context, tab };
}

const take = async (tab, name, options = {}) => {
  const file = path.join(OUT, name);
  await tab.screenshot(Object.assign({ path: file }, options));
  shots.push(name);
};

{
  const { context, tab } = await open();
  await take(tab, '01-images-ar-desktop.png', { fullPage: true });

  // Expand the first row: every check, its state and its evidence.
  await tab.locator('[data-testid="images-row-details"]').first().click();
  await tab.waitForTimeout(400);
  await take(tab, '02-images-ar-details.png', { fullPage: true });

  // The optimise dialog, measured: real before/after bytes from the server.
  await tab.getByRole('button', { name: /تحسين هذه الصورة/ }).first().click();
  await tab.waitForSelector('[data-testid="images-opt-preview"]');
  await tab.locator('[data-testid="images-opt-preview"]').click();
  await tab.waitForTimeout(1500);
  await take(tab, '03-images-ar-optimise-preview.png');
  await tab.keyboard.press('Escape');
  await tab.waitForTimeout(300);

  // Filters: only images with problems, largest first.
  await tab.locator('[data-testid="images-sort"]').click();
  await tab.getByRole('option', { name: /الأكبر أولاً/ }).click();
  await tab.waitForTimeout(500);
  await take(tab, '04-images-ar-sorted-by-size.png', { fullPage: true });
  await context.close();
}

{
  const { context, tab } = await open({ width: 390, height: 844 });
  const narrow = await tab.evaluate(() => {
    const table = document.querySelector('table');
    const chain = [];
    let el = table;
    while (el && el !== document.documentElement) {
      const style = getComputedStyle(el);
      chain.push({
        tag: el.tagName + (typeof el.className === 'string' && el.className ? '.' + el.className.split(' ').slice(0, 3).join('.') : ''),
        width: Math.round(el.getBoundingClientRect().width),
        scroll: el.scrollWidth,
        overflowX: style.overflowX,
        minWidth: style.minWidth,
      });
      el = el.parentElement;
    }
    return {
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      chain: chain.slice(0, 8),
    };
  });
  console.log('narrow layout:', JSON.stringify(narrow, null, 1));
  await take(tab, '05-images-ar-390.png');
  // Is the page-wide overflow the shell or this screen? Compare with a screen that predates it.
  await tab.goto(base + '/admin/app/technical', { waitUntil: 'domcontentloaded' });
  await tab.waitForTimeout(1200);
  const other = await tab.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  console.log('technical screen at the same width:', JSON.stringify(other));
  await context.close();
}

// The evidence a screenshot cannot carry: what the DOM actually rendered.
{
  const { context, tab } = await open();
  const dom = await tab.evaluate(() => {
    const text = (el) => (el ? el.textContent.trim().replace(/\s+/g, ' ') : null);
    const rows = document.querySelectorAll('table tbody tr.border-t');
    const thumbs = Array.from(document.querySelectorAll('img[src*="/api/v1/images/file"]'));
    return {
      dir: getComputedStyle(document.documentElement).direction,
      htmlLang: document.documentElement.lang,
      title: text(document.querySelector('h1, [class*="text-2xl"]')),
      statCards: Array.from(document.querySelectorAll('[class*="rounded-xl"], [class*="grid-cols-2"] > div')).slice(0, 6).map(text).filter(Boolean),
      tableRows: rows.length,
      thumbnails: thumbs.length,
      thumbnailsLoaded: thumbs.filter((img) => img.naturalWidth > 0).map((img) => img.naturalWidth + 'x' + img.naturalHeight),
      thumbnailsBroken: thumbs.filter((img) => img.naturalWidth === 0).length,
      badgeTexts: Array.from(document.querySelectorAll('table tbody span[class*="rounded"], table tbody [class*="badge"]')).map(text).filter(Boolean).slice(0, 20),
      overflow: document.documentElement.scrollWidth > window.innerWidth + 2,
    };
  });
  console.log('dom:', JSON.stringify(dom, null, 1));
  await context.close();
}

{
  const { context, tab } = await open({ lang: 'en' });
  await tab.goto(base + '/admin/app/images', { waitUntil: 'domcontentloaded' });
  await tab.waitForSelector('[data-testid="images-filter"]', { timeout: 30000 });
  await tab.waitForTimeout(800);
  await take(tab, '06-images-en-desktop.png', { fullPage: true });
  await context.close();
}

await browser.close();
console.log('screenshots:', shots.join(', '));
console.log('out:', OUT);

await new Promise((resolve) => srv.server.close(resolve));
if (srv.store && typeof srv.store.close === 'function') await srv.store.close();
process.exit(0);
