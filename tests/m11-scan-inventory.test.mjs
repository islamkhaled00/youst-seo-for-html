#!/usr/bin/env node
/**
 * M11 — installation & inventory defects, proven on a real server against real HTML files.
 *
 * The live demonstration (`E:/rankmadar-demo`, 127.0.0.1:4180, JSON store at `E:/rankmadar-demo/data`)
 * exposed three defects this suite pins down:
 *
 *   (a) `rankmadar scan` wrote pages with `websiteId: "site"` while the admin/editor read `web_…` ids,
 *       so a scanned site's inventory was empty and the demo needed an undocumented `rankmadar import`
 *       workaround. §A shows the before (0 rows in the real website, every page under `site`), the
 *       after (every page under the website's real id), the refusal to guess when a store holds more
 *       than one website, and the adoption path for pages already stored with the wrong id.
 *   (b) `chmod 600` is a no-op on NTFS: the credential file stayed readable by `BUILTIN\Users` and
 *       `NT AUTHORITY\Authenticated Users`. §C proves it with the *effective ACL* read back from
 *       `icacls` — mode bits are never consulted.
 *   (c) dates: the API must hand out locale-neutral ISO-8601 UTC, never a pre-formatted (Hijri)
 *       string. §D asserts the shape, the UTC normalisation of an imported `+02:00` value, and that
 *       the inventory response names its own time standard.
 *
 * §B covers the page-selection query the editor shell uses (search + pagination + sort + filters),
 * §E repeats the inventory/adoption proof on SQLite, and §F states the PostgreSQL status honestly.
 *
 *   node tests/m11-scan-inventory.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openStore } from '../packages/rankmadar-store/src/index.mjs';
import { scan, resolveScanWebsite, legacyPages, DEFAULT_LANGUAGE } from '../packages/rankmadar-cli/src/index.mjs';
import { secureFile, verifyFile } from '../tools/security/win-acl.mjs';

void DEFAULT_LANGUAGE;   // imported to prove the module loads the same way the CLI does

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-m11-install-'));
const DATA = path.join(dir, 'data');
const SITE_A = path.join(dir, 'site-a');
const SITE_B = path.join(dir, 'site-b');
const PASS = 'Quartz-Orbit-9n!v';

let pass = 0;
const fails = [];
const ok = async (name, fn) => {
  try { await fn(); pass++; console.log('  ok   ' + name); }
  catch (e) { fails.push(name); console.log('  FAIL ' + name + ' — ' + (e && e.message ? e.message : e)); if (process.env.M11_DEBUG && e && e.stack) console.log(e.stack.split('\n').filter((l) => l.includes('m11-scan-inventory')).join('\n')); }
};
const section = (title) => console.log('\n' + title);

/* ---------------------------------------------------------------- fixtures */

/** A small static site: `<dir>/<slug>/index.html`, Arabic, canonical to a local base URL. */
function writeSite(target, pages, base = 'http://127.0.0.1:4180') {
  for (const p of pages) {
    const file = path.join(target, p.slug === '/' ? '' : p.slug, 'index.html');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `<!DOCTYPE html>
<html lang="${p.lang || 'ar'}">
<head>
<meta charset="utf-8">
<title>${p.title}</title>
<meta name="description" content="${p.description || ''}">
<meta name="keywords" content="${p.keyphrase || ''}">
<link rel="canonical" href="${base}${p.slug}">
</head>
<body><main><h1>${p.title}</h1><p>${p.body}</p></main></body>
</html>`);
  }
}

writeSite(SITE_A, [
  { slug: '/', title: 'مصنع النيل للبلاستيك', keyphrase: 'عبوات بلاستيك', body: 'مصنع النيل ينتج عبوات بلاستيك معتمدة للصناعات الغذائية ويورّدها إلى عدة دول عربية.' },
  { slug: '/about/', title: 'من نحن | مصنع النيل للبلاستيك', keyphrase: 'مصنع البلاستيك', body: 'تعرف على تاريخ مصنع النيل للبلاستيك وفريقه وقدراته التصنيعية في مصر.' },
  { slug: '/products/', title: 'المنتجات — عبوات PET', keyphrase: 'عبوات PET', body: 'عبوات PET معتمدة للصناعات الغذائية بأحجام متعددة وخطوط تعبئة مختلفة.' },
  { slug: '/factories/', title: 'المصانع', keyphrase: 'مصانع', body: 'ثلاثة مصانع في الإسكندرية والقاهرة ومدينة السادات، وخطوط إنتاج آلية بالكامل.' },
  { slug: '/contact/', title: 'اتصل بنا', keyphrase: 'تواصل', body: 'فريق المبيعات متاح من الأحد إلى الخميس، والتوريد يبدأ من حاوية واحدة.' },
]);
writeSite(SITE_B, [
  { slug: '/', lang: 'en', title: 'Delta Packaging', keyphrase: 'packaging', body: 'Delta Packaging ships corrugated cartons to Mediterranean markets from two plants.' },
  { slug: '/about/', lang: 'en', title: 'About Delta', keyphrase: 'packaging company', body: 'Delta Packaging has produced corrugated cartons in Egypt since 2011.' },
], 'https://deltapack.example');

const { startServer } = await import(pathToFileURL(path.join(root, 'server/m2.mjs')).href);
const srv = await startServer({ env: { ...process.env, RANKMADAR_DATA: DATA, RANKMADAR_PORT: '0', NODE_ENV: 'test' } });

/* ---------------------------------------------------------------- HTTP client */

let cookie = '', csrf = '';
const call = async (p, { method = 'GET', body } = {}) => {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (csrf && method !== 'GET') headers['x-csrf-token'] = csrf;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(srv.url + '/api/v1/' + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  for (const raw of (res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean))) {
    const kv = raw.split(';')[0];
    if (kv.startsWith('rm_sid=')) cookie = kv;
  }
  let json = null;
  try { json = await res.json(); } catch { /* not json */ }
  return { status: res.status, json };
};

let widA = '', widB = '';

try {
  /* ------------------------------------------------------------ §A inventory */

  section('[A] scanned pages land in the website inventory (the defect, then the fix)');

  await ok('setup creates one organization and one website with a real web_ id', async () => {
    const s = await call('auth/setup', {
      method: 'POST',
      body: { email: 'm11@rankmadar.test', password: PASS, orgName: 'Nile Plastics Demo Org', website: { name: 'Nile Plastics Factory', baseUrl: 'http://127.0.0.1:4180', root: SITE_A.split(path.sep).join('/') } },
    });
    assert.equal(s.status, 201, JSON.stringify(s.json));
    widA = s.json.website.id;
    assert.match(widA, /^web_/, 'a website id is minted by the identity store: ' + widA);
    const l = await call('auth/login', { method: 'POST', body: { email: 'm11@rankmadar.test', password: PASS } });
    assert.equal(l.status, 200, JSON.stringify(l.json));
    csrf = l.json.csrf;
    const b = await call('websites', { method: 'POST', body: { name: 'Delta Packaging', baseUrl: 'https://deltapack.example', root: SITE_B.split(path.sep).join('/') } });
    assert.equal(b.status, 201, JSON.stringify(b.json));
    widB = b.json.website.id;
    assert.notEqual(widA, widB);
  });

  // The "before" is the shipped path, not a mock: the same HTML files scanned into the very store the
  // server serves, with no identity consulted — exactly how `rankmadar scan` used to run.
  const STORE_PATH = path.join(DATA, 'seo');
  const beforeRep = await scan({ site: SITE_A, store: srv.store, storePath: STORE_PATH, identity: false });
  const beforePages = Object.values(srv.store.state.pages);
  const beforeIds = [...new Set(beforePages.map((p) => p.websiteId))];

  await ok('before: a scan with no website writes every page under the literal id "site"', async () => {
    assert.equal(beforeRep.website.matchedBy, 'legacy-single-site');
    assert.deepEqual(beforeIds, ['site'], 'observed ids: ' + JSON.stringify(beforeIds));
    assert.equal(beforePages.length, 5);
    console.log('       before: ' + beforePages.slice(0, 2).map((p) => p.url + ' → ' + p.id + ' @ ' + p.websiteId).join(' · '));
    const inv = await call('websites/' + widA + '/pages');
    assert.equal(inv.status, 200, JSON.stringify(inv.json));
    assert.equal(inv.json.total, 0, 'the real website inventory is empty — the demonstration defect');
    assert.equal(inv.json.legacy, 5, 'and the API says how many pages no inventory can show');
  });

  await ok('before: those page ids are derived from "site", so they cannot match a web_ id', async () => {
    const legacy = srv.store.byUrl('/about/');
    assert.equal(legacy.websiteId, 'site');
    const { pageIdFor } = await import('../packages/rankmadar-store/src/index.mjs');
    assert.equal(legacy.id, pageIdFor('site', '/about/'));
    assert.notEqual(legacy.id, pageIdFor(widA, '/about/'), 'the same URL under the real website is a different page id');
  });

  const fixRep = await scan({ site: SITE_A, store: srv.store, storePath: STORE_PATH });

  await ok('after: the same files scanned with the installation identity resolve the real website', async () => {
    assert.match(fixRep.identity || '', /rankmadar-identity\.json$/, 'identity discovered next to the store: ' + fixRep.identity);
    assert.equal(fixRep.website.id, widA, 'resolved by the site root the identity records');
    assert.equal(fixRep.website.matchedBy, 'root');
    assert.equal(fixRep.website.legacy, false);
    assert.equal(fixRep.created, 5);
  });

  await ok('after: every page is listed in that website\'s inventory', async () => {
    const inv = await call('websites/' + widA + '/pages');
    assert.equal(inv.status, 200, JSON.stringify(inv.json));
    assert.equal(inv.json.total, 5, JSON.stringify(inv.json.rows.map((r) => r.url)));
    assert.deepEqual(inv.json.rows.map((r) => r.url).sort(), ['/', '/about/', '/contact/', '/factories/', '/products/']);
    for (const row of inv.json.rows) assert.equal(row.websiteId, widA, 'row ' + row.url);
    // The pages the old build stored under `site` are still there — they are the residue §A's
    // adoption test moves, and the API reports them by count instead of hiding them.
    assert.equal(inv.json.legacy, 5, 'the legacy rows are counted, not silently dropped');
    const other = await call('websites/' + widB + '/pages');
    assert.equal(other.json.total, 0, 'the second website sees none of them');
  });

  await ok('after: the pages are reachable one by one through the API, with the real website id', async () => {
    const inv = await call('websites/' + widA + '/pages?q=about');
    assert.equal(inv.json.total, 1, JSON.stringify(inv.json.rows.map((r) => r.url)));
    const one = await call('websites/' + widA + '/pages/' + inv.json.rows[0].id);
    assert.equal(one.status, 200, JSON.stringify(one.json));
    assert.equal(one.json.record.websiteId, widA);
    assert.equal(one.json.record.url, '/about/');
  });

  await ok('a scan of the second site binds to the second website (two roots, no guessing)', async () => {
    const rep = await scan({ site: SITE_B, store: srv.store, storePath: path.join(DATA, 'seo') });
    assert.equal(rep.website.id, widB);
    assert.equal(rep.website.matchedBy, 'root');
    const inv = await call('websites/' + widB + '/pages');
    assert.equal(inv.json.total, 2);
  });

  await ok('a store with several websites refuses to invent one for an unscoped write', async () => {
    let err = null;
    try { await srv.store.put({ url: '/unscoped/', title: 'unscoped' }, { actor: 'test' }); } catch (e) { err = e; }
    assert.ok(err, 'the write must fail instead of landing under "site"');
    assert.equal(err.code, 'EWEBSITEREQUIRED');
    assert.match(err.message, new RegExp(widA + '|' + widB), 'the error names the candidates');
  });

  await ok('an explicit --website wins over folder discovery, and an unknown name fails loudly', async () => {
    const byId = await resolveScanWebsite({ store: srv.store, site: SITE_B, storePath: path.join(DATA, 'seo'), website: widA });
    assert.equal(byId.websiteId, widA);
    assert.equal(byId.matchedBy, 'any:id');
    let err = null;
    try { await resolveScanWebsite({ store: srv.store, site: SITE_B, storePath: path.join(DATA, 'seo'), website: 'no-such-site' }); } catch (e) { err = e; }
    assert.equal(err && err.code, 'EWEBSITENOTFOUND');
    assert.match(err.message, /--create-website/, 'the error names the way out');
  });

  /* ------------------------------------------------- legacy adoption (data already stored wrong) */

  await ok('legacy rows written under "site" are adoptable: dry run first, then a real move', async () => {
    // The five rows the "before" scan left behind are already here, with their history. One more
    // page exists only in the legacy data (its file is gone) to prove the move path, not just merge.
    const orphan = await srv.store.put({ websiteId: 'site', url: '/removed/', title: 'صفحة محذوفة', sourceId: '/removed/' }, { actor: 'legacy' });
    // A title the scan never writes: adoption must fill it from the legacy row, not discard it.
    const legacyAbout = Object.values(srv.store.state.pages).find((p) => p.websiteId === 'site' && p.url === '/about/');
    await srv.store.setFields(legacyAbout.id, { title: 'عنوان قديم محفوظ' }, { actor: 'legacy' });
    const legacyRevs = {};
    for (const p of Object.values(srv.store.state.pages)) {
      if (p.websiteId === 'site') legacyRevs[p.id] = srv.store.history(p.id).length;
    }
    assert.equal(Object.keys(legacyRevs).length, 6, 'five scanned-then-legacy rows plus /removed/');
    assert.equal(legacyRevs[orphan.record.id], 1);
    // The scanned row is identified by id, not by URL: two rows currently claim `/about/` (one under
    // `site`, one under the website), and `byUrl` can only point at one of them.
    const scannedAboutId = (await call('websites/' + widA + '/pages?q=about')).json.rows[0].id;
    const scannedAbout = srv.store.get(scannedAboutId);
    const scannedRevs = srv.store.history(scannedAbout.id).length;
    assert.equal(scannedRevs, 1, 'the scan wrote one revision for /about/');

    const invBefore = await call('websites/' + widA + '/pages');
    assert.equal(invBefore.json.legacy, 6, 'the API counts the invisible pages');

    const plan = await srv.store.adoptOrphanPages({ websiteId: widA, dryRun: true });
    assert.equal(plan.moved.length, 6);
    assert.equal(plan.dryRun, true);
    assert.ok(Object.values(srv.store.state.pages).some((p) => p.websiteId === 'site'), 'dry run changes nothing');

    const report = await srv.store.adoptOrphanPages({ websiteId: widA });
    assert.equal(report.moved.length, 6, JSON.stringify(report.moved.slice(0, 2)));
    assert.equal(report.merged.length, 5, 'five already existed under the real id and were merged');
    assert.equal((await legacyPages(srv.store)).length, 0, 'no page is left under an unknown website id');

    for (const m of report.moved) {
      assert.match(m.to, /^[0-9a-f]{24}$/, 'the adopted id: ' + m.to);
      assert.equal(srv.store.get(m.from), null, 'the old key is gone');
      const rec = srv.store.get(m.to);
      assert.equal(rec.websiteId, widA);
      // History follows the page: everything the legacy row had, plus the adopt marker.
      const want = (m.merged ? scannedRevs : 0) + legacyRevs[m.from] + 1;
      assert.equal(srv.store.history(m.to).length, want, m.url + ' history: ' + srv.store.history(m.to).length + ' want ' + want);
      assert.equal(srv.store.history(m.to).filter((r) => r.op === 'adopt').length, 1, 'the move is recorded as a revision');
    }

    // The merged page keeps what the scan wrote AND gains the legacy title it did not have.
    // Scoped by website: `/about/` also exists on the second site, and an unscoped lookup would
    // return whichever record claimed the URL last.
    const about = srv.store.byUrl('/about/', widA);
    assert.equal(about.websiteId, widA);
    assert.equal(about.title, 'عنوان قديم محفوظ', 'the legacy title filled a field the scan left empty');
    assert.ok(about.contentHash, 'the scanned content hash survives the merge');
    assert.equal(about.canonical, 'http://127.0.0.1:4180/about/', 'the scanned canonical survives too');
    assert.ok(about.version > scannedAbout.version, 'an adoption is a new version, never a silent rewrite');
    assert.ok(srv.store.byUrl('/removed/', widA), 'the page that only existed in the legacy store still exists');

    const invAfter = await call('websites/' + widA + '/pages');
    assert.equal(invAfter.json.legacy, 0);
    assert.equal(invAfter.json.total, 6, 'no duplicates: ' + JSON.stringify(invAfter.json.rows.map((r) => r.url)));
    const urls = invAfter.json.rows.map((r) => r.url).sort();
    assert.deepEqual(urls, ['/', '/about/', '/contact/', '/factories/', '/products/', '/removed/']);
  });

  /* ------------------------------------------------------------ §B page selection */

  section('[B] page selection at the API level: search, pagination, sort, filters');

  const SEED = 12;
  for (let i = 1; i <= SEED; i++) {
    const n = String(i).padStart(2, '0');
    await srv.store.put({
      websiteId: widB,
      url: '/reports/' + n + '/',
      contentType: 'page',
      title: (i % 2 ? 'Alpha report ' : 'Beta report ') + n,
      description: 'Monthly packaging report ' + n,
      keyphrase: i % 3 === 0 ? 'alpha cartons' : 'packaging',
      status: i % 4 === 0 ? 'draft' : 'published',
      analysisStale: i % 5 === 0,
    }, { actor: 'seed' });
  }

  await ok('pagination reports total, window, and whether another page exists', async () => {
    const first = await call('websites/' + widB + '/pages?limit=5&offset=0');
    assert.equal(first.json.total, SEED + 2, 'the site has 12 seeded + 2 scanned pages');
    assert.equal(first.json.rows.length, 5);
    assert.equal(first.json.limit, 5);
    assert.equal(first.json.offset, 0);
    assert.equal(first.json.hasMore, true);
    const last = await call('websites/' + widB + '/pages?limit=5&offset=12');
    assert.equal(last.json.rows.length, 2);
    assert.equal(last.json.hasMore, false);
    const past = await call('websites/' + widB + '/pages?limit=5&offset=999');
    assert.equal(past.status, 200);
    assert.equal(past.json.rows.length, 0);
    assert.equal(past.json.total, SEED + 2, 'an empty window still says how many matches exist');
  });

  await ok('search is case-insensitive and spans url, title, description and keyphrase', async () => {
    const byTitle = await call('websites/' + widB + '/pages?q=alpha');
    // Six titles say "Alpha report", and two more match through their keyphrase "alpha cartons".
    assert.equal(byTitle.json.total, 8, JSON.stringify(byTitle.json.rows.map((r) => r.title)));
    assert.equal(byTitle.json.rows.filter((r) => !/alpha/i.test(r.title || '')).length, 2, 'matched on keyphrase');
    const byUrl = await call('websites/' + widB + '/pages?q=%2Freports%2F07%2F');
    assert.equal(byUrl.json.total, 1);
    const byPhrase = await call('websites/' + widB + '/pages?q=cartons');
    assert.equal(byPhrase.json.total, 4, 'every third report carries the keyphrase "alpha cartons"');
    const none = await call('websites/' + widB + '/pages?q=zzz-nothing');
    assert.equal(none.json.total, 0);
    assert.equal(none.json.rows.length, 0);
  });

  await ok('search and pagination compose, and `total` is the match count not the page size', async () => {
    const r = await call('websites/' + widB + '/pages?q=report&limit=4&offset=4');
    assert.equal(r.json.total, SEED, '12 reports match, 2 scanned pages do not');
    assert.equal(r.json.rows.length, 4);
    assert.equal(r.json.offset, 4);
  });

  await ok('sort is deterministic and reversible; the window is stable across calls', async () => {
    const asc = await call('websites/' + widB + '/pages?sort=url&limit=3');
    const asc2 = await call('websites/' + widB + '/pages?sort=url&limit=3');
    assert.deepEqual(asc.json.rows.map((r) => r.id), asc2.json.rows.map((r) => r.id), 'same request, same rows');
    const desc = await call('websites/' + widB + '/pages?sort=-url&limit=3');
    assert.notDeepEqual(desc.json.rows.map((r) => r.id), asc.json.rows.map((r) => r.id));
    const byTitle = await call('websites/' + widB + '/pages?sort=title&q=report&limit=3');
    const titles = byTitle.json.rows.map((r) => r.title.toLowerCase());
    assert.deepEqual(titles, titles.slice().sort(), 'title sort: ' + titles.join(' | '));
  });

  await ok('status and stale filters narrow the same collection', async () => {
    const drafts = await call('websites/' + widB + '/pages?status=draft');
    assert.equal(drafts.json.total, 3, 'every fourth report is a draft');
    for (const row of drafts.json.rows) assert.equal(row.status, 'draft');
    const stale = await call('websites/' + widB + '/pages?stale=true');
    assert.equal(stale.json.total, 2, 'every fifth report is stale');
    for (const row of stale.json.rows) assert.equal(row.stale, true);
    const published = await call('websites/' + widB + '/pages?status=published&stale=false');
    assert.equal(published.json.total, (SEED + 2) - 3 - 2, 'filters compose (no page is both draft and stale): ' + published.json.total);
  });

  await ok('limit is clamped, never silently zero', async () => {
    const big = await call('websites/' + widB + '/pages?limit=1000');
    assert.equal(big.json.limit, 500, 'documented ceiling');
    assert.equal(big.json.rows.length, SEED + 2);
    const missing = await call('websites/' + widB + '/pages');
    assert.equal(missing.json.limit, 50, 'a missing limit is the documented default, not LIMIT 0');
    assert.ok(missing.json.rows.length > 0);
    const zero = await call('websites/' + widB + '/pages?limit=0');
    assert.equal(zero.json.limit, 50, 'Number(null)===0 must not mean "no rows"');
  });

  /* -------------------------------------------------------------------- §C NTFS ACL */

  section('[C] credential files: the effective ACL, not the mode bits');

  await ok('a fresh credential file is readable by other local principals (the defect)', async () => {
    const file = path.join(dir, 'ADMIN-CREDENTIALS.txt');
    fs.writeFileSync(file, 'admin@rankmadar-demo.local\npassword: not-a-real-password\n');
    if (process.platform !== 'win32') {
      // CI ran with a umask that produced a 0600 file, so the "insecure fixture" was already secure and
      // the assertion below failed for the wrong reason. Build the defect explicitly instead of relying
      // on the host's default permissions: 0644 is readable by other local principals by definition.
      fs.chmodSync(file, 0o644);
      const before = verifyFile(file);
      assert.equal(before.supported, true);
      assert.equal(before.ok, false, 'a 0644 credential file must be reported as unrestricted');
      assert.match(JSON.stringify(before.violations), /group\/world bits set/, 'the violation names the group/world bits');
      const secured = secureFile(file);
      const after = verifyFile(file);
      assert.equal(after.ok, true, 'securing the file must make it verify: ' + JSON.stringify(after));
      assert.equal(Number.parseInt((fs.statSync(file).mode & 0o777).toString(8), 8) & 0o077, 0, 'mode is 0600 after securing');
      assert.ok(secured === undefined || typeof secured === 'object' || secured === true || typeof secured === 'string', 'secureFile returns without throwing');
      return;
    }
    const before = verifyFile(file);
    assert.equal(before.supported, true, 'NTFS ACLs are available: ' + before.reason);
    assert.equal(before.ok, false, 'the inherited DACL is not a restriction');
    const broad = before.violations.filter((v) => v.reason === 'broad-principal').map((v) => v.account);
    assert.ok(broad.length > 0, 'observed: ' + JSON.stringify(before.violations.map((v) => v.reason + ':' + v.account)));
    console.log('       before: ' + before.aces.map((a) => a.account + (a.inherited ? '(inherited)' : '')).join(' · '));
  });

  await ok('chmod 600 does not change the ACL — that is why the demo still shipped 644 files', async () => {
    if (process.platform !== 'win32') return;                       // POSIX: mode IS the permission
    const file = path.join(dir, 'cookies.txt');
    fs.writeFileSync(file, 'rm_sid=deadbeef; csrf=deadbeef\n');
    const before = verifyFile(file);
    fs.chmodSync(file, 0o600);
    const after = verifyFile(file);
    assert.deepEqual(after.aces.map((a) => a.account), before.aces.map((a) => a.account), 'the DACL is unchanged by chmod');
    assert.equal(after.ok, false, 'chmod 600 did not restrict anything');
  });

  await ok('secureFile restricts the file to the current user, and verifies the result', async () => {
    const file = path.join(dir, 'ADMIN-CREDENTIALS.txt');
    const r = secureFile(file);
    assert.equal(r.ok, true, JSON.stringify(r.violations));
    assert.equal(r.violations.length, 0);
    if (process.platform === 'win32') {
      assert.equal(r.kind, 'ntfs');
      assert.ok(r.aces.length >= 1);
      for (const ace of r.aces) assert.equal(ace.inherited, false, 'no ACE may be inherited: ' + ace.raw);
      assert.deepEqual(r.aces.map((a) => a.account), [r.account], 'only the current user remains: ' + JSON.stringify(r.aces));
      console.log('       after : ' + r.aces.map((a) => a.account + ':' + a.rights.join(',')).join(' · '));
      assert.match(r.applied.join(' '), /inheritance/, 'inheritance was removed: ' + r.applied.join(','));
    } else {
      assert.equal(r.mode, '0600', 'POSIX fallback applies mode 0600: ' + r.mode);
    }
    // Idempotent: a second run must not fail or loosen anything.
    const again = secureFile(file);
    assert.equal(again.ok, true);
    assert.deepEqual(again.aces.map((a) => a.account), r.aces.map((a) => a.account));
  });

  await ok('verification is a separate, repeatable read of the effective ACL', async () => {
    const file = path.join(dir, 'ADMIN-CREDENTIALS.txt');
    const v = verifyFile(file);
    assert.equal(v.ok, true);
    assert.equal(v.file, path.resolve(file));
    // A file that does not exist is unsupported, never "restricted".
    const missing = verifyFile(path.join(dir, 'nope.txt'));
    assert.equal(missing.supported, false);
    assert.equal(missing.ok, false);
  });

  /* ------------------------------------------------------------------ §D dates */

  section('[D] timestamps are ISO-8601 UTC, so the UI can render Gregorian');

  const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

  await ok('every inventory row carries ISO-8601 UTC timestamps and no formatted date', async () => {
    const inv = await call('websites/' + widB + '/pages?limit=5');
    assert.deepEqual(inv.json.time, { standard: 'ISO-8601', zone: 'UTC' }, JSON.stringify(inv.json.time));
    for (const row of inv.json.rows) {
      assert.match(row.createdAt || '', ISO, 'createdAt ' + row.createdAt);
      assert.match(row.modifiedAt || '', ISO, 'modifiedAt ' + row.modifiedAt);
      assert.doesNotMatch(JSON.stringify(row), /[\u0600-\u06FF]/, 'no localised date text may appear in a row');
    }
  });

  await ok('an imported timestamp with a +02:00 offset is normalised to UTC on the way out', async () => {
    await srv.store.importAll({
      pages: {
        page_offset_date: {
          id: 'page_offset_date', websiteId: widB, url: '/imported-date/', sourceId: '/imported-date/',
          title: 'Imported with an offset', createdAt: '2026-12-16T12:00:00.000+02:00', modifiedAt: '2026-12-16T12:30:00+02:00',
        },
      },
    }, { mode: 'merge' });
    const one = await call('websites/' + widB + '/pages/page_offset_date');
    assert.equal(one.status, 200, JSON.stringify(one.json));
    assert.equal(one.json.record.createdAt, '2026-12-16T10:00:00.000Z', 'same instant, locale-neutral form');
    assert.match(one.json.record.modifiedAt, ISO);
    const rows = await call('websites/' + widB + '/pages?q=imported-date');
    assert.equal(rows.json.total, 1);
    assert.equal(rows.json.rows[0].createdAt, '2026-12-16T10:00:00.000Z');
  });

  await ok('revision history is ISO too', async () => {
    const inv = await call('websites/' + widA + '/pages?q=about');
    const pid = inv.json.rows[0].id;
    const revs = await call('websites/' + widA + '/pages/' + pid + '/revisions');
    assert.equal(revs.status, 200, JSON.stringify(revs.json).slice(0, 200));
    assert.ok(revs.json.rows.length >= 1);
    for (const r of revs.json.rows) assert.match(r.at || '', ISO, 'revision at ' + r.at);
  });


  /* ------------------------------------------- §G heading outline (the false h1:"bad") */

  section('[G] the page\'s own heading outline reaches the analyzer');

  // A page with real structure: one H1, two H2, an H3, an EMPTY H3, and chrome headings that must
  // not be counted (the site navigation and the footer). The text carries enough words to be
  // assessed, the canonical points at the website registered below.
  const SITE_H = path.join(dir, 'site-h');
  const H_PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Certified PET bottles for export</title>
<meta name="description" content="Food-grade PET bottles with a full traceability record, shipped from Alexandria to bottlers across Europe.">
<meta name="keywords" content="PET bottles">
<link rel="canonical" href="https://headings.test/h/">
</head>
<body>
<header><nav><h2>Site navigation</h2><a href="/">Home</a></nav></header>
<main>
<h1>Certified PET bottles for export</h1>
<p>Every batch of PET bottles leaves the production line only after an independent laboratory signs the release report, and that report travels with the goods to the customer. Bottlers in Europe receive the certified PET bottles on pallets that are weighed and photographed before loading.</p>
<h2>Production lines</h2>
<p>The plant runs two injection lines and one blow moulding line for PET bottles, with an output of eighteen tonnes a day. Buyers of PET bottles can book a line for a full week, which keeps the wall thickness of every unit inside the agreed tolerance for the whole run.</p>
<h2>Quality control</h2>
<p>A batch of PET bottles is sampled every two hours and the samples are kept for eighteen months, so a supermarket inspector can trace one unit back to the mould that produced it. The quality team answers a claim within four working hours.</p>
<h3>Laboratory reports</h3>
<p>The laboratory measures wall thickness, weight and pressure resistance for every batch of PET bottles, and the signed report is archived with the shipping file.</p>
<h3></h3>
<p>Warehouses keep the certified PET bottles in dry bays between fifteen and twenty five degrees, because a warm bay softens the neck finish and the filling line then rejects the unit on the spot.</p>
</main>
<footer><h2>Contact the sales office</h2><p>The office answers quotation requests from nine to five.</p></footer>
</body>
</html>`;
fs.mkdirSync(path.join(SITE_H, 'h'), { recursive: true });
fs.writeFileSync(path.join(SITE_H, 'h', 'index.html'), H_PAGE);
const H_PAGE_URL = '/h/';
let widH = '';

  await ok('a third website owns the heading fixture, registered with its own folder', async () => {
    const b = await call('websites', { method: 'POST', body: { name: 'Headings fixture', baseUrl: 'https://headings.test', root: SITE_H.split(path.sep).join('/') } });
    assert.equal(b.status, 201, JSON.stringify(b.json));
    widH = b.json.website.id;
    assert.notEqual(widH, widA);
    const rep = await scan({ site: SITE_H, store: srv.store, storePath: STORE_PATH });
    assert.equal(rep.website.id, widH);
    assert.equal(rep.website.matchedBy, 'root');
    assert.equal(rep.created, 1);
  });

  await ok('the scan stores the outline in document order — levels, chrome excluded, empty kept', async () => {
    const rec = srv.store.byUrl(H_PAGE_URL, widH);
    assert.ok(rec, 'the page is stored under the third website');
    assert.deepEqual(rec.headings.map((h) => [h.level, h.text]), [
      [1, 'Certified PET bottles for export'],
      [2, 'Production lines'],
      [2, 'Quality control'],
      [3, 'Laboratory reports'],
      [3, ''],                                   // <h3></h3> is a real, empty heading
    ], JSON.stringify(rec.headings));
    assert.ok(!rec.headings.some((h) => /Site navigation|Contact the sales office/.test(h.text)),
      'chrome headings (header/footer) are not page structure: ' + JSON.stringify(rec.headings));
    // The analysed content is text: the outline is stored beside it, never injected into it.
    assert.doesNotMatch(rec.content || '', /<h[1-6]\b/i, 'no raw HTML may be stored as content');
    assert.match(rec.content || '', /Certified PET bottles for export/, 'the heading text is still part of the text');
  });

  await ok('the analyzer now sees one H1 instead of none — and reports the empty heading', async () => {
    const { runBulkAnalysis } = await import('../packages/rankmadar-core/src/lib/multisite.mjs');
    const bulk = await runBulkAnalysis(srv.store, { websiteId: widH, maxPages: 25 });
    assert.equal(bulk.analysed.length, 1, JSON.stringify(bulk.skipped.concat(bulk.errors)));
    const rec = srv.store.byUrl(H_PAGE_URL, widH);
    assert.ok(rec.analysis, 'the analysis was stored on the record');
    const rows = rec.analysis.contentAssessments || [];
    const h1Row = rows.find((r) => r.id === 'h1');
    assert.ok(h1Row, 'an h1 assessment exists');
    assert.equal(h1Row.state, 'good', 'h1 row: ' + JSON.stringify(h1Row));
    assert.equal(h1Row.detail, '1 h1 · 5 headings', 'the count comes from the page: ' + h1Row.detail);
    // The same fixture proves the opposite direction: the empty heading is NOT hidden.
    const emptyRow = rows.find((r) => r.id === 'emptyHeadings');
    assert.equal(emptyRow && emptyRow.state, 'bad', 'an empty heading is reported: ' + JSON.stringify(emptyRow));
    console.log('       h1 row: ' + JSON.stringify({ state: h1Row.state, detail: h1Row.detail, score: h1Row.score }));
  });

  await ok('the analysis endpoint uses the stored outline when the editor sends none', async () => {
    const rec = srv.store.byUrl(H_PAGE_URL, widH);
    const viaStored = await call('websites/' + widH + '/pages/' + rec.id + '/analysis', { method: 'POST', body: {} });
    assert.equal(viaStored.status, 200, JSON.stringify(viaStored.json).slice(0, 200));
    const storedRow = (viaStored.json.contentAssessments || []).find((r) => r.id === 'h1');
    assert.equal(storedRow && storedRow.state, 'good', 'stored outline: ' + JSON.stringify(storedRow));
    assert.equal(storedRow.detail, '1 h1 · 5 headings');

    // A request that sends its own headings wins: the editor analyses what is being typed now.
    const viaRequest = await call('websites/' + widH + '/pages/' + rec.id + '/analysis', {
      method: 'POST', body: { headings: ['# Only one heading', '## A subheading'] },
    });
    const requestRow = (viaRequest.json.contentAssessments || []).find((r) => r.id === 'h1');
    assert.equal(requestRow && requestRow.state, 'good');
    assert.equal(requestRow.detail, '1 h1 · 2 headings', 'the request outlined two headings: ' + requestRow.detail);
  });

  await ok('a record without headings analyses honestly, and a re-scan refreshes it', async () => {
    const { runBulkAnalysis } = await import('../packages/rankmadar-core/src/lib/multisite.mjs');
    const rec = srv.store.byUrl(H_PAGE_URL, widH);
    // Simulate a record written by the old importer: text, no outline.
    await srv.store.put(Object.assign({}, rec, { headings: [] }), { actor: 'legacy', source: 'legacy-import' });
    assert.deepEqual(srv.store.byUrl(H_PAGE_URL, widH).headings, [], 'the legacy record carries no outline');

    await runBulkAnalysis(srv.store, { websiteId: widH, maxPages: 25, includeAnalysed: true });
    const legacyRows = (srv.store.byUrl(H_PAGE_URL, widH).analysis.contentAssessments || []);
    const legacyH1 = legacyRows.find((r) => r.id === 'h1');
    assert.equal(legacyH1.state, 'missing', 'no outline is reported as missing, never invented: ' + JSON.stringify(legacyH1));
    assert.equal(legacyH1.detail, '0 h1 · 0 headings');

    // The re-scan is the documented refresh: same page, same id, outline restored, row good again.
    const idBefore = srv.store.byUrl(H_PAGE_URL, widH).id;
    const rep = await scan({ site: SITE_H, store: srv.store, storePath: STORE_PATH });
    assert.ok(rep.updated >= 1, 'the re-scan wrote the record: ' + JSON.stringify({ created: rep.created, updated: rep.updated }));
    const refreshed = srv.store.byUrl(H_PAGE_URL, widH);
    assert.equal(refreshed.id, idBefore, 'the page id is stable across a re-scan');
    assert.equal(refreshed.headings.length, 5, JSON.stringify(refreshed.headings));
    // The re-scan refreshed the outline, which invalidates the analysis that was computed without
    // it — so the ordinary bulk run (which skips fresh analyses) picks the page up again.
    assert.equal(srv.store.get(idBefore).analysisStale, true, 'a refreshed outline makes the stored rows stale');
    const rerun = await runBulkAnalysis(srv.store, { websiteId: widH, maxPages: 25 });
    assert.equal(rerun.analysed.length, 1, 'the bulk run re-analysed the refreshed page');
    const freshH1 = (srv.store.get(idBefore).analysis.contentAssessments || []).find((r) => r.id === 'h1');
    assert.equal(freshH1.state, 'good', 'after the re-scan: ' + JSON.stringify(freshH1));
    assert.equal(freshH1.detail, '1 h1 · 5 headings');
  });

  /* ------------------------------------------------------------------ §E SQLite parity */

  section('[E] SQLite adapter: the same inventory and adoption behaviour');

  await ok('scan → inventory → adoption behave identically on SQLite', async () => {
    const dbFile = path.join(dir, 'sqlite', 'rankmadar-seo.db');
    fs.mkdirSync(path.dirname(dbFile), { recursive: true });
    const sqlite = await openStore(dbFile);
    const identityFile = path.join(DATA, 'identity', 'rankmadar-identity.json');
    const rep = await scan({ site: SITE_A, store: sqlite, website: widA, identity: identityFile });
    assert.equal(rep.website.id, widA);
    assert.equal(rep.created, 5);
    const listed = await sqlite.selectPages(widA, { limit: 10 });
    assert.equal(listed.total, 5, JSON.stringify(listed.rows.map((r) => r.url)));
    assert.equal(await sqlite.getWebsite(widA).then((w) => w.id), widA, 'the registry survives the adapter');
    // The heading outline travels through the adapter like any other field (same rows, same shape).
    const aboutRow = listed.rows.find((r) => r.url === '/about/');
    assert.ok(Array.isArray(aboutRow.headings) && aboutRow.headings.length >= 1, 'SQLite keeps the outline: ' + JSON.stringify(aboutRow.headings));
    assert.deepEqual(aboutRow.headings[0], { level: 1, text: 'من نحن | مصنع النيل للبلاستيك' }, JSON.stringify(aboutRow.headings[0]));

    const legacy = await sqlite.put({ websiteId: 'site', url: '/about/', title: 'قديم', sourceId: '/about/' }, { actor: 'legacy' });
    assert.equal(legacy.record.websiteId, 'site');
    const adopted = await sqlite.adoptOrphanPages({ websiteId: widA });
    assert.equal(adopted.moved.length, 1);
    assert.equal((await legacyPages(sqlite)).length, 0);
    const after = await sqlite.selectPages(widA, { search: 'about' });
    assert.equal(after.total, 1);
    await sqlite.close();

    // A reopen must show the same rows, the same registry, and no resurrected legacy key.
    const reopened = await openStore(dbFile);
    const again = await reopened.selectPages(widA, { limit: 10 });
    assert.equal(again.total, 5, JSON.stringify(again.rows.map((r) => r.url)));
    assert.equal(await reopened.listWebsites().then((w) => w.length >= 1), true);
    const revs = reopened.history(again.rows.find((r) => r.url === '/about/').id);
    assert.ok(revs.some((r) => r.op === 'adopt'), 'the adoption revision persisted: ' + revs.map((r) => r.op).join(','));
    await reopened.close();
  });

  /* ------------------------------------------------------------------ §F PostgreSQL */

  section('[F] PostgreSQL parity (CI-bound)');
  const pgUrl = process.env.RANKMADAR_PG_URL || process.env.RANKMADAR_STORAGE_PG;
  if (!pgUrl) {
    console.log('  note PostgreSQL not exercised here: set RANKMADAR_PG_URL to run the same scenario');
    console.log('       (postgres-store.mjs implements selectPages / selectPagesTenant / adoptOrphanPages;');
    console.log('        adoption requires --org because RLS makes an unscoped UPDATE a silent no-op)');
  } else {
    await ok('the same scan → inventory → adoption runs on PostgreSQL', async () => {
      const pg = await openStore(pgUrl);
      const orgRow = await srv.identity.listOrgs ? null : null;
      void orgRow;
      const rep = await scan({ site: SITE_A, store: pg, website: widA, identity: path.join(DATA, 'identity', 'rankmadar-identity.json') });
      assert.equal(rep.website.id, widA);
      const listed = await pg.selectPages(widA, { search: 'about' });
      assert.equal(listed.total, 1);
      await pg.put({ websiteId: 'site', url: '/legacy-pg/', title: 'legacy', sourceId: '/legacy-pg/' }, { actor: 'legacy' });
      let err = null;
      try { await pg.adoptOrphanPages({ websiteId: widA }); } catch (e) { err = e; }
      assert.equal(err && err.code, 'ENOTENANT', 'PostgreSQL adoption refuses to run unscoped');
      await pg.close();
    });
  }
} finally {
  try { srv.server.close(); await srv.identity.close(); await srv.store.close(); } catch { /* best effort */ }
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('\n' + (fails.length ? 'FAILED ' + fails.length + ' / ' + (pass + fails.length) : 'ALL ' + pass + ' CHECKS PASSED'));
if (fails.length) { for (const f of fails) console.log('  - ' + f); process.exit(1); }
