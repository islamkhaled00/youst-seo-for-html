import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(import.meta.url);
const engine = require('../engine/entry.js');

const dirs = fs.readdirSync('E:/_youst_site_out/factories').slice(0, 6);
for (const d of dirs) {
  const file = path.join('E:/_youst_site_out/factories', d, 'index.html');
  if (!fs.existsSync(file)) continue;
  const html = fs.readFileSync(file, 'utf8');
  const kw = (html.match(/<meta\s+[^>]*name=["']keywords["'][^>]*content=["']([^"']*)["']/i) || [, ''])[1].split(',')[0].trim();
  const t0 = Date.now();
  const r = engine.analyze(html, { keyword: kw, locale: 'ar' }, { premium: false });
  const ms = Date.now() - t0;
  console.log(String(ms).padStart(6) + 'ms  ' + d.padEnd(34) + ' bytes=' + String(html.length).padStart(7) +
    ' words=' + String(r.content.words).padStart(5) + ' kw="' + kw + '" seo=' + r.scores.seo);
}
