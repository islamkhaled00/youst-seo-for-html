#!/usr/bin/env node
/**
 * Seed a demo store for the editor acceptance run (JSON store, no identity).
 *   node tests/helpers/demo-seed.mjs --store <dir> --website <wid> --base <url>
 */
import path from 'node:path';
import { openStore } from '@rankmadar/store';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const dir = opt('store');
const site = opt('website');
const base = opt('base', 'https://demo.test');
if (!dir || !site) { console.error('usage: demo-seed --store <dir> --website <wid> [--base url]'); process.exit(2); }

const store = await openStore(path.resolve(dir));
const AR = '<h1>عبوات بلاستيك معتمدة</h1><p>مصنع ألفا للبلاستيك ينتج عبوات PET معتمدة للصناعات الغذائية، ويورّد العبوات لعدة دول عربية بجودة ثابتة وشهادات معتمدة.</p>'
  + '<h2>المواصفات</h2><p>العبوات مقاومة للصدمات ومصنوعة من مواد معاد تدويرها، وتتوفر بأحجام متعددة تناسب خطوط التعبئة المختلفة، مع دعم فني بعد البيع.</p>';
const EN = '<h1>Certified PET bottles</h1><p>Alfa Plastics produces certified PET bottles for the food industry and supplies several markets with a consistent grade and full traceability.</p>'
  + '<h2>Specifications</h2><p>Impact resistant, made from recycled resin, available in several sizes for different filling lines, with after-sales support.</p>';

await store.put({ id: 'page_home', websiteId: site, url: '/', title: 'مصنع ألفا للبلاستيك — عبوات PET معتمدة', description: 'عبوات بلاستيك معتمدة من مصنع ألفا، تصنيع محلي وتوريد سريع.', keyphrase: 'عبوات بلاستيك', content: AR }, { actor: 'demo' });
await store.put({ id: 'page_products', websiteId: site, url: '/products', title: 'Products — certified PET bottles', description: 'Certified PET bottles for the food industry.', keyphrase: 'PET bottles', content: EN }, { actor: 'demo' });
if (store.close) await store.close();
console.log(JSON.stringify({ seeded: 2, store: path.resolve(dir), website: site, base }));
