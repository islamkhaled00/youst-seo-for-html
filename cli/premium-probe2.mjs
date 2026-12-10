import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { Paper } = require('yoastseo');
const getResearcher = require('yoastseo/build/languageProcessing/getResearcher').default;
const wordComplexityResearch = require('yoastseo/build/languageProcessing/researches/wordComplexity').default;
const centerAligned = require('yoastseo/build/languageProcessing/researches/getLongCenterAlignedTexts').default;
const cfg = require('yoastseo/build/helpers/getWordComplexityConfig').default;

const paper = new Paper('<p>Hello world, an example sentence about industrial packaging equipment.</p>', {
  keyword: 'packaging', title: 'T', textTitle: 'T', slug: 's', permalink: 'https://x.test/s/', locale: 'en',
});
const R = getResearcher('en');
const r = new R(paper);
console.log('before: wordComplexity research?', r.hasResearch('wordComplexity'), '| center?', r.hasResearch('getLongCenterAlignedTexts'));
r.addConfig('wordComplexity', cfg('en'));
r.addResearch('wordComplexity', wordComplexityResearch);
r.addResearch('getLongCenterAlignedTexts', centerAligned);
console.log('after :', r.hasResearch('wordComplexity'), r.hasResearch('getLongCenterAlignedTexts'));
try {
  const v = r.getResearch('wordComplexity');
  console.log('wordComplexity result keys:', Object.keys(v || {}).slice(0, 5), 'complex count:', (v && v.length) || 0);
} catch (e) { console.log('wordComplexity THREW:', e.message); }
try {
  const c = r.getResearch('getLongCenterAlignedTexts');
  console.log('center aligned:', JSON.stringify(c).slice(0, 120));
} catch (e) { console.log('center THREW:', e.message); }

// what does hasResearch look at?
console.log('own keys:', Object.getOwnPropertyNames(r).filter(k => k.startsWith('_')).join(','));
