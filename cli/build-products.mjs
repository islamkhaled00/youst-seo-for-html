#!/usr/bin/env node
/**
 * build-products.mjs — generate one page per product authored in the RankMadar panel.
 *
 * Source of truth: <site>/rankmadar-data/products.json  ({ "/factories/<slug>/": [ {id,name,title,desc,keyphrase,slug} ] })
 * Output:          <site>/products/<slug>/index.html  (site chrome reused from the company page)
 *                  + link injected into the company page product card
 *                  + <site>/sitemaps/products.xml and an entry in <site>/sitemap.xml
 *
 * Only products whose description has >= MIN_WORDS words are published (thin pages are skipped, not faked).
 *
 * Usage: node cli/build-products.mjs --site E:/_rankmadar_site_out [--dry-run] [--min-words 120] [--only /factories/x/]
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const argOf = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const SITE = path.resolve(argOf('--site', 'E:/_rankmadar_site_out'));
const DRY = args.includes('--dry-run');
const MIN_WORDS = Number(argOf('--min-words', '120'));
const ONLY = argOf('--only', '');

const AR2LAT = { ا: 'a', أ: 'a', إ: 'e', آ: 'aa', ب: 'b', ت: 't', ث: 'th', ج: 'g', ح: 'h', خ: 'kh', د: 'd', ذ: 'z', ر: 'r', ز: 'z', س: 's', ش: 'sh', ص: 's', ض: 'd', ط: 't', ظ: 'z', ع: 'a', غ: 'gh', ف: 'f', ق: 'q', ك: 'k', ل: 'l', م: 'm', ن: 'n', ه: 'h', و: 'w', ي: 'y', ى: 'a', ة: 'a', ء: '', ئ: 'e', ؤ: 'o', '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' };
function slugify(s, fallback) {
  const out = String(s || '').split('').map((ch) => AR2LAT[ch] !== undefined ? AR2LAT[ch] : ch).join('')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return out || fallback;
}
const words = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const stripTags = (s) => String(s || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

const prodsFile = path.join(SITE, 'rankmadar-data', 'products.json');
if (!fs.existsSync(prodsFile)) { console.error('no products.json at ' + prodsFile); process.exit(1); }
const DB = JSON.parse(fs.readFileSync(prodsFile, 'utf8'));

const report = { companies: 0, ready: 0, skipped: 0, written: 0, linked: 0, pages: [] };

function companyFile(url) {
  const rel = url.replace(/^\//, '').replace(/\/$/, '') + '/index.html';
  const abs = path.join(SITE, rel);
  return fs.existsSync(abs) ? abs : null;
}

function productHtml(companyHtml, companyUrl, rec, slug) {
  const companyName = (companyHtml.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '';
  const title = rec.title || (rec.name + ' — ' + stripTags(companyName));
  const descMeta = (rec.desc || '').replace(/\s+/g, ' ').slice(0, 156);
  const canonical = 'https://madeinegyptgate.com/products/' + slug + '/';
  const crumbs = '<nav class="sx-crumbs" aria-label="مسار التنقل"><ol>' +
    '<li><a href="/">الرئيسية</a></li><li><a href="/factories/">دليل المصانع</a></li>' +
    '<li><a href="' + esc(companyUrl) + '">' + esc(stripTags(companyName)) + '</a></li>' +
    '<li aria-current="page">' + esc(rec.name) + '</li></ol></nav>';
  const paragraphs = String(rec.desc || '').split(/\n{2,}/).map((p) => '<p>' + esc(p.trim()).replace(/\n/g, ' ') + '</p>').join('');
  const main = '<main id="main"><div class="wrap">' + crumbs +
    '<article class="card"><h1>' + esc(rec.name) + '</h1>' +
    '<p class="small">من ' + esc(stripTags(companyName)) + ' — <a href="' + esc(companyUrl) + '">ملف الشركة</a></p>' +
    paragraphs +
    '<div class="acts" style="margin-top:16px"><a class="btn btn-green" href="/rfq/new/?to=' + encodeURIComponent(companyUrl) + '&amp;t=company" rel="nofollow">اطلب عرض سعر</a>' +
    '<a class="btn btn-line" href="' + esc(companyUrl) + '">كل منتجات الشركة</a></div></article></div></main>';
  const ld = { '@context': 'https://schema.org', '@type': 'Product', name: rec.name, description: stripTags(rec.desc).slice(0, 500), brand: { '@type': 'Brand', name: stripTags(companyName) }, manufacturer: { '@type': 'Organization', name: stripTags(companyName) }, url: canonical };

  let html = companyHtml;
  // drop the company page's own structured data — the product page must not inherit it
  html = html.replace(/<script[^>]*type="application\/ld\+json"[^>]*>[\s\S]*?<\/script>/gi, '');
  html = html.replace(/<title>[\s\S]*?<\/title>/i, '<title>' + esc(title) + '</title>');
  html = html.replace(/<meta name="description"[^>]*>/i, '<meta name="description" content="' + esc(descMeta) + '">');
  html = html.replace(/<meta name="keywords"[^>]*>/i, '<meta name="keywords" content="' + esc(rec.name + (rec.keyphrase ? ', ' + rec.keyphrase : '')) + '">');
  html = html.replace(/<link rel="canonical"[^>]*>/i, '<link rel="canonical" href="' + canonical + '">');
  html = html.replace(/<meta name="robots"[^>]*>/i, '<meta name="robots" content="index, follow">');
  html = html.replace(/<meta property="og:title"[^>]*>/i, '<meta property="og:title" content="' + esc(title) + '">');
  html = html.replace(/<meta property="og:description"[^>]*>/i, '<meta property="og:description" content="' + esc(descMeta) + '">');
  html = html.replace(/<meta property="og:url"[^>]*>/i, '<meta property="og:url" content="' + canonical + '">');
  html = html.replace(/<meta property="og:type"[^>]*>/i, '<meta property="og:type" content="product">');
  const ldAll = [
    ld,
    { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'الرئيسية', item: 'https://madeinegyptgate.com/' },
      { '@type': 'ListItem', position: 2, name: 'دليل المصانع', item: 'https://madeinegyptgate.com/factories/' },
      { '@type': 'ListItem', position: 3, name: stripTags(companyName), item: 'https://madeinegyptgate.com' + companyUrl },
      { '@type': 'ListItem', position: 4, name: rec.name, item: canonical },
    ] },
  ];
  html = html.replace(/<\/head>/i, ldAll.map((o) => '<script type="application/ld+json">' + JSON.stringify(o) + '</script>').join('') + '</head>');
  if (/<main[^>]*>[\s\S]*?<\/main>/i.test(html)) html = html.replace(/<main[^>]*>[\s\S]*?<\/main>/i, main);
  else html = html.replace(/<\/body>/i, main + '</body>');
  return html;
}

function linkInCompany(companyHtml, rec, slug) {
  if (companyHtml.includes('href="/products/' + slug + '/"')) return { html: companyHtml, added: false };
  const needle = '<h3>' + rec.name + '</h3>';
  const i = companyHtml.indexOf(needle);
  if (i < 0) return { html: companyHtml, added: false };
  // the card's acts block starts after this h3; put the product link as the first action
  const acts = companyHtml.indexOf('<div class="acts">', i);
  if (acts < 0) return { html: companyHtml, added: false };
  const insert = '<a class="btn btn-sm btn-line" href="/products/' + slug + '/">تفاصيل المنتج</a>';
  return { html: companyHtml.slice(0, acts + 18) + insert + companyHtml.slice(acts + 18), added: true };
}

for (const [companyUrl, list] of Object.entries(DB)) {
  if (ONLY && companyUrl !== ONLY) continue;
  if (!Array.isArray(list) || !list.length) continue;
  const file = companyFile(companyUrl);
  if (!file) { console.warn('! company page missing: ' + companyUrl); continue; }
  report.companies++;
  let companyHtml = fs.readFileSync(file, 'utf8');
  const companySlug = companyUrl.replace(/^\/factories\//, '').replace(/\/$/, '');
  for (const rec of list) {
    const w = words(rec.desc);
    if (w < MIN_WORDS || !rec.name) { report.skipped++; continue; }
    report.ready++;
    const slug = rec.slug || slugify(rec.name, 'p' + companySlug.slice(0, 12));
    const dir = path.join(SITE, 'products', slug);
    const out = path.join(dir, 'index.html');
    const html = productHtml(companyHtml, companyUrl, rec, slug);
    if (!DRY) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(out, html);
      const l = linkInCompany(companyHtml, rec, slug);
      if (l.added) { companyHtml = l.html; report.linked++; }
    }
    report.written++;
    report.pages.push('/products/' + slug + '/');
  }
  if (!DRY && report.linked) fs.writeFileSync(file, companyHtml);
}

// sitemap: products.xml + index entry
if (!DRY && report.pages.length) {
  const today = new Date().toISOString().slice(0, 10);
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    report.pages.map((u) => '  <url><loc>https://madeinegyptgate.com' + u + '</loc><lastmod>' + today + '</lastmod></url>').join('\n') +
    '\n</urlset>\n';
  fs.mkdirSync(path.join(SITE, 'sitemaps'), { recursive: true });
  fs.writeFileSync(path.join(SITE, 'sitemaps', 'products.xml'), xml);
  const idx = path.join(SITE, 'sitemap.xml');
  if (fs.existsSync(idx)) {
    let s = fs.readFileSync(idx, 'utf8');
    if (!s.includes('sitemaps/products.xml')) {
      s = s.replace(/<\/sitemapindex>/i, '  <sitemap><loc>https://madeinegyptgate.com/sitemaps/products.xml</loc><lastmod>' + today + '</lastmod></sitemap>\n</sitemapindex>');
      fs.writeFileSync(idx, s);
    }
  }
}

console.log('companies: ' + report.companies + ' · ready: ' + report.ready + ' · written: ' + report.written + ' · skipped(<' + MIN_WORDS + ' words): ' + report.skipped + ' · cards linked: ' + report.linked + (DRY ? '  [dry-run]' : ''));
for (const p of report.pages.slice(0, 10)) console.log('  ' + p);
if (report.pages.length > 10) console.log('  … ' + (report.pages.length - 10) + ' more');
