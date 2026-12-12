/**
 * Arabic coverage test — every message the engine actually produced on real pages must translate.
 * Misses are printed so the glossary can be extended. Also proves hrefs and numbers survive.
 *
 *   node tests/i18n.test.mjs
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const require = createRequire(import.meta.url);
const { translateText, coverage } = require('../engine/i18n.js');

let pass = 0;
const fails = [];
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fails.push(name + (extra ? ' → ' + extra : '')); console.log('  FAIL ' + name + (extra ? ' → ' + extra : '')); }
};

console.log('\n[1] every real string has a rule');
// the corpus is a generated artifact (reports/ is gitignored) → generate it on demand
if (!fs.existsSync('reports/strings.json')) {
  execFileSync(process.execPath, ['cli/collect-strings.mjs'], { stdio: 'inherit' });
}
const raw = JSON.parse(fs.readFileSync('reports/strings.json', 'utf8'));
const corpus = Array.isArray(raw) ? raw : raw.strings;
const corpusMeta = Array.isArray(raw) ? { source: 'site' } : raw.meta;
if (corpusMeta.source === 'fixtures') {
  console.log('SKIPPED — translation coverage needs the real built site (YOUST_SITE).');
  console.log('         corpus source: fixtures · ' + corpus.length + ' strings');
  console.log('         run locally:  node cli/collect-strings.mjs && node tests/i18n.test.mjs');
  process.exit(0);
}
const texts = corpus.map((c) => c.text);
const missed = coverage(texts, 'ar');
// a fixture corpus is small by nature; the guard only has to prove it is not empty
const minStrings = corpusMeta.source === 'fixtures' ? 20 : 100;
ok('corpus size', texts.length > minStrings, texts.length + ' strings · source ' + corpusMeta.source);
ok('no message left untranslated', missed.length === 0, missed.length + ' missed');
if (missed.length) {
  console.log('\n-- missing (add rules in engine/i18n/ar.js) --');
  for (const m of missed.slice(0, 40)) console.log('  ' + m.replace(/<[^>]+>/g, '').slice(0, 130));
}

console.log('\n[2] hrefs and numbers survive');
const t1 = translateText("<a href='https://yoa.st/33v' target='_blank'>Keyphrase density</a>: The keyphrase was found 4 times. This is great!", 'ar');
ok('href kept', t1.includes("href='https://yoa.st/33v'"), t1);
ok('number kept', t1.includes('4'), t1);
ok('label translated', t1.includes('كثافة العبارة'), t1);
ok('message translated', t1.includes('وُجدت العبارة'), t1);

const t2 = translateText("<a href='https://yoa.st/34d' target='_blank'>Meta description length</a>: The meta description is too short (under 120 characters). Up to 156 characters are available. <a href='https://yoa.st/34e' target='_blank'>Use the space</a>!", 'ar');
ok('two numbers kept', t2.includes('120') && t2.includes('156'), t2);
ok('second link kept', t2.includes("href='https://yoa.st/34e'"), t2);
ok('no english left in message', !/Use the space/.test(t2), t2);

console.log('\n[3] unknown text falls back to the engine text, not to nothing');
const unknown = "<a href='#' >Keyphrase density</a>: A message nobody has seen before.";
const t3 = translateText(unknown, 'ar');
ok('label still translated', t3.includes('كثافة العبارة'), t3);
ok('unknown message kept verbatim', t3.includes('A message nobody has seen before.'), t3);

console.log('\n[4] english mode is untouched');
const t4 = translateText(unknown, 'en');
ok('en returns input', t4 === unknown);

console.log('\n[5] no latin letters leak into translated sentences');
const latinHeavy = texts
  .map((t) => translateText(t, 'ar'))
  .filter((t) => {
    const msg = String(t).split('</a>:')[1] || '';
    const stripped = msg.replace(/«[^»]*»/g, ' ').replace(/<[^>]+>/g, '');
    const latin = (stripped.match(/[A-Za-z]{3,}/g) || []).filter((w) => !/^(https?|SEO|H\d|nofollow|Yoa|st)$/i.test(w));
    return latin.length > 0;
  });
ok('no English sentence leaks', latinHeavy.length === 0, latinHeavy.length + ' leaks: ' + latinHeavy.slice(0, 2).join(' || ').slice(0, 200));

console.log('\n' + (fails.length ? 'FAILED ' + fails.length + ' / ' + (pass + fails.length) : 'ALL ' + pass + ' CHECKS PASSED'));
if (fails.length) process.exit(1);
