import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(import.meta.url);
const engine = require('../engine/entry.js');

const root = 'E:/_youst_site_out';
const dirs = ['factories', 'en/factories', 'news', 'tenders', 'projects', 'offers'];
const perDir = Number(process.argv[2] || 12);

const strings = new Map();
let pages = 0;

for (const d of dirs) {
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
const out = path.join('reports', 'strings.json');
fs.writeFileSync(out, JSON.stringify(list, null, 1));

console.log('pages analysed:', pages, '| unique strings:', list.length);
const byId = {};
for (const s of list) byId[s.id] = (byId[s.id] || 0) + 1;
console.log('ids covered:', Object.keys(byId).length);
console.log(JSON.stringify(byId, null, 0).slice(0, 900));
console.log('\n-- top 25 --');
for (const s of list.slice(0, 25)) console.log(String(s.count).padStart(4) + '  ' + s.id + ' :: ' + s.text.replace(/<[^>]+>/g, '').slice(0, 110));
