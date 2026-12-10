import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { Paper, SeoAssessor, ContentAssessor } = require('yoastseo');
const getResearcher = require('yoastseo/build/languageProcessing/getResearcher').default;
const engine = require('../engine/entry.js');

const file = 'E:/_youst_site_out/factories/abco-united-for-plastic-packaging/index.html';
const html = fs.readFileSync(file, 'utf8');
const kw = (html.match(/<meta\s+[^>]*name=["']keywords["'][^>]*content=["']([^"']*)["']/i) || [, ''])[1].split(',')[0].trim();

const contentHtml = engine.contentRoot(html);
const title = engine.pickMeta(html).title;
const paper = new Paper(contentHtml, { keyword: kw, title, textTitle: kw, slug: 'x', permalink: 'x', locale: 'ar' });
const Research = getResearcher('ar');
const researcher = new Research(paper);

// build the tree once, like assess() does
const t0 = Date.now();
const seo = new SeoAssessor(researcher);
const content = new ContentAssessor(researcher);
seo.assess(paper);
console.log('seo.assess total', Date.now() - t0, 'ms');

const paper2 = new Paper(contentHtml, { keyword: kw, title, textTitle: kw, slug: 'x', permalink: 'x', locale: 'ar' });
const researcher2 = new Research(paper2);
const seoTimer = new SeoAssessor(researcher2);
const timings = [];
for (const a of seoTimer.getAvailableAssessments()) {
  const s = process.hrtime.bigint();
  try { seoTimer.executeAssessment(paper2, researcher2, a); } catch (e) { /* ignore */ }
  timings.push([Number(process.hrtime.bigint() - s) / 1e6, a.identifier]);
}
timings.sort((x, y) => y[0] - x[0]);
console.log('\nSEO assessments by cost:');
for (const [ms, id] of timings) console.log(String(Math.round(ms)).padStart(6) + 'ms  ' + id);

const contentTimer = new ContentAssessor(researcher2);
const ctimings = [];
for (const a of contentTimer.getAvailableAssessments()) {
  const s = process.hrtime.bigint();
  try { contentTimer.executeAssessment(paper2, researcher2, a); } catch (e) { /* ignore */ }
  ctimings.push([Number(process.hrtime.bigint() - s) / 1e6, a.identifier]);
}
ctimings.sort((x, y) => y[0] - x[0]);
console.log('\nREADABILITY assessments by cost:');
for (const [ms, id] of ctimings) console.log(String(Math.round(ms)).padStart(6) + 'ms  ' + id);
