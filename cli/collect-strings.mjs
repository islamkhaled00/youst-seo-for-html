import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(import.meta.url);
const engine = require('../engine/entry.js');

const root = process.env.YOUST_SITE || 'E:/_youst_site_out';
const dirs = ['factories', 'en/factories', 'news', 'tenders', 'projects', 'offers'];
const perDir = Number(process.argv[2] || 12);

const strings = new Map();
let pages = 0;

/** When no built site is available (CI), use deterministic fixture pages. */
function fixtures() {
  // Deterministic pages with deliberately varied shape, so the message texts vary
  // (scores, counts, missing parts) and the corpus is representative.
  const out = [];
  for (let i = 1; i <= 40; i++) {
    const paras = 1 + (i % 5);
    const h2 = i % 3 === 0 ? '' : '<h2>المنتجات</h2>';
    const img = i % 4 === 0 ? '<img src="/x.png">' : '<img src="/x.png" alt="عبوة بلاستيكية">';
    const links = '<a href="/factories/a/">مصنع آخر</a>'.repeat(i % 3);
    const kw = 'عبوات بلاستيكية';
    const body = Array.from({ length: paras }, (_, k) =>
      `<p>تنتج الشركة ${kw || 'منتجات'} في برج العرب وتصدّر للمصانع المصرية والعربية، وتعمل في التعبئة والتغليف منذ ${2000 + i} وتوظف ${20 + i} عاملاً ${'في خطوط الإنتاج '.repeat(k % 3)}.</p>`).join('');
    out.push({
      locale: 'ar', kw,
      html: `<!DOCTYPE html><html lang="ar" dir="rtl"><head><title>مصنع ${i} | منصة صنع في مصر</title>
<meta name="description" content="${kw} في مصنع ${i} — تعبئة وتغليف للتصدير ${i}.">
<link rel="canonical" href="https://example.test/factories/${i}/"></head>
<body><main><h1>مصنع ${i}</h1>${h2}${body}${img}${links}</main></body></html>`,
    });
  }
  for (let i = 1; i <= 8; i++) {
    out.push({
      locale: 'en', kw: 'plastic packaging',
      html: `<!DOCTYPE html><html lang="en"><head><title>Factory ${i} | Made in Egypt</title>
<meta name="description" content="Factory ${i} manufactures PET bottles and caps for beverage companies in Egypt."></head>
<body><main><h1>Factory ${i}</h1><p>We produce ${i * 100} bottles per hour and export to ${i} countries.</p>${i % 2 ? '<h2>Products</h2><p>Bottles, caps, preforms.</p>' : ''}</main></body></html>`,
    });
  }
  return out;
}

const useFixtures = !fs.existsSync(root);
if (useFixtures) {
  for (const f of fixtures()) {
    let res;
    try { res = engine.analyze(f.html, { keyword: f.kw, locale: f.locale }, { premium: true }); } catch { continue; }
    pages++;
    for (const r of res.seo.concat(res.readability)) {
      if (!r.text) continue;
      const key = r.id + '\u0000' + r.text;
      const prev = strings.get(key) || { id: r.id, text: r.text, count: 0, locale: f.locale };
      prev.count++;
      strings.set(key, prev);
    }
  }
}

for (const d of useFixtures ? [] : dirs) {
  const base = path.join(root, d);
  if (!fs.existsSync(base)) continue;
  const subs = fs.readdirSync(base).slice(0, perDir);
  for (const sub of subs) {
    const file = path.join(base, sub, 'index.html');
    if (!fs.existsSync(file)) continue;
    const html = fs.readFileSync(file, 'utf8');
    const kw = engine.pickMeta(html).keywords.split(',')[0].trim();
    const locale = d.startsWith('en') ? 'en' : 'ar';
    let res;
    try { res = engine.analyze(html, { keyword: kw, locale }, { premium: true }); } catch (e) { continue; }
    pages++;
    for (const r of res.seo.concat(res.readability)) {
      if (!r.text) continue;
      const key = r.id + '\u0000' + r.text;
      const prev = strings.get(key) || { id: r.id, text: r.text, count: 0, locale };
      prev.count++;
      strings.set(key, prev);
    }
  }
}

const list = [...strings.values()].sort((a, b) => b.count - a.count);
const meta = { source: useFixtures ? 'fixtures' : 'site', pages, strings: list.length };
const out = path.join('reports', 'strings.json');
fs.mkdirSync('reports', { recursive: true });
fs.writeFileSync(out, JSON.stringify({ meta, strings: list }, null, 1));

console.log('source:', useFixtures ? 'fixtures (no built site)' : root);
console.log('pages analysed:', pages, '| unique strings:', list.length);
const byId = {};
for (const s of list) byId[s.id] = (byId[s.id] || 0) + 1;
console.log('ids covered:', Object.keys(byId).length);
console.log(JSON.stringify(byId, null, 0).slice(0, 900));
console.log('\n-- top 25 --');
for (const s of list.slice(0, 25)) console.log(String(s.count).padStart(4) + '  ' + s.id + ' :: ' + s.text.replace(/<[^>]+>/g, '').slice(0, 110));
