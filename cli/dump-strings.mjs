import fs from 'node:fs';

const list = JSON.parse(fs.readFileSync('reports/strings.json', 'utf8'));

function split(text) {
  const m = text.match(/^(<a [^>]*>)([\s\S]*?)(<\/a>)(:[\s\S]*)$/);
  if (m) return { label: m[2], message: m[4].replace(/^:\s*/, '') };
  return { label: '', message: text };
}
function normalize(s) {
  const nums = [];
  const key = s.replace(/\d+/g, (d) => { nums.push(d); return '§' + nums.length; });
  return { key, nums };
}

const labels = new Set();
const messages = new Set();
for (const item of list) {
  const { label, message } = split(item.text);
  if (label) labels.add(label);
  messages.add(normalize(message).key);
}

console.log('=== LABELS (' + labels.size + ') ===');
for (const l of [...labels].sort()) console.log(l);
console.log('\n=== MESSAGES (' + messages.size + ') ===');
for (const m of [...messages].sort()) console.log(m);
