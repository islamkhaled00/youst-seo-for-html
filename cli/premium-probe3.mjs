import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const engine = require('../engine/entry.js');

const en = 'E:/_youst_site_out/en/factories/abco-united-for-plastic-packaging/index.html';
const ar = 'E:/_youst_site_out/factories/abco-united-for-plastic-packaging/index.html';

for (const [file, locale] of [[en, 'en'], [ar, 'ar']]) {
  const html = fs.readFileSync(file, 'utf8');
  const kw = engine.pickMeta(html).keywords.split(',')[0].trim();
  const res = engine.analyze(html, {
    keyword: kw,
    locale,
    relatedKeyphrases: locale === 'en' ? ['plastic packaging', 'injection moulding'] : ['عبوات بلاستيكية'],
  }, { premium: true });
  console.log('---', locale, '| kw:', kw);
  console.log('premium flags:', JSON.stringify(res.premium));
  console.log('seo score:', res.scores.seo, '| readability:', res.scores.readability, '| engine:', res.scores.seoEngine);
  for (const r of res.readability) if (['wordComplexity', 'textAlignment'].includes(r.id)) console.log('  ', r.id, r.score, r.rating, (r.text || '(no text)').replace(/<[^>]+>/g, '').slice(0, 70));
  for (const rel of res.related) console.log('  related "' + rel.keyword + '" → score', rel.score, '| checks', rel.results.length);
  console.log('notes:', res.notes.join(' | ').slice(0, 200));
}
