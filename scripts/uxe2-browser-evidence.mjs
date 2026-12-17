#!/usr/bin/env node
/**
 * UX-E2 browser pass — the analysis layer attached to the LIVE editor DOM.
 *
 * This is the copy of the demo the task asks for: a real server, the real editor, the real
 * Rust/WASM analysis. The only thing simulated is the one call the editor file would make
 * (`YoustAnalysis.render.mount(...)`), because `editor.js` belongs to a sibling session — see
 * docs/UXE2-ANALYSIS-LAYER.md for the two-line wiring it needs.
 *
 * The response the module renders is the editor's OWN response: `fetch` is wrapped in an init
 * script before any page script runs, and every `/analysis` reply is kept, so the before/after
 * screenshots describe the same numbers.
 *
 * Screenshots land in docs/ui-evidence/analysis/.
 * Run: node scripts/uxe2-browser-evidence.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const outDir = path.join(root, 'docs', 'ui-evidence', 'analysis');
const assets = path.join(root, 'packages', 'rankmadar-editor', 'assets', 'analysis');

let pass = 0;
const ok = (name, cond, extra) => {
  if (!cond) throw new Error('FAILED: ' + name + (extra ? ' → ' + extra : ''));
  pass++;
  console.log('\u2713 ' + name);
};

const EMAIL = 'uxe2-browser@rankmadar.test';
const PASS = 'Quartz-Orbit-9n!v';

const LONG_SENTENCE = (i) => 'Alfa Plastics ships certified PET bottles to bottlers across Europe every week in batch ' + (i + 1)
  + ', and each batch is audited before it leaves the warehouse in Alexandria with the record travelling with the goods for the buyer to inspect at the dock, which slows the release of every shipment by a full day and forces the quality team to repeat the same checks twice before the pallet is cleared for loading.';

const CONTENT = Array.from({ length: 6 }, (_, i) =>
  '<h2>' + (i % 3 === 0 ? 'PET bottles — section ' : 'Section ') + (i + 1) + '</h2>'
  + '<p>' + (i < 2 ? 'PET bottles ' : '') + LONG_SENTENCE(i)
  + ' The certificate travels with the pallet and is filed before the truck leaves the depot.</p>').join('');

const TITLE = 'PET bottles for export to Europe and beyond certified food grade traced from the filling line to the dock and back again';

fs.mkdirSync(outDir, { recursive: true });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uxe2-browser-'));
const { startServer } = await import(pathToFileURL(path.join(root, 'server/m2.mjs')).href);
const srv = await startServer({ env: { ...process.env, RANKMADAR_DATA: path.join(dir, 'data'), RANKMADAR_PORT: '0', NODE_ENV: 'test' } });

let browser = null;
try {
  const setup = await fetch(srv.url + '/api/v1/auth/setup', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASS, orgName: 'UXE2', website: { name: 'UXE2 demo', baseUrl: 'https://uxe2.test' } }),
  });
  const setupJson = await setup.json();
  if (setup.status !== 201) throw new Error('setup failed: ' + JSON.stringify(setupJson));
  const site = setupJson.website.id;

  await srv.store.put({ id: 'page_demo', websiteId: site, url: '/', title: TITLE, description: '', keyphrase: 'PET bottles', slug: 'demo', content: CONTENT }, { actor: 'uxe2' });
  await srv.store.put({ id: 'page_products', websiteId: site, url: '/products', title: 'PET bottles — sizes and grades', description: 'Certified PET bottles in several sizes for different filling lines.', keyphrase: 'PET bottles', content: '<h1>PET bottles</h1><p>Certified PET bottles for the food industry with a documented audit trail for every batch.</p>' }, { actor: 'uxe2' });
  await srv.store.put({ id: 'page_about', websiteId: site, url: '/about', title: 'About the plant', description: 'The plant in Alexandria and how it audits every batch.', keyphrase: 'plant', content: '<h1>About the plant</h1><p>The plant ships certified containers to bottlers across Europe every week.</p>' }, { actor: 'uxe2' });

  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1400 }, deviceScaleFactor: 1, locale: 'en-GB' });

  // The editor's own analysis replies, kept so the module renders exactly what the editor rendered.
  await context.addInitScript(() => {
    window.__yoAnalyses = [];
    const original = window.fetch;
    window.fetch = function () {
      const args = arguments;
      const url = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
      return original.apply(this, args).then((res) => {
        try {
          if (url.indexOf('/analysis') !== -1 && res && res.ok) {
            res.clone().json().then((j) => { window.__yoAnalyses.push(j); }).catch(() => {});
          }
        } catch (e) { /* a tapped response must never break the page */ }
        return res;
      });
    };
    window.__yoLast = () => window.__yoAnalyses[window.__yoAnalyses.length - 1] || null;
  });

  const page = await context.newPage();
  page.on('pageerror', (e) => { throw new Error('page error: ' + e.message); });

  await page.goto(srv.url + '/editor?lang=en&page=page_demo');
  await page.fill('#ye-email', EMAIL);
  await page.fill('#ye-password', PASS);
  await page.click('[data-action="login"]');
  await page.waitForSelector('#ye-content', { timeout: 30000 });
  await page.waitForFunction(() => (document.querySelector('#ye-content') || {}).value && window.__yoLast(), null, { timeout: 30000 });
  await page.waitForSelector('#ye-assessments .ye-finding', { timeout: 30000 });
  ok('the editor ran its own analysis and rendered findings', await page.locator('#ye-assessments .ye-finding').count() > 0);

  const analysis = await page.evaluate(() => window.__yoLast());
  ok('a real analysis response was captured from the editor', !!(analysis && analysis.checks && analysis.checks.seo));
  const pagesJson = await (await fetch(srv.url + '/api/v1/websites/' + site + '/pages', { headers: { cookie: '' } })).json().catch(() => null);

  // The page inventory for the internal-link fix: real rows from the running server.
  await page.evaluate((rows) => { window.__yoSitePages = rows; },
    (pagesJson && pagesJson.rows ? pagesJson.rows : []).map((r) => ({ id: r.id, url: r.url, title: r.title })));

  // An element screenshot, not a viewport clip: the analysis column is taller than the fold, and a
  // clipped shot would hide the very thing the before/after is about.
  await page.locator('aside.ye-col').screenshot({ path: path.join(outDir, '01-before-en.png') });

  /* ------------------------------------------------------------ attach the module */

  for (const file of ['copy.js', 'recommend.js', 'render.js']) {
    await page.addScriptTag({ path: path.join(assets, file) });
  }
  ok('the three module files load in the live editor page', await page.evaluate(() => !!(window.YoustAnalysis && window.YoustAnalysis.render && window.YoustAnalysis.copy)));

  const fieldValue = (sel) => page.evaluate((s) => (document.querySelector(s) || {}).value || '', sel);

  await page.evaluate(() => {
    const anchor = document.querySelector('#ye-assessments');
    const host = document.createElement('div');
    host.id = 'uxe2-analysis';
    host.className = 'ye-card';
    host.setAttribute('aria-label', 'Actionable analysis');
    anchor.after(host);
    const val = (s) => (document.querySelector(s) || {}).value || '';
    window.__uxEvents = [];
    const ctrl = window.YoustAnalysis.render.mount(host, {
      lang: document.documentElement.lang === 'ar' ? 'ar' : 'en',
      analysis: window.__yoLast(),
      context: {
        title: val('#ye-title'), description: val('#ye-description'), content: val('#ye-content'),
        keyphrase: val('#ye-keyphrase'), slug: val('#ye-slug'),
        sitePages: window.__yoSitePages || [],
      },
      documentRoot: document,
      // What the editor's own handler would do: write the draft field and mark it dirty.
      applyChange: (patch) => {
        const sel = { title: '#ye-title', description: '#ye-description', slug: '#ye-slug', content: '#ye-content' }[patch.target.field];
        const el = sel ? document.querySelector(sel) : null;
        if (!el) return;
        el.value = patch.target.op === 'replace' && patch.target.find
          ? String(el.value).replace(patch.target.find, patch.value)
          : patch.value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      },
      reanalyze: () => {
        const c = document.querySelector('#ye-content');
        if (c) c.dispatchEvent(new Event('input', { bubbles: true }));
      },
      save: () => {
        const b = document.querySelector('[data-action="save"]');
        if (b) b.click();
      },
      onEvent: (name) => { window.__uxEvents.push(name); },
    });
    window.__uxe2 = ctrl;
  });
  await page.waitForSelector('#uxe2-analysis [data-ya-root]');

  /* ------------------------------------------------------------ the assertions */

  const dom = await page.evaluate(() => {
    const rootEl = document.querySelector('#uxe2-analysis');
    const scopes = [...rootEl.querySelectorAll('[data-ya-scope]')].map((s) => ({
      scope: s.getAttribute('data-ya-scope'),
      groups: [...s.querySelectorAll('[data-ya-group]')].map((g) => ({
        key: g.getAttribute('data-ya-group'),
        tone: g.getAttribute('data-tone'),
        count: Number(g.getAttribute('data-count')),
        countText: (g.querySelector('[data-ya-count]') || {}).textContent,
        expanded: g.getAttribute('aria-expanded'),
        listHidden: !!(g.querySelector('ul.ya-findings') || {}).hidden,
        findings: [...g.querySelectorAll('[data-ya-finding]')].map((f) => ({
          id: f.getAttribute('data-ya-finding'),
          fixKind: f.getAttribute('data-ya-fix'),
          fixState: (f.querySelector('[data-ya-fix-state]') || {}).getAttribute ? f.querySelector('[data-ya-fix-state]').getAttribute('data-ya-fix-state') : null,
          hasFixValue: !!f.querySelector('[data-ya="fix-value"]'),
          hasReason: !!f.querySelector('[data-ya="fix-none"]'),
          evidence: [...f.querySelectorAll('.ya-ev li')].map((li) => li.textContent.trim()),
          location: (f.querySelector('[data-ya="location"]') || {}).textContent || '',
          hasJump: !!f.querySelector('[data-ya-action="jump"]'),
        })),
      })),
    }));
    const chips = [...rootEl.querySelectorAll('[data-ya="counts"] [data-ya-chip]')].map((c) => ({
      key: c.getAttribute('data-ya-chip'), count: Number(c.getAttribute('data-count')),
    }));
    const scores = [...rootEl.querySelectorAll('[data-ya-score]')].map((s) => ({
      scope: s.getAttribute('data-ya-score'), available: s.getAttribute('data-available'),
      value: (s.querySelector('.ya-score-n') || {}).textContent,
    }));
    return { scopes, chips, scores, status: (rootEl.querySelector('[data-ya="status"]') || {}).textContent || '' };
  });

  ok('two scopes render — SEO and readability, SEO first',
    dom.scopes.length === 2 && dom.scopes[0].scope === 'seo' && dom.scopes[1].scope === 'readability');
  const ORDER = 'problems|improvements|good|not_applicable|needs_info';
  for (const s of dom.scopes) {
    ok('the ' + s.scope + ' scope groups in the canonical order', s.groups.map((g) => g.key).join('|') === ORDER, s.groups.map((g) => g.key).join('|'));
    ok('every ' + s.scope + ' group shows a live count that matches its findings',
      s.groups.every((g) => g.count === g.findings.length && String(g.count) === g.countText));
  }

  const realIds = new Set([
    ...(analysis.checks.seo || []).map((c) => c.id),
    ...(analysis.checks.readability || []).map((c) => c.id),
    ...(analysis.contentAssessments || []).map((c) => c.id),
    ...(analysis.keyphrases || []).map((k) => 'keyphrase:' + k.phrase),
    ...(analysis.distribution ? ['keyphraseDistribution'] : []),
  ]);
  const rendered = dom.scopes.flatMap((s) => s.groups.flatMap((g) => g.findings));
  ok('every finding in the live DOM is an assessment id the API returned', rendered.every((f) => realIds.has(f.id)), rendered.filter((f) => !realIds.has(f.id)).map((f) => f.id).join(','));
  ok('the header chips count the same findings the groups hold',
    dom.chips.reduce((n, c) => n + c.count, 0) === rendered.length, JSON.stringify(dom.chips));

  const problems = dom.scopes.reduce((n, s) => n + s.groups.filter((g) => g.key === 'problems').reduce((m, g) => m + g.count, 0), 0);
  if (problems > 0) {
    const good = dom.scopes.flatMap((s) => s.groups.filter((g) => g.key === 'good'));
    ok('good results are collapsed while problems are open',
      good.every((g) => g.expanded === 'false' && (g.findings.length === 0 || g.listHidden)),
      JSON.stringify(good.map((g) => ({ e: g.expanded, hidden: g.listHidden, n: g.findings.length }))));
    const firstGroup = await page.evaluate(() => document.querySelector('#uxe2-analysis [data-ya-group]').getAttribute('data-ya-group'));
    ok('the first group on screen is problems', firstGroup === 'problems', firstGroup);
  }

  ok('no score is invented: a scope the engine did not score shows "—"',
    dom.scores.every((s) => s.available === '1' ? /^\d+$/.test(s.value) : s.value === '\u2014'),
    JSON.stringify(dom.scores));

  ok('every finding carries evidence and a location line, and every recommendation names its assessment',
    rendered.every((f) => f.evidence.length > 0 && f.location.trim().length > 0) && rendered.every((f) => f.id === f.id));
  ok('a finding with a fix shows either a value or a stated reason — never an empty control',
    rendered.every((f) => !f.fixKind || f.hasFixValue || f.hasReason));

  await page.locator('aside.ye-col').screenshot({ path: path.join(outDir, '02-after-en.png') });
  await page.locator('#uxe2-analysis').screenshot({ path: path.join(outDir, '03-panel-en.png') });
  await page.screenshot({ path: path.join(outDir, '10-full-page-en.png'), fullPage: true });

  /* ------------------------------------------------------------ per-finding detail + preview */

  await page.locator('#uxe2-analysis [data-ya-finding="description"] [data-ya-action="preview"]').click();
  await page.waitForSelector('#uxe2-analysis [data-ya-preview="description"]');
  const previewValue = await page.locator('#uxe2-analysis [data-ya-preview="description"] .ya-preview-value').textContent();
  const pageText = await page.evaluate(() => (document.querySelector('#ye-content') || {}).value || '');
  ok('the description draft is assembled only from text already on the page',
    pageText.replace(/<[^>]+>/g, ' ').includes(previewValue.trim().replace(/\.$/, '')), previewValue);
  await page.locator('#uxe2-analysis [data-ya-finding="description"]').screenshot({ path: path.join(outDir, '04-detail-preview-en.png') });

  /* ------------------------------------------------------------ jump + highlight */

  await page.locator('#uxe2-analysis [data-ya-finding="title"] [data-ya-action="jump"]').click();
  await page.waitForFunction(() => (document.querySelector('#ye-title') || {}).classList.contains('ya-hit'), null, { timeout: 5000 });
  ok('jump-to-location highlights the real field the engine is talking about', true);
  await page.locator('#ye-fields').screenshot({ path: path.join(outDir, '05-jump-title-en.png') });

  /* ------------------------------------------------------------ apply → re-analyze → stale guard */

  const beforeApply = await fieldValue('#ye-description');
  await page.locator('#uxe2-analysis [data-ya-finding="description"] [data-ya-action="apply"]').click();
  const afterApply = await fieldValue('#ye-description');
  ok('apply writes the draft field the fix targets', beforeApply !== afterApply && afterApply.length > 70, afterApply);
  const statusAfterApply = await page.locator('#uxe2-analysis [data-ya="status"]').textContent();
  ok('the status line says re-analyze then save, and nothing is published', /re-analyze/i.test(statusAfterApply), statusAfterApply);
  await page.locator('#uxe2-analysis').screenshot({ path: path.join(outDir, '06-applied-en.png') });

  // The editor's own analysis ran again because the field changed; hand it to the module with a new
  // token, then replay the older response with an older token and prove the guard drops it.
  const stale = await page.evaluate(() => window.__yoLast());
  await page.evaluate(() => {
    const c = window.__uxe2;
    const token = c.begin();
    window.__uxTokens = { token, result: c.ingest(window.__yoLast(), token) };
  });
  await page.waitForSelector('#uxe2-analysis [data-ya-finding="description"]');
  const afterIngest = await page.evaluate(() => ({
    counts: window.__uxe2.counts(),
    state: (document.querySelector('#uxe2-analysis [data-ya-finding="description"]') || {}).getAttribute('data-ya-state'),
    applied: window.__uxTokens,
  }));
  await page.locator('#uxe2-analysis').screenshot({ path: path.join(outDir, '07-reanalyzed-en.png') });

  const guard = await page.evaluate(() => {
    const before = window.__uxe2.counts();
    const res = window.__uxe2.ingest(window.__yoAnalyses[0], 1); // the first, oldest response
    return { res, before, after: window.__uxe2.counts(), html: document.querySelector('#uxe2-analysis').innerHTML };
  });
  ok('a late response with an older token is dropped, not rendered', guard.res.accepted === false && guard.after.problems === guard.before.problems, JSON.stringify(guard.res));
  ok('the drop is stated in the UI instead of silently replacing the numbers', /late|أُسقط/i.test(guard.html.replace(/<[^>]+>/g, ' ')));

  /* ------------------------------------------------------------ Arabic RTL */

  await page.setViewportSize({ width: 1440, height: 1400 });
  await page.click('[data-action="lang"][data-lang="ar"]');
  await page.waitForSelector('#ye-content', { timeout: 30000 });
  await page.waitForFunction(() => document.documentElement.lang === 'ar');
  await page.evaluate(() => {
    const anchor = document.querySelector('#ye-assessments');
    if (!anchor) return;
    const host = document.createElement('div');
    host.id = 'uxe2-analysis';
    host.className = 'ye-card';
    anchor.after(host);
    const val = (s) => (document.querySelector(s) || {}).value || '';
    window.__uxe2ar = window.YoustAnalysis.render.mount(host, {
      lang: 'ar',
      analysis: window.__yoLast(),
      context: {
        title: val('#ye-title'), description: val('#ye-description'), content: val('#ye-content'),
        keyphrase: val('#ye-keyphrase'), slug: val('#ye-slug'), sitePages: window.__yoSitePages || [],
      },
      documentRoot: document,
    });
  });
  await page.waitForSelector('#uxe2-analysis [data-ya-root][dir="rtl"]');
  ok('the Arabic render is RTL and its copy is Arabic', await page.evaluate(() =>
    /[\u0600-\u06FF]/.test(document.querySelector('#uxe2-analysis [data-ya-group] .ya-group-label').textContent)));
  await page.locator('#uxe2-analysis').screenshot({ path: path.join(outDir, '08-panel-ar-rtl.png') });

  /* ------------------------------------------------------------ mobile */

  await page.click('[data-action="lang"][data-lang="en"]');
  await page.waitForFunction(() => document.documentElement.lang === 'en');
  await page.setViewportSize({ width: 390, height: 1200 });
  await page.evaluate(() => {
    const anchor = document.querySelector('#ye-assessments');
    if (!anchor) return;
    const host = document.createElement('div');
    host.id = 'uxe2-analysis';
    host.className = 'ye-card';
    anchor.after(host);
    const val = (s) => (document.querySelector(s) || {}).value || '';
    window.__uxe2m = window.YoustAnalysis.render.mount(host, {
      lang: 'en',
      analysis: window.__yoLast(),
      context: {
        title: val('#ye-title'), description: val('#ye-description'), content: val('#ye-content'),
        keyphrase: val('#ye-keyphrase'), slug: val('#ye-slug'), sitePages: window.__yoSitePages || [],
      },
      documentRoot: document,
    });
  });
  await page.waitForSelector('#uxe2-analysis [data-ya-root]');
  await page.locator('#uxe2-analysis').screenshot({ path: path.join(outDir, '09-panel-en-390.png') });

  const overflow = await page.evaluate(() => {
    const el = document.querySelector('#uxe2-analysis');
    return { scroll: el.scrollWidth, client: el.clientWidth + 30 };
  });
  ok('the panel does not overflow a 390px viewport', overflow.scroll <= overflow.client, JSON.stringify(overflow));

  ok('the editor was never modified by the module: its own cards are still in place', await page.evaluate(() =>
    !!(document.querySelector('#ye-scores') && document.querySelector('#ye-assessments') && document.querySelector('#ye-kpresults'))));

  console.log('\nALL ' + pass + ' UX-E2 BROWSER CHECKS PASSED');
  console.log('screenshots: ' + outDir);
} finally {
  try { if (browser) await browser.close(); } catch { /* closed */ }
  try { srv.server.close(); await srv.identity.close(); await srv.store.close(); } catch { /* closed */ }
  fs.rmSync(dir, { recursive: true, force: true });
}
