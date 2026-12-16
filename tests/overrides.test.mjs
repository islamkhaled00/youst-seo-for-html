/**
 * Overrides pipeline test on a disposable copy of real pages:
 * add → list → apply --dry-run → apply → second apply is a no-op, and unrelated pages stay byte-identical.
 *
 *   node tests/overrides.test.mjs
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const source = 'E:/_rankmadar_site_out';
const work = path.join(root, 'reports', '_ovr');
const site = path.join(work, 'site');
const overrides = path.join(work, 'seo-overrides.json');

let pass = 0;
const fails = [];
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name + (extra ? ' — ' + extra : '')); }
  else { fails.push(name); console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
};

if (!fs.existsSync(source)) { console.log('skip: ' + source + ' missing'); process.exit(0); }

const pages = ['factories/2m-electric/index.html', 'factories/abc-egypt/index.html', 'factories/abco-united-for-plastic-packaging/index.html'];
fs.rmSync(work, { recursive: true, force: true });
for (const rel of pages) {
  const dst = path.join(site, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(path.join(source, rel), dst);
}

const run = (args) => {
  const r = spawnSync(process.execPath, [path.join(root, 'cli', 'overrides.mjs')].concat(args), { encoding: 'utf8' });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
};

const before = Object.fromEntries(pages.map((rel) => [rel, fs.readFileSync(path.join(site, rel), 'utf8')]));

console.log('\n[1] add an override for one page');
const add = run(['add', '--site', site, '--overrides', overrides, '--page', pages[0],
  '--title', 'تو إم إلكتريك — كابلات وأسلاك | صنع في مصر',
  '--description', 'تو إم إلكتريك: مصنع كابلات وأسلاك كهربائية في مصر. المنتجات والقطاع وطلب عرض سعر مباشر.']);
ok('add exits 0', add.code === 0, add.out.trim().split('\n')[0]);
ok('overrides file written', fs.existsSync(overrides));
const data = JSON.parse(fs.readFileSync(overrides, 'utf8'));
ok('keyed by URL path', Object.keys(data.pages)[0] === '/factories/2m-electric/', Object.keys(data.pages)[0]);

console.log('\n[2] list');
const list = run(['list', '--overrides', overrides]);
ok('list shows the page', list.out.includes('/factories/2m-electric/'));
ok('list shows the title', list.out.includes('كابلات وأسلاك'));

console.log('\n[3] dry run changes nothing');
const dry = run(['apply', '--site', site, '--overrides', overrides, '--dry-run']);
ok('dry run exits 0', dry.code === 0);
ok('dry run reports the page',
  dry.out.includes('would  :') && dry.out.includes('factories/2m-electric/index.html'), dry.out.trim().split('\n')[0]);
ok('files untouched after dry run', fs.readFileSync(path.join(site, pages[0]), 'utf8') === before[pages[0]]);

console.log('\n[4] apply writes only the head and keeps a backup');
const apply = run(['apply', '--site', site, '--overrides', overrides]);
ok('apply exits 0', apply.code === 0);
const after = fs.readFileSync(path.join(site, pages[0]), 'utf8');
ok('title replaced', after.includes('<title>تو إم إلكتريك — كابلات وأسلاك | صنع في مصر</title>'));
ok('description replaced', /name="description" content="تو إم إلكتريك: مصنع كابلات/.test(after));
ok('backup created', fs.existsSync(path.join(site, pages[0] + '.bak')));
ok('backup holds the old bytes', fs.readFileSync(path.join(site, pages[0] + '.bak'), 'utf8') === before[pages[0]]);
const bodyOf = (s) => s.slice(s.indexOf('<body'));
ok('body byte-identical', bodyOf(after) === bodyOf(before[pages[0]]));

console.log('\n[5] other pages untouched');
ok('second page identical', fs.readFileSync(path.join(site, pages[1]), 'utf8') === before[pages[1]]);
ok('third page identical', fs.readFileSync(path.join(site, pages[2]), 'utf8') === before[pages[2]]);

console.log('\n[6] second apply is a no-op');
const again = run(['apply', '--site', site, '--overrides', overrides]);
ok('reports unchanged', again.out.includes('unchanged: 1'), again.out.trim().split('\n').pop());
ok('file still identical', fs.readFileSync(path.join(site, pages[0]), 'utf8') === after);

console.log('\n' + (fails.length ? 'FAILED ' + fails.length + ' / ' + (pass + fails.length) : 'ALL ' + pass + ' CHECKS PASSED'));
process.exit(fails.length ? 1 : 0);
