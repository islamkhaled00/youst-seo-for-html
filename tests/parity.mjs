/**
 * Parity test for the performance shims: the memoised engine must produce byte-identical
 * results to the unshimmed engine. Runs the same pages in two child processes.
 *
 *   node tests/parity.mjs
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

const PAGES = [
  'E:/_youst_site_out/factories/abco-united-for-plastic-packaging/index.html',
  'E:/_youst_site_out/factories/2m-electric/index.html',
  'E:/_youst_site_out/market/index.html',
].filter((p) => fs.existsSync(p));

const INLINE = '<h1>مصانع الكابلات في مصر</h1>' +
  '<p>تضم مصر عدداً كبيراً من مصانع الكابلات التي تخدم مشروعات الكهرباء والبنية التحتية. وتبلغ الطاقة الإنتاجية لهذه المصانع أضعاف الاستهلاك المحلي.</p>' +
  '<h2>أسواق التصدير</h2><p>ومع ذلك فإن كثيراً من هذه المصانع تصدّر منتجاتها إلى أسواق الخليج وأفريقيا. كما أن المصانع المصرية تلتزم بمعايير الجودة العالمية.</p>' +
  '<img src="a.jpg" alt="كابل كهربائي"><p><a href="https://example.org">معايير</a></p>';

if (process.argv[2] === '--dump') {
  process.env.YOUST_DUMP = '1';
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const engine = require('../engine/entry.js');
  const out = [];
  out.push({ file: 'inline', result: engine.analyze(INLINE, { keyword: 'مصانع الكابلات', title: 'مصانع الكابلات', slug: 'k', permalink: 'k', locale: 'ar' }, { premium: true }) });
  for (const p of PAGES) {
    const html = fs.readFileSync(p, 'utf8');
    const kw = (html.match(/<meta\s+[^>]*name=["']keywords["'][^>]*content=["']([^"']*)["']/i) || [, ''])[1].split(',')[0].trim();
    out.push({ file: p, result: engine.analyze(html, { keyword: kw, locale: 'ar' }, { premium: true }) });
  }
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
}

function dump(noPerf) {
  const env = { ...process.env };
  if (noPerf) env.YOUST_NO_PERF = '1'; else delete env.YOUST_NO_PERF;
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--dump'], { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) { console.error(r.stderr || r.stdout); process.exit(1); }
  return JSON.parse(r.stdout);
}

const withShim = dump(false);
const without = dump(true);

let diffs = 0;
for (let i = 0; i < Math.max(withShim.length, without.length); i++) {
  const a = JSON.stringify(withShim[i]);
  const b = JSON.stringify(without[i]);
  if (a !== b) {
    diffs++;
    console.log('DIFF in ' + (withShim[i] && withShim[i].file));
    const sa = withShim[i].result.seo, sb = without[i].result.seo;
    for (let j = 0; j < sa.length; j++) {
      if (JSON.stringify(sa[j]) !== JSON.stringify(sb[j])) {
        console.log('  ' + sa[j].id);
        console.log('    shim:  ' + sa[j].score + ' ' + sa[j].text);
        console.log('    plain: ' + sb[j].score + ' ' + sb[j].text);
      }
    }
    if (withShim[i].result.scores.seo !== without[i].result.scores.seo) {
      console.log('  score ' + withShim[i].result.scores.seo + ' vs ' + without[i].result.scores.seo);
    }
  }
}

console.log(diffs ? '\nPARITY FAILED (' + diffs + ' page(s) differ)' : '\nPARITY OK — ' + withShim.length + ' page(s) identical with and without the shim');
process.exit(diffs ? 1 : 0);
