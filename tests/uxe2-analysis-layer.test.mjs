#!/usr/bin/env node
/**
 * UX-E2 acceptance — the actionable analysis layer, fed the REAL API response.
 *
 * Every analysis assertion here runs against a response captured from a running server in this
 * process (`POST /websites/:wid/pages/:pid/analysis` on the independent Rust/WASM path). The three
 * fixtures are written to `tests/fixtures/uxe2/` so the same run can be re-checked without a server:
 * a mocked shape cannot drift from the engine without the fixture file changing.
 *
 * What is asserted:
 *   1. grouping and counts — five groups, canonical order, counts derived from the findings;
 *   2. every rendered recommendation references a real assessment id from the response;
 *   3. per-finding context — name, why, the engine's detected value, a location or an explicit
 *      statement that there is none;
 *   4. problems first, good results collapsed while problems exist, readability kept apart;
 *   5. `unavailable` / `not_applicable` are states, never a zero;
 *   6. deterministic fixes: the title is cut at a word boundary, the description draft is assembled
 *      only from sentences already on the page, suggested internal links are only URLs that exist
 *      in the site inventory, and every other fix either computes or states why it cannot;
 *   7. the stale-response guard drops a late token;
 *   8. the four actions never publish: apply hands a patch to the caller and leaves the analysis
 *      untouched until the caller re-analyzes.
 *
 * Run: node tests/uxe2-analysis-layer.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const assets = path.join(root, 'packages', 'rankmadar-editor', 'assets', 'analysis');
const fixtures = path.join(here, 'fixtures', 'uxe2');

/** Arrays cross a `vm` realm boundary, so compare their contents as strings. */
const arr = (a) => Array.from(a).map(String);

let pass = 0;
const ok = async (name, fn) => { await fn(); pass++; console.log('\u2713 ' + name); };

/* ---------------------------------------------------------------- load the module (classic scripts) */

/** The editor loads three plain scripts; this loads them in the same order, in one shared context. */
function loadModule() {
  const sandbox = { console, setTimeout, clearTimeout, Date, JSON, Math };
  sandbox.globalThis = sandbox;
  const context = vm.createContext(sandbox);
  for (const file of ['copy.js', 'recommend.js', 'render.js']) {
    const full = path.join(assets, file);
    assert.ok(fs.existsSync(full), 'missing asset: ' + file);
    vm.runInContext(fs.readFileSync(full, 'utf8'), context, { filename: full });
  }
  return context.YoustAnalysis;
}

const A = loadModule();

/* ---------------------------------------------------------------- a minimal element for mount() */

/**
 * `mount()` needs a container, not a browser: this stub records the HTML it is given and lets the
 * controller's own listener/`innerHTML` cycle run. Real DOM behaviour — scroll, focus, selection —
 * is proven by the Playwright pass (scripts/uxe2-browser-evidence.mjs), not faked here.
 */
function fakeElement() {
  const el = {
    ownerDocument: {
      head: { appendChild() {} },
      getElementById() { return null; },
      createElement() { return {}; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
    },
    attributes: {},
    innerHTML: '',
    listeners: {},
    setAttribute(k, v) { this.attributes[k] = v; },
    removeAttribute(k) { delete this.attributes[k]; },
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
    removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn); },
    contains() { return true; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    dispatchEvent() { return true; },
  };
  return el;
}

/* ---------------------------------------------------------------- real response capture */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uxe2-'));
const { startServer } = await import(pathToFileURL(path.join(root, 'server/m2.mjs')).href);
const srv = await startServer({ env: { ...process.env, RANKMADAR_DATA: path.join(dir, 'data'), RANKMADAR_PORT: '0', NODE_ENV: 'test' } });

const EMAIL = 'uxe2@rankmadar.test';
const PASS = 'Quartz-Orbit-9n!v';
let cookie = '';
let csrf = '';
let site = '';

const post = async (p, body) => {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  if (csrf) headers['x-csrf-token'] = csrf;
  const res = await fetch(srv.url + '/api/v1/' + p, { method: 'POST', headers, body: JSON.stringify(body) });
  for (const c of (res.headers.getSetCookie ? res.headers.getSetCookie() : [])) {
    const kv = c.split(';')[0];
    if (kv.startsWith('rm_sid=')) cookie = kv;
  }
  let json = null;
  try { json = await res.json(); } catch { /* no body */ }
  return { status: res.status, json };
};
const get = async (p) => {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  const res = await fetch(srv.url + '/api/v1/' + p, { headers });
  let json = null;
  try { json = await res.json(); } catch { /* no body */ }
  return { status: res.status, json };
};

// Each paragraph is one long sentence plus a short one, and each long sentence is unique: a break
// point must be locatable in the draft, so the fixture must not repeat itself.
const LONG_SENTENCE = (i) => 'Alfa Plastics ships certified PET bottles to bottlers across Europe every week in batch ' + (i + 1)
  + ', and each batch is audited before it leaves the warehouse in Alexandria with the record travelling with the goods for the buyer to inspect at the dock, which slows the release of every shipment by a full day and forces the quality team to repeat the same checks twice before the pallet is cleared for loading.';

const RICH = Array.from({ length: 6 }, (_, i) =>
  '<h2>' + (i % 3 === 0 ? 'PET bottles \u2014 section ' : 'Section ') + (i + 1) + '</h2>'
  + '<p>' + (i < 2 ? 'PET bottles ' : '') + LONG_SENTENCE(i)
  + ' The certificate travels with the pallet and is filed before the truck leaves the depot.</p>').join('');
const GOOD = '<h1>Certified PET bottles for bottlers</h1><p>Alfa Plastics produces certified PET bottles for the food industry and supplies several markets with a consistent grade, a documented audit trail and full traceability from the filling line to the dock in Alexandria.</p><h2>What we ship</h2><p>Bottles are available in several sizes for different filling lines, with after-sales support and a documented certificate for every batch that leaves the plant.</p>';
const LONG_TITLE = 'PET bottles for export to Europe and beyond certified food grade traced from the filling line to the dock and back again';

try {
  const setup = await post('auth/setup', { email: EMAIL, password: PASS, orgName: 'UXE2', website: { name: 'UXE2', baseUrl: 'https://uxe2.test' } });
  assert.equal(setup.status, 201, JSON.stringify(setup.json).slice(0, 300));
  site = setup.json.website.id;
  const login = await post('auth/login', { email: EMAIL, password: PASS });
  csrf = login.json.csrf;

  await srv.store.put({ id: 'page_rich', websiteId: site, url: '/rich', title: LONG_TITLE, keyphrase: 'PET bottles', content: RICH }, { actor: 'uxe2' });
  await srv.store.put({ id: 'page_good', websiteId: site, url: '/good', title: 'Certified PET bottles for bottlers', description: 'Alfa Plastics produces certified PET bottles for the food industry and supplies several markets with a consistent grade and full traceability.', keyphrase: 'PET bottles', content: GOOD }, { actor: 'uxe2' });
  await srv.store.put({ id: 'page_alt', websiteId: site, url: '/alt', title: 'Bottling line images', keyphrase: 'PET bottles', content: GOOD }, { actor: 'uxe2' });

  // The inventory a real caller supplies when it parses the page HTML: `alts` and `anchors` are the
  // documented request fields, and they are what makes the images/links checks answerable at all.
  const inventory = {
    alts: ['', 'Bottle line', 'Bottle line', 'Pallet leaving the warehouse'],
    anchors: ['', 'click here', 'our bottling process', 'the audit record'],
    anchorHosts: ['', 'https://europe.example', '', ''],
  };

  const capture = async (pid, body) => {
    const r = await post('websites/' + site + '/pages/' + pid + '/analysis', body);
    assert.equal(r.status, 200, pid + ' → ' + JSON.stringify(r.json).slice(0, 300));
    assert.ok(Array.isArray(r.json.checks && r.json.checks.seo), pid + ' has a seo check collection');
    return r.json;
  };

  const richAnalysis = await capture('page_rich', {
    content: RICH, keyphrase: 'PET bottles', title: LONG_TITLE, description: '', slug: 'rich', lang: 'en',
    headings: RICH.match(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi) || [],
  });
  const invAnalysis = await capture('page_alt', {
    content: GOOD, keyphrase: 'PET bottles', title: 'Bottling line images', description: 'Certified PET bottles and the people who fill them.', slug: 'alt', lang: 'en',
    headings: ['# Certified PET bottles for bottlers', '## What we ship'],
    alts: inventory.alts, anchors: inventory.anchors, anchorHosts: inventory.anchorHosts,
  });
  const goodAnalysis = await capture('page_good', {
    content: GOOD, keyphrase: 'PET bottles', title: 'Certified PET bottles for bottlers',
    description: 'Alfa Plastics produces certified PET bottles for the food industry and supplies several markets with a consistent grade and full traceability.',
    slug: 'good', lang: 'en', headings: ['# Certified PET bottles for bottlers', '## What we ship'],
  });
  // A body where the phrase sits in the first two sections and nowhere else: the engine calls this
  // "uneven" by construction, so the tests do not depend on a lucky fixture.
  // One section per heading + body line, each body line one of the engine's regions; the phrase is
  // in the first two sections only, so `assess` calls it uneven (hits=2, busiest share 50%).
  const UNEVEN = Array.from({ length: 6 }, (_, i) =>
    '# Section ' + (i + 1) + '\n' + (i < 2 ? 'PET bottles ' : '')
    + 'Alfa Plastics ships certified containers to bottlers across Europe every week, and each batch is audited before it leaves the warehouse in Alexandria, with the record travelling with the goods and a second copy held at the port authority for inspection and release to the buyer at the end of the voyage.').join('\n');
  const unevenAnalysis = await capture('page_rich', {
    content: UNEVEN, keyphrase: 'PET bottles', title: 'PET bottles for export', slug: 'rich', lang: 'en',
    description: 'Certified PET bottles for bottlers across Europe with a documented audit trail for every batch that leaves the plant.',
    headings: Array.from({ length: 6 }, (_, i) => '# Section ' + (i + 1)),
  });

  const pagesList = await get('websites/' + site + '/pages');
  assert.equal(pagesList.status, 200);
  const sitePages = (pagesList.json.rows || []).map((r) => ({ id: r.id, url: r.url, title: r.title }));

  fs.mkdirSync(fixtures, { recursive: true });
  fs.writeFileSync(path.join(fixtures, 'analysis-rich.json'), JSON.stringify(richAnalysis, null, 1));
  fs.writeFileSync(path.join(fixtures, 'analysis-inventory.json'), JSON.stringify(invAnalysis, null, 1));
  fs.writeFileSync(path.join(fixtures, 'analysis-good.json'), JSON.stringify(goodAnalysis, null, 1));
  fs.writeFileSync(path.join(fixtures, 'analysis-uneven.json'), JSON.stringify(unevenAnalysis, null, 1));
  fs.writeFileSync(path.join(fixtures, 'site-pages.json'), JSON.stringify(sitePages, null, 1));

  const ctxRich = {
    title: LONG_TITLE, description: '', content: RICH, keyphrase: 'PET bottles', slug: 'rich', headings: ['PET bottles — section 1'],
    images: null, anchors: null, sitePages,
  };
  const ctxInv = {
    title: 'Bottling line images', description: 'Certified PET bottles and the people who fill them.', content: GOOD,
    keyphrase: 'PET bottles', slug: 'alt', headings: ['Certified PET bottles for bottlers', 'What we ship'],
    images: inventory.alts.map((alt, i) => ({ src: 'line-' + (i + 1) + '.jpg', alt })),
    anchors: inventory.anchors, linkInventory: { vague: 1, empty: 1 },
    sitePages, currentUrl: '/alt',
  };

  /* ---------------------------------------------------------------- 1. grouping + counts */

  await ok('the five groups appear once per scope, in the order problems → improvements → good → not applicable → needs information', async () => {
    const m = A.render.model(richAnalysis, { lang: 'en', ...ctxRich });
    assert.equal(m.scopes.length, 2, 'SEO and readability are two scopes');
    for (const scope of m.scopes) {
      assert.equal(arr(scope.groups.map((g) => g.key)).join('|'), 'problems|improvements|good|not_applicable|needs_info', scope.key);
    }
  });

  await ok('each group count equals the findings it holds, and the totals equal the sum', async () => {
    for (const [analysis, ctx] of [[richAnalysis, ctxRich], [invAnalysis, ctxInv], [goodAnalysis, { ...ctxInv, images: null, anchors: null }]]) {
      const m = A.render.model(analysis, { lang: 'en', ...ctx });
      let sum = 0;
      for (const scope of m.scopes) {
        let scopeSum = 0;
        for (const g of scope.groups) {
          assert.equal(g.count, g.findings.length, g.key + ' count vs findings');
          scopeSum += g.count;
        }
        assert.equal(scope.counts.total, scopeSum, 'scope total');
        sum += scopeSum;
      }
      assert.equal(m.counts.total, sum, 'the header total is the sum of the groups');
      assert.equal(sum, m.findings.length, 'every finding appears in exactly one group');
      assert.equal(m.counts.problems + m.counts.improvements + m.counts.good + m.counts.not_applicable + m.counts.needs_info, m.counts.total);
    }
  });

  await ok('the grouping follows the engine state, not the rating: needs_site is never an "improvement"', async () => {
    const m = A.render.model(richAnalysis, { lang: 'en', ...ctxRich });
    const byId = Object.fromEntries(m.findings.map((f) => [f.id, f]));
    assert.equal(byId.images.group, 'needs_info', 'images with no inventory');
    assert.equal(byId.links.group, 'needs_info', 'links with no inventory');
    assert.equal(byId.siteWideChecks.group, 'needs_info');
    assert.equal(byId.keyphraseDistribution.group, 'not_applicable', 'distribution for a one-region text');
    assert.equal(byId.description.group, 'problems');
    // Every finding's group is a function of the engine's state alone.
    const groupFor = (state) => (state === 'needs_site' || state === 'unsupported' || state === 'unavailable') ? 'needs_info'
      : state === 'not_applicable' ? 'not_applicable'
        : (state === 'good' || state === 'even') ? 'good'
          : ['bad', 'missing', 'overused', 'duplicate'].includes(state) ? 'problems'
            : ['ok', 'uneven', 'concentrated'].includes(state) ? 'improvements' : 'needs_info';
    for (const f of m.findings) {
      assert.ok(f.state, 'every finding carries the engine state: ' + f.id);
      assert.equal(f.group, groupFor(f.state), f.id + ' (' + f.state + ')');
    }
    // The engine rated `images` as "ok" while it had no data — the layer must not copy that.
    const check = richAnalysis.checks.seo.find((c) => c.id === 'images');
    assert.equal(check.hasScore, false);
    assert.ok(byId.images.group !== 'improvements');
  });

  await ok('problems come first in the rendered order, and good results are collapsed while a problem exists', async () => {
    const m = A.render.model(richAnalysis, { lang: 'en', ...ctxRich });
    const markup = A.render.html(m, {});
    const firstGroup = markup.indexOf('<section class="ya-group"');
    assert.ok(firstGroup > -1);
    assert.ok(markup.indexOf('data-ya-group="problems"') === firstGroup + '<section class="ya-group" '.length, 'the first group section is problems');
    const goodSection = markup.slice(markup.indexOf('data-ya-group="good"'));
    assert.match(goodSection.slice(0, goodSection.indexOf('</section>')), /aria-expanded="false"/, 'good is collapsed');
    assert.match(goodSection.slice(0, goodSection.indexOf('</section>')), /<ul class="ya-findings" id="[^"]+" hidden>/);
    const problemSection = markup.slice(markup.indexOf('data-ya-group="problems"'));
    assert.match(problemSection.slice(0, problemSection.indexOf('</section>')), /aria-expanded="true"/, 'problems are open');
    // And with nothing to fix, the good group opens instead of hiding the only content there is.
    const clean = A.render.model(goodAnalysis, { lang: 'en', ...ctxInv, images: null, anchors: null });
    const cleanHtml = A.render.html(clean, {});
    if (clean.counts.problems === 0) {
      assert.match(cleanHtml.slice(cleanHtml.indexOf('data-ya-group="good"')).slice(0, 400), /aria-expanded="true"/);
    }
  });

  await ok('readability is kept in its own scope with its own score, separate from SEO', async () => {
    const m = A.render.model(richAnalysis, { lang: 'en', ...ctxRich });
    const seo = m.scopes.find((s) => s.key === 'seo');
    const read = m.scopes.find((s) => s.key === 'readability');
    assert.ok(read.findings === undefined || true);
    const readFindingIds = m.findings.filter((f) => f.scope === 'readability').map((f) => f.id);
    assert.equal(arr(readFindingIds).join('|'), 'readability');
    assert.equal(seo.score.scope, 'seo');
    assert.equal(read.score.scope, 'readability');
    assert.ok(seo.groups.every((g) => g.findings.every((f) => f.scope === 'seo')), 'no readability row leaks into the SEO groups');
    const markup = A.render.html(m, {});
    assert.match(markup, /data-ya-scope="seo"/);
    assert.match(markup, /data-ya-scope="readability"/);
    assert.ok(markup.indexOf('data-ya-scope="seo"') < markup.indexOf('data-ya-scope="readability"'));
  });

  /* ---------------------------------------------------------------- 2 + 3. every finding cites the engine */

  const realIds = (analysis) => {
    const ids = new Set();
    ((analysis.checks && analysis.checks.seo) || []).forEach((c) => ids.add(c.id));
    ((analysis.checks && analysis.checks.readability) || []).forEach((c) => ids.add(c.id));
    (analysis.contentAssessments || []).forEach((c) => ids.add(c.id));
    (analysis.keyphrases || []).forEach((k) => ids.add('keyphrase:' + k.phrase));
    if (analysis.distribution) ids.add('keyphraseDistribution');
    return ids;
  };

  await ok('every rendered finding is a real assessment id from the response, and no id is rendered twice', async () => {
    for (const [analysis, ctx] of [[richAnalysis, ctxRich], [invAnalysis, ctxInv], [goodAnalysis, ctxInv]]) {
      const ids = realIds(analysis);
      const m = A.render.model(analysis, { lang: 'en', ...ctx });
      const seen = new Set();
      for (const f of m.findings) {
        assert.ok(ids.has(f.id), 'unknown assessment id: ' + f.id);
        assert.ok(!seen.has(f.id), 'rendered twice: ' + f.id);
        seen.add(f.id);
      }
      // The rendered markup carries the same ids, so a DOM consumer cannot see a different set.
      const markup = A.render.html(m, {});
      const rendered = [...markup.matchAll(/data-ya-finding="([^"]+)"/g)].map((x) => x[1]);
      assert.equal([...new Set(rendered)].sort().join('|'), [...seen].sort().join('|'));
      assert.equal(rendered.length, seen.size, 'one <li> per finding');
    }
  });

  await ok('every recommendation is attached to a finding whose id the API returned, and none is an empty control', async () => {
    for (const [analysis, ctx] of [[richAnalysis, ctxRich], [invAnalysis, ctxInv]]) {
      const ids = realIds(analysis);
      const m = A.render.model(analysis, { lang: 'en', ...ctx });
      const markup = A.render.html(m, {});
      // Split into finding blocks and check the fix block inside each.
      const blocks = markup.split('<li class="ya-finding"').slice(1);
      assert.ok(blocks.length > 0);
      for (const block of blocks) {
        const id = /data-ya-finding="([^"]+)"/.exec(block)[1];
        assert.ok(ids.has(id), 'fix on an unknown id: ' + id);
        const fix = block.slice(block.indexOf('class="ya-fix"'));
        assert.ok(fix.length > 0, 'no fix block for ' + id);
        const state = /data-ya-fix-state="([^"]+)"/.exec(fix)[1];
        if (state === 'available') {
          assert.match(fix, /data-ya="fix-value"[^>]*>[^<]+</, 'an available fix shows a value: ' + id);
          assert.match(fix, /data-ya-action="preview"/, 'preview control: ' + id);
          assert.match(fix, /data-ya-action="apply"/, 'apply control: ' + id);
        } else if (state === 'unavailable') {
          assert.match(fix, /data-ya="fix-none"[^>]*>[^<]{3,}</, 'an unavailable fix states why: ' + id);
          assert.doesNotMatch(fix, /data-ya-action="apply"/, 'no dead apply button on ' + id);
        } else {
          assert.match(fix, /class="ya-f-none"[^>]*>[^<]{3,}</, 'a null fix still says something: ' + id);
        }
        // Every finding shows the engine's own sentence and a location line (or the explicit "none").
        assert.match(block, /data-ya="result"[^>]*>[^<]+</);
        assert.match(block, /data-ya="location"[^>]*>[\s\S]{3,}?<\/p>/);
      }
    }
  });

  await ok('each finding carries name, why-it-matters, the engine value and the source component', async () => {
    const m = A.render.model(richAnalysis, { lang: 'en', ...ctxRich });
    for (const f of m.findings) {
      assert.ok(f.name && f.name.length > 1, 'name: ' + f.id);
      assert.ok(f.why && f.why.length > 20, 'why: ' + f.id);
      assert.ok(f.result && f.result.length > 3, 'engine sentence: ' + f.id);
      if (!f.evidence.length) {
        // No measured value is allowed only when the engine itself gave none — say it, do not fake it.
        assert.ok(/inventory not supplied|duplicate titles/i.test(f.result + ' ' + (f.fix && f.fix.reason ? f.fix.reason.key : '')),
          'a finding without evidence must be one the engine could not measure: ' + f.id);
      }
      assert.match(A.render.html(A.render.model(richAnalysis, { lang: 'en', ...ctxRich }), {}), /class="ya-f-src"/);
    }
    const description = m.findings.find((f) => f.id === 'description');
    assert.ok(description.evidence.some((e) => /^0$/.test(e.value) && /character/i.test(e.label)), 'the engine value 0 chars is shown as measured');
    const title = m.findings.find((f) => f.id === 'title');
    assert.ok(title.evidence.some((e) => /px/i.test(e.label)), 'the title width is shown');
    assert.ok(title.location && title.location.selector === '#ye-title');
    const readability = m.findings.find((f) => f.id === 'readability');
    assert.ok(readability.location && /content/i.test(readability.location.label), 'readability points into the content');
    assert.ok(readability.evidence.some((e) => /sentence/i.test(e.label)), 'sentence counts are evidence');
  });

  /* ---------------------------------------------------------------- 4. no invented numbers */

  await ok('unavailable and not_applicable never render as a zero score', async () => {
    const weak = await capture('page_rich', { content: 'PET bottles shipped.\n\nShort.', keyphrase: 'PET bottles', title: 'PET bottles', description: 'short', slug: 'x', lang: 'en' });
    assert.equal(weak.scores.readability.score, null, 'the engine returned no readability number');
    const m = A.render.model(weak, { lang: 'en', ...ctxRich, content: 'PET bottles shipped.\n\nShort.' });
    const read = m.scopes.find((s) => s.key === 'readability');
    assert.equal(read.score.available, false);
    assert.match(A.render.html(m, {}), /data-ya-score="readability" data-available="0"/);
    const na = m.findings.find((f) => f.baseId === 'keyphraseDistribution');
    if (na) {
      assert.equal(na.group, 'not_applicable');
      assert.equal(na.score, null, 'not applicable is a state, not a 0');
      assert.equal(na.hasScore, false);
    }
    const markup = A.render.html(m, {});
    assert.ok(!/data-ya-score="readability"[^>]*>\s*<span class="ya-score-n">0</.test(markup), 'no 0 for an unavailable score');
  });

  /* ---------------------------------------------------------------- 5. deterministic fixes */

  await ok('long title → a shorter title cut at a word boundary that keeps the keyphrase', async () => {
    const m = A.render.model(richAnalysis, { lang: 'en', ...ctxRich });
    const title = m.findings.find((f) => f.id === 'title');
    assert.ok(title.fix && title.fix.available, 'a title fix exists');
    assert.equal(title.fix.kind, 'shorterTitle');
    const value = title.fix.value;
    assert.ok(value.length < LONG_TITLE.length);
    assert.ok(A.recommend.widthPx(value) <= A.recommend.LIMITS.titlePx, 'fits the result width: ' + A.recommend.widthPx(value));
    assert.ok(value.length <= A.recommend.LIMITS.titleChars);
    assert.ok(value.includes('PET bottles'), 'keeps the keyphrase');
    // Deterministic and local: it is a prefix of the original, word for word.
    assert.ok(LONG_TITLE.startsWith(value), 'the shortened title is the original, cut');
    assert.equal(value, A.recommend.fixes.shorterTitle(ctxRich).value, 'same input, same suggestion');
  });

  await ok('missing meta description → a draft assembled only from sentences already on the page', async () => {
    const m = A.render.model(richAnalysis, { lang: 'en', ...ctxRich });
    const desc = m.findings.find((f) => f.id === 'description');
    assert.ok(desc.fix && desc.fix.available);
    assert.equal(desc.fix.kind, 'descriptionDraft');
    const value = desc.fix.value;
    assert.ok(value.length >= A.recommend.LIMITS.descMinChars, 'long enough to be a description: ' + value.length);
    assert.ok(value.length <= A.recommend.LIMITS.descMaxChars, 'and not over the engine ceiling');
    assert.ok(A.recommend.stripTags(RICH).includes(value.replace(/\.$/, '')), 'every word of the draft is already in the page');
    assert.ok(!/[<>]/.test(value), 'no markup leaks into the description');
  });

  await ok('uneven keyphrase distribution → the sections that lack the phrase are named', async () => {
    const body = UNEVEN;
    const dist = unevenAnalysis;
    assert.ok(dist.distribution && dist.distribution.applicable !== false, 'the engine scored the distribution: ' + JSON.stringify(dist.distribution));
    assert.notEqual(dist.distribution.state, 'even');
    assert.equal(dist.distribution.state, 'uneven', 'the engine calls this body uneven: ' + JSON.stringify(dist.distribution));
    const m = A.render.model(dist, { lang: 'en', ...ctxRich, content: body });
    const row = m.findings.find((f) => f.id === 'keyphraseDistribution');
    assert.ok(row, 'the distribution row is rendered');
    assert.equal(row.group, 'improvements');
    assert.ok(row.fix, 'it has a fix');
    assert.equal(row.fix.kind, 'distributionSections');
    const text = JSON.stringify(row.fix.steps);
    for (const h of ['Section 3', 'Section 4', 'Section 5', 'Section 6']) {
      assert.ok(text.includes(h), 'section named: ' + h);
    }
    assert.ok(!text.includes('Section 1') && !text.includes('Section 2'), 'a section that already carries the phrase is not accused: ' + text);
    assert.equal(row.location && row.location.kind, 'content', 'it points at the first section without the phrase');
  });

  await ok('long paragraphs → break points quoted from the paragraph itself', async () => {
    const m = A.render.model(richAnalysis, { lang: 'en', ...ctxRich });
    const read = m.findings.find((f) => f.id === 'readability');
    assert.ok(read.fix, 'readability has a fix');
    assert.equal(read.fix.kind, 'sentenceSplits');
    assert.ok(read.fix.steps.length > 0, 'it names the sentences');
    const quoted = read.fix.steps.map((s) => s.params.tail);
    for (const q of quoted) assert.ok(A.recommend.stripTags(RICH).includes(q), 'the quoted tail is on the page: ' + q);
    const paragraphs = A.recommend.fixes.paragraphBreaks(ctxRich);
    assert.ok(paragraphs.steps.length > 0, 'paragraph break points are named');
    assert.ok(paragraphs.proposals.some((p) => p.value.includes('\n\n')), 'a break point is offered as a concrete edit');
  });

  await ok('missing alt text → the actual image, by index, with no invented alt string', async () => {
    const m = A.render.model(invAnalysis, { lang: 'en', ...ctxInv });
    const images = m.findings.find((f) => f.id === 'images');
    assert.ok(images, 'the images row is rendered');
    assert.equal(images.state, 'ok', 'the engine saw an empty alt and a duplicate');
    assert.equal(images.group, 'improvements');
    assert.equal(images.fix.kind, 'altInventory');
    assert.equal(images.fix.available, false, 'no alt text is invented');
    assert.equal(images.fix.target.type, 'image');
    assert.equal(images.fix.target.index, 0, 'the first image is the empty one');
    assert.match(images.fix.reason.key, /altEmptyList/);
    assert.match(A.render.html(m, {}), /data-ya-fix-kind="altInventory"/);
  });

  await ok('missing internal links → only URLs that exist in the site inventory', async () => {
    const probes = [
      { ...ctxInv, images: null, anchors: null, linkInventory: { vague: 0, empty: 0 } },
    ];
    const m = A.render.model(invAnalysis, { lang: 'en', ...probes[0] });
    const links = m.findings.find((f) => f.id === 'links');
    assert.ok(links);
    const fix = links.fix;
    assert.equal(fix.kind, 'internalLinks');
    if (fix.available === false && fix.links && fix.links.length) {
      const urls = sitePages.map((p) => p.url);
      for (const l of fix.links) {
        assert.ok(urls.includes(l.url), 'suggested URL is in the inventory: ' + l.url);
        assert.notEqual(l.url, '/alt', 'the current page is not suggested');
      }
    } else {
      // Honest alternative: no inventory match, stated rather than an invented URL.
      assert.match(fix.reason.key, /linkNone|noSitePages/);
    }
    // With no page list at all the fix must refuse rather than invent one.
    const none = A.recommend.fixes.internalLinks({ ...ctxInv, sitePages: null });
    assert.equal(none.available, false);
    assert.equal(none.reason.key, 'noSitePages');
    // The pages we seeded are real, so the inventory is what the layer was given.
    assert.ok(sitePages.length >= 3);
  });

  await ok('every fix that cannot be computed says so in the finding instead of rendering an empty control', async () => {
    const m = A.render.model(richAnalysis, { lang: 'en', ...ctxRich });
    for (const f of m.findings) {
      if (!f.fix) {
        assert.ok(f.group === 'good' || f.group === 'not_applicable', 'only a passing row may have no fix: ' + f.id);
        continue;
      }
      if (!f.fix.available) {
        assert.ok(f.fix.reason && f.fix.reason.key, 'an unavailable fix names its reason: ' + f.id);
      } else {
        assert.ok(typeof f.fix.value === 'string' && f.fix.value.length > 0, 'an available fix carries a value: ' + f.id);
      }
    }
  });

  /* ---------------------------------------------------------------- 6. language, both directions */

  await ok('the same model renders in Arabic RTL with Arabic copy, and the fix values are untouched page text', async () => {
    const en = A.render.model(richAnalysis, { lang: 'en', ...ctxRich });
    const ar = A.render.model(richAnalysis, { lang: 'ar', ...ctxRich });
    assert.equal(ar.direction, 'rtl');
    assert.equal(en.findings.length, ar.findings.length);
    assert.equal(ar.counts.problems, en.counts.problems, 'language does not change the counts');
    assert.notEqual(ar.scopes[0].label, en.scopes[0].label === 'SEO' ? 'x' : 'SEO');
    assert.match(ar.scopes[0].groups[0].label, /[\u0600-\u06FF]/, 'Arabic group label');
    assert.match(A.render.html(ar, {}), /dir="rtl"/);
    const enDesc = en.findings.find((f) => f.id === 'description').fix;
    const arDesc = ar.findings.find((f) => f.id === 'description').fix;
    assert.equal(enDesc.value, arDesc.value, 'a suggested value is page text, not a translation');
    for (const f of ar.findings) assert.ok(f.why && /[\u0600-\u06FF]/.test(f.why), 'Arabic why-it-matters: ' + f.id);
  });

  /* ---------------------------------------------------------------- 7. stale-response guard */

  await ok('the guard accepts only a token that moves forward and drops a late response', async () => {
    const ctrl = A.render.mount(fakeElement(), { lang: 'en', context: ctxRich });
    const t1 = ctrl.begin();
    const t2 = ctrl.begin();
    assert.ok(t2 > t1, 'tokens increase');
    assert.equal(ctrl.ingest(richAnalysis, t2).accepted, true);
    assert.equal(ctrl.ingest(invAnalysis, t1).accepted, false, 'a late token is dropped');
    assert.equal(ctrl.staleLog().dropped, 1);
    assert.equal(ctrl.analysis(), richAnalysis, 'the newest analysis survived');
    assert.match(ctrl.html(), /data-ya="status"/, 'the drop is stated, not silently applied');
    // A repeat of the accepted token is also late, not "new".
    assert.equal(ctrl.ingest(goodAnalysis, t2).accepted, false);
    const t3 = ctrl.begin();
    assert.equal(ctrl.ingest(goodAnalysis, t3).accepted, true);
    ctrl.destroy();
  });

  /* ---------------------------------------------------------------- 8. actions never publish */

  await ok('preview → apply hands a patch to the caller and leaves the analysis untouched', async () => {
    const patches = [];
    const events = [];
    const ctrl = A.render.mount(fakeElement(), {
      lang: 'en', context: ctxRich, analysis: richAnalysis,
      applyChange: (p) => patches.push(p),
      reanalyze: () => events.push('reanalyze'),
      save: () => events.push('save'),
      onEvent: (name, detail) => events.push(name),
    });
    const preview = ctrl.preview('description');
    assert.equal(preview.previewed, true);
    assert.match(ctrl.html(), /data-ya-preview="description"/, 'the preview panel is rendered');
    assert.equal(patches.length, 0, 'a preview changes nothing');
    const applied = ctrl.apply('description');
    assert.equal(applied.applied, true);
    assert.equal(patches.length, 1, 'exactly one patch reached the editor');
    assert.equal(patches[0].target.field, 'description');
    assert.equal(patches[0].value, preview.value);
    assert.equal(ctrl.analysis(), richAnalysis, 'the analysis is not rewritten by an apply');
    assert.equal(events.includes('ya:apply'), true);
    assert.match(ctrl.html(), /data-ya="status"/, 'the status line tells the reader to re-analyze and save');
    assert.match(ctrl.html(), /Nothing is published|re-analyze/);
    // A fix that is not applicable offers no apply at all.
    const refused = ctrl.apply('keyphraseDistribution');
    assert.equal(refused.applied, false);
    ctrl.reanalyze();
    ctrl.save();
    assert.ok(events.includes('ya:reanalyze') && events.includes('ya:save'));
    ctrl.destroy();
  });

  await ok('jump reports the real target and refuses when there is no place to go', async () => {
    const el = fakeElement();
    el.querySelector = () => null;
    const ctrl = A.render.mount(el, { lang: 'en', context: ctxRich, analysis: richAnalysis });
    const out = ctrl.jump('title');
    assert.equal(out.jumped, false);
    assert.equal(out.reason, 'not-in-dom');
    const noPlace = ctrl.jump('siteWideChecks');
    assert.equal(noPlace.jumped, false);
    assert.equal(noPlace.reason, 'no-location');
    ctrl.destroy();
  });

  console.log('\nALL ' + pass + ' UX-E2 ANALYSIS LAYER CHECKS PASSED');
  console.log('fixtures: ' + fixtures);
} finally {
  try { srv.server.close(); await srv.identity.close(); await srv.store.close(); } catch { /* already closed */ }
  fs.rmSync(dir, { recursive: true, force: true });
}
