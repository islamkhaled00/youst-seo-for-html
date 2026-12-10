import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { Paper, ContentAssessor, SeoAssessor } = require('yoastseo');
const getResearcher = require('yoastseo/build/languageProcessing/getResearcher').default;
const A = require('yoastseo/build/scoring/assessments');
const RelatedKeywordAssessor = require('yoastseo/build/scoring/assessors/relatedKeywordAssessor').default;
const scoreToRating = require('yoastseo/build/scoring/interpreters/scoreToRating').default;
const engine = require('../engine/entry.js');

const file = process.argv[2] || 'E:/_youst_site_out/en/factories/abco-united-for-plastic-packaging/index.html';
const html = fs.readFileSync(file, 'utf8');
const kw = (html.match(/<meta\s+[^>]*name=["']keywords["'][^>]*content=["']([^"']*)["']/i) || [, ''])[1].split(',')[0].trim();
console.log('file:', file.split('/').slice(-3).join('/'), '| kw:', kw, '| locale en');

const content = engine.contentRoot(html);
const paper = new Paper(content, {
  keyword: kw, synonyms: '', title: engine.pickMeta(html).title, textTitle: kw,
  slug: 'x', permalink: 'https://example.test/x/', locale: 'en',
});
const Research = getResearcher('en');
const researcher = new Research(paper);

const read = new ContentAssessor(researcher);
read.addAssessment('wordComplexity', new A.readability.WordComplexityAssessment());
read.addAssessment('textAlignment', new A.readability.TextAlignmentAssessment());
read.assess(paper);
for (const r of read.results) {
  console.log([r.getIdentifier(), r.getScore(), scoreToRating(r.getScore()), (r.getText() || '(no text)').replace(/<[^>]+>/g, '').slice(0, 90)].join(' | '));
}

// related keyphrase analysis (Premium "Add related keyphrase")
const relPaper = new Paper(content, {
  keyword: 'plastic packaging', synonyms: '', title: engine.pickMeta(html).title, textTitle: kw,
  slug: 'x', permalink: 'https://example.test/x/', locale: 'en',
});
const relResearcher = new Research(relPaper);
const rel = new RelatedKeywordAssessor(relResearcher);
rel.assess(relPaper);
console.log('\n-- related keyphrase "plastic packaging" --');
for (const r of rel.results) {
  console.log([r.getIdentifier(), r.getScore(), scoreToRating(r.getScore()), (r.getText() || '').replace(/<[^>]+>/g, '').slice(0, 80)].join(' | '));
}
console.log('related overall:', rel.calculateOverallScore());
