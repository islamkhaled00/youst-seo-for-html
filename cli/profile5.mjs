import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { Paper } = require('yoastseo');
const getResearcher = require('yoastseo/build/languageProcessing/getResearcher').default;
const LanguageProcessor = require('yoastseo/build/parse/language/LanguageProcessor').default;
const { build } = require('yoastseo/build/parse/build');
const getSentencesFromTree = require('yoastseo/build/languageProcessing/helpers/sentence/getSentencesFromTree').default;
const matchWordFormsWithSentence = require('yoastseo/build/languageProcessing/helpers/match/matchWordFormsWithSentence').default;
const engine = require('../engine/entry.js');

const file = 'E:/_youst_site_out/factories/abco-united-for-plastic-packaging/index.html';
const html = fs.readFileSync(file, 'utf8');
const contentHtml = engine.contentRoot(html);
const kw = (html.match(/<meta\s+[^>]*name=["']keywords["'][^>]*content=["']([^"']*)["']/i) || [, ''])[1].split(',')[0].trim();

const paper = new Paper(contentHtml, { keyword: kw, title: 'x', textTitle: 'x', slug: 'x', permalink: 'x', locale: 'ar' });
const Research = getResearcher('ar');
const researcher = new Research(paper);
const lp = new LanguageProcessor(researcher);
paper.setTree(build(paper, lp));

let t = Date.now();
const morph = researcher.getResearch('morphology');
console.log('morphology research', Date.now() - t, 'ms');
console.log('keyphraseForms:', JSON.stringify(morph.keyphraseForms).slice(0, 300));
console.log('forms per word:', morph.keyphraseForms.map((w) => w.length));

t = Date.now();
const sentences = getSentencesFromTree(paper.getTree());
console.log('sentences', Date.now() - t, 'ms count=', sentences.length);
console.log('first sentence:', JSON.stringify(sentences[0]).slice(0, 200));

const forms = morph.keyphraseForms[0] || [];
t = Date.now();
const r1 = matchWordFormsWithSentence(sentences[0], forms, 'ar', undefined, false, undefined);
console.log('one sentence × first word forms', Date.now() - t, 'ms', JSON.stringify(r1).slice(0, 120));

t = Date.now();
let count = 0;
for (const s of sentences) count += matchWordFormsWithSentence(s, forms, 'ar', undefined, false, undefined).count;
console.log('all sentences × first word forms', Date.now() - t, 'ms total count=', count);
