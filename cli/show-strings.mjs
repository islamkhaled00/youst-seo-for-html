import fs from 'node:fs';
const list = JSON.parse(fs.readFileSync('reports/strings.json', 'utf8'));
const wanted = ['subheadingsTooLong', 'sentenceBeginnings', 'passiveVoice', 'altTextLength'];
for (const item of list) {
  if (wanted.indexOf(item.id) === -1) continue;
  console.log('[' + item.id + '] ' + item.text);
}
