import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { processPage, fillTemplate } = require('../server/bulk.js');
const { buildSchema, applySchema, removeSchema } = require('../engine/schema.js');
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('✓', name); };

const site = { url: 'https://example.com/', name: 'صنع في مصر', sep: '|', logo: '/logo.png', sameAs: ['https://x.com/a', 'javascript:1'] };
const page = (extra = '', body = '<h1>مصنع الكابلات</h1><p>نصنع الكابلات الكهربائية بجودة عالية منذ سنوات.</p><img src="/img/cable-box.jpg">') =>
  `<!DOCTYPE html>\r\n<html lang="ar" dir="rtl">\r\n<head>\r\n<meta charset="utf-8">\r\n<title>مصنع الكابلات</title>\r\n${extra}</head>\r\n<body>\r\n<header>H</header>\r\n<article>${body}</article>\r\n<footer>F</footer>\r\n</body>\r\n</html>\r\n`;
const ctx = (rel) => ({ rel, site, authors: [{ id: 'a1', name: 'أحمد', role: 'محرر', bio: 'ب', image: '/assets/rankmadar/a.png', links: [{ label: 'x', url: 'https://x.com/a' }] }], boxFor: (a) => `<aside data-rankmadar-author="${a.id}">${a.name}</aside>`, nameForPath: (u) => (u === '/factories/' ? 'المصانع' : null) });

ok('template variables + trailing separator trimmed', () => {
  assert.equal(fillTemplate('%%title%% %%sep%% %%sitename%%', { title: 'A', sep: '|', sitename: 'B' }), 'A | B');
  assert.equal(fillTemplate('%%title%% %%sep%% %%sitename%%', { title: 'A', sep: '|', sitename: '' }), 'A');
});

ok('schema graph: org/website/webpage/breadcrumb with named ancestors', () => {
  const s = buildSchema({ site, urlPath: '/factories/abc/', title: 'T', description: 'D', lang: 'ar', ctxIgnored: 1, nameForPath: ctx().nameForPath, pageType: 'ProfilePage' });
  const types = s['@graph'].map((x) => x['@type']);
  assert.deepEqual(types, ['Organization', 'WebSite', 'ProfilePage', 'BreadcrumbList']);
  const crumbs = s['@graph'][3].itemListElement.map((i) => i.name);
  assert.deepEqual(crumbs, ['Home', 'المصانع', 'T']);
  assert.deepEqual(s['@graph'][0].sameAs, ['https://x.com/a']);   // unsafe URL dropped
});

ok('article + author Person link; no invented dates', () => {
  const s = buildSchema({ site, urlPath: '/blog/x/', title: 'T', h1: 'H', articleType: 'BlogPosting', authors: ctx().authors });
  const art = s['@graph'].find((x) => x['@type'] === 'BlogPosting');
  assert.ok(art.author['@id'].endsWith('/schema/person/a1'));
  assert.equal(art.datePublished, undefined);
  assert.ok(s['@graph'].some((x) => x['@type'] === 'Person' && x.jobTitle === 'محرر'));
});

ok('applySchema idempotent, keeps CRLF, leaves foreign JSON-LD alone, removable', () => {
  const foreign = '<script type="application/ld+json">{"@type":"Thing"}</script>\r\n';
  const base = page(foreign);
  const sch = buildSchema({ site, urlPath: '/x/', title: 'T' });
  const once = applySchema(base, sch), twice = applySchema(once, sch);
  assert.equal(once, twice);
  assert.ok(once.includes('{"@type":"Thing"}'));
  assert.ok(!/[^\r]\n/.test(once.replace(/\r\n/g, '')) && once.includes('\r\n'));
  assert.equal(removeSchema(once), base);
});

ok('"</script>" inside content cannot break out of the block', () => {
  const sch = buildSchema({ site, urlPath: '/x/', title: 'a</script><b>' });
  const out = applySchema(page(), sch);
  assert.equal((out.match(/<\/script>/g) || []).length, 1);
});

ok('processPage: onlyMissing keeps existing, fills the rest; second run = no change', () => {
  const rules = { head: { titleTemplate: '%%h1%% %%sep%% %%sitename%%', descTemplate: '%%excerpt%%', onlyMissing: true, canonical: true, ogFromSeo: true }, schema: true };
  const html = page('<meta name="description" content="وصف موجود">\r\n');
  const r1 = processPage(html, rules, ctx('factories/abc/index.html'));
  assert.ok(r1.html.includes('<meta name="description" content="وصف موجود">'));
  assert.ok(r1.changes.includes('~canonical') && r1.changes.includes('schema'));
  assert.ok(r1.html.includes('https://example.com/factories/abc/'));
  const r2 = processPage(r1.html, rules, ctx('factories/abc/index.html'));
  assert.equal(r2.html, r1.html); assert.deepEqual(r2.changes, []);
});

ok('processPage: body ops touch only the article; alt filled; author box once', () => {
  const rules = { body: { find: 'الكابلات', replace: 'الأسلاك', fillAlt: true, authorId: 'a1' } };
  const r = processPage(page(), rules, ctx('a/index.html'));
  assert.ok(r.html.includes('الأسلاك') && r.html.includes('alt="cable box"') && r.html.includes('data-rankmadar-author="a1"'));
  assert.ok(r.html.includes('<title>مصنع الكابلات</title>'));        // head untouched by body ops
  const r2 = processPage(r.html, rules, ctx('a/index.html'));
  assert.equal(r2.html, r.html);
});

ok('page without <head> is skipped, not corrupted', () => {
  const r = processPage('<p>fragment</p>', { head: { titleTemplate: 'x' } }, ctx('f.html'));
  assert.equal(r.html, '<p>fragment</p>');
});

// ---- HTTP: plan = no writes, apply = writes + .bak, scope respected, rerun = unchanged
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-'));
for (const p of ['factories/a', 'factories/b', 'blog/c']) { fs.mkdirSync(path.join(dir, p), { recursive: true }); fs.writeFileSync(path.join(dir, p, 'index.html'), page()); }
const snap = (p) => fs.readFileSync(path.join(dir, p, 'index.html'), 'utf8');
const PORT = 4800 + (process.pid % 150);
const srv = spawn('node', [path.resolve('server/serve.mjs'), '--site', dir, '--port', String(PORT)], { stdio: 'ignore' });
// wait until the server actually listens (a fixed sleep is flaky under load)
const B0 = 'http://127.0.0.1:' + PORT;
let up = false;
for (let i = 0; i < 60 && !up; i++) {
  try { const r = await fetch(B0 + '/__rankmadar/admin'); up = r.ok; } catch { await new Promise((r) => setTimeout(r, 250)); }
}
if (!up) { console.error('server did not start on ' + PORT); process.exit(1); }
try {
  const B = 'http://127.0.0.1:' + PORT;
  const tok = (await (await fetch(B + '/__rankmadar/admin.js')).text()).match(/TOKEN = '([a-f0-9]{32})'/)[1];
  const call = async (r, b) => (await fetch(B + '/__rankmadar/api/' + r, { method: 'POST', headers: { 'X-RankMadar-Token': tok, 'Content-Type': 'application/json' }, body: JSON.stringify(b) })).json();
  const rules = { scope: { prefix: '/factories/' }, head: { titleTemplate: '%%title%% %%sep%% %%sitename%%', descTemplate: '%%excerpt%%', canonical: true }, schema: true };
  assert.match((await call('bulk-plan', rules)).error, /site url/);
  await call('site', { url: 'https://example.com', name: 'صنع في مصر' });
  const before = snap('factories/a');
  const plan = await call('bulk-plan', rules);
  assert.equal(plan.changed, 2); assert.equal(plan.written, 0); assert.equal(snap('factories/a'), before);
  ok('HTTP plan: 2 pages in scope, nothing written', () => {});
  const ap = await call('bulk-apply', rules);
  assert.equal(ap.written, 2); assert.ok(fs.existsSync(path.join(dir, 'factories/a/index.html.bak')));
  assert.equal(snap('blog/c'), page()); assert.ok(!fs.existsSync(path.join(dir, 'blog/c/index.html.bak')));
  ok('HTTP apply: wrote 2, .bak created, out-of-scope page byte-identical', () => {});
  const again = await call('bulk-apply', rules);
  assert.equal(again.written, 0); assert.equal(again.unchanged, 2);
  ok('HTTP rerun: written 0 · unchanged 2', () => {});
  const sp = await (await fetch(B + '/__rankmadar/api/schema-preview?path=/factories/a/')).json();
  assert.ok(sp.schema['@graph'].some((x) => x['@type'] === 'BreadcrumbList'));
  ok('schema-preview endpoint returns the graph', () => {});

  // ---- per-page keyphrase persistence + pages-info grouping (WordPress-style "All pages")
  await call('save', { path: '/factories/a/', seo: { keyphrase: 'كابلات كهربائية', synonyms: 'أسلاك', related: ['x', 'y'] } });
  const pg = await (await fetch(B + '/__rankmadar/api/page?path=/factories/a/')).json();
  assert.equal(pg.seo.keyphrase, 'كابلات كهربائية'); assert.deepEqual(pg.seo.related, ['x', 'y']);
  const other = await (await fetch(B + '/__rankmadar/api/page?path=/factories/b/')).json();
  assert.equal(other.seo.keyphrase, '');
  ok('keyphrase is stored per page, other pages unaffected', () => {});
  const info = await (await fetch(B + '/__rankmadar/api/pages-info')).json();
  assert.deepEqual(Object.keys(info.sections).sort(), ['blog', 'factories']);
  assert.equal(info.pages.find((x) => x.url === '/factories/a/').keyphrase, 'كابلات كهربائية');
  ok('pages-info groups by section and carries each page keyphrase', () => {});
  const noTok = await fetch(B + '/__rankmadar/api/seo-meta-all'); assert.equal(noTok.status, 200);
  const adminHtml = await (await fetch(B + '/__rankmadar/admin')).text(); assert.ok(adminHtml.includes('admin.js'));
  const adminJs = await (await fetch(B + '/__rankmadar/admin.js')).text(); assert.ok(/TOKEN = '[a-f0-9]{32}'/.test(adminJs));
  ok('admin shell + token served', () => {});
} finally { srv.kill(); }
console.log('\n' + n + ' checks passed');
