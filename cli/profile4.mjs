import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { Paper, SeoAssessor, ContentAssessor } = require('yoastseo');
const getResearcher = require('yoastseo/build/languageProcessing/getResearcher').default;
const LanguageProcessor = require('yoastseo/build/parse/language/LanguageProcessor').default;
const { build } = require('yoastseo/build/parse/build');
const engine = require('../engine/entry.js');

const file = 'E:/_youst_site_out/factories/abco-united-for-plastic-packaging/index.html';
const html = fs.readFileSync(file, 'utf8');
const contentHtml = engine.contentRoot(html);
const kw = (html.match(/<meta\s+[^>]*name=["']keywords["'][^>]*content=["']([^"']*)["']/i) || [, ''])[1].split(',')[0].trim();

function makePaper() {
  return new Paper(contentHtml, { keyword: kw, title: 'x', textTitle: 'x', slug: 'x', permalink: 'x', locale: 'ar' });
}

// 1) setPaper / build / isApplicable costs
let paper = makePaper();
let Research = getResearcher('ar');
let researcher = new Research(paper);
let t = Date.now();
researcher.setPaper(paper);
console.log('setPaper        ', Date.now() - t, 'ms');

t = Date.now();
const lp = new LanguageProcessor(researcher);
console.log('LanguageProcessor', Date.now() - t, 'ms');

t = Date.now();
paper.setTree(build(paper, lp));
console.log('build+setTree   ', Date.now() - t, 'ms');

const seo = new SeoAssessor(researcher);
t = Date.now();
const available = seo.getAvailableAssessments();
console.log('getAvailable    ', Date.now() - t, 'ms  count=' + available.length);

t = Date.now();
const applicable = available.filter((a) => seo.isApplicable(a, paper, researcher));
console.log('isApplicable    ', Date.now() - t, 'ms  applicable=' + applicable.length);

console.log('\nper-assessment (tree already built):');
const rows = [];
for (const a of applicable) {
  const s = Date.now();
  const r = seo.executeAssessment(paper, researcher, a);
  rows.push([Date.now() - s, a.identifier, r.getScore()]);
}
rows.sort((x, y) => y[0] - x[0]);
for (const [ms, id, score] of rows) console.log(String(ms).padStart(6) + 'ms  ' + id.padEnd(30) + 'score=' + score);

console.log('\nnow: fresh paper, single assess() call');
paper = makePaper();
Research = getResearcher('ar');
researcher = new Research(paper);
const seo2 = new SeoAssessor(researcher);
t = Date.now();
seo2.assess(paper);
console.log('assess()        ', Date.now() - t, 'ms');
