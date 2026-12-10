import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { Paper } = require('yoastseo');
const getResearcher = require('yoastseo/build/languageProcessing/getResearcher').default;
const LanguageProcessor = require('yoastseo/build/parse/language/LanguageProcessor').default;
const { build } = require('yoastseo/build/parse/build');
const engine = require('../engine/entry.js');

const file = 'E:/_youst_site_out/factories/abco-united-for-plastic-packaging/index.html';
const html = fs.readFileSync(file, 'utf8');
const contentHtml = engine.contentRoot(html);
const kw = (html.match(/<meta\s+[^>]*name=["']keywords["'][^>]*content=["']([^"']*)["']/i) || [, ''])[1].split(',')[0].trim();

for (const locale of ['en', 'ar']) {
  const paper = new Paper(contentHtml, { keyword: kw, title: 'x', textTitle: 'x', slug: 'x', permalink: 'x', locale });
  const Research = getResearcher(locale);
  const researcher = new Research(paper);
  let t = Date.now();
  const lp = new LanguageProcessor(researcher);
  const lpMs = Date.now() - t;
  t = Date.now();
  const tree = build(paper, lp);
  const buildMs = Date.now() - t;
  t = Date.now();
  const words = tree.findAll((n) => n.name === '#text');
  const findAllMs = Date.now() - t;
  console.log(locale, '| LanguageProcessor', lpMs + 'ms | build', buildMs + 'ms | findAll', findAllMs + 'ms | textNodes', words.length);
}
