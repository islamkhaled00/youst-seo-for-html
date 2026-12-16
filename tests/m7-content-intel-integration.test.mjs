#!/usr/bin/env node
/**
 * Content intelligence as a product surface: the report layer over `content-intel.mjs`.
 *
 * What this suite pins down:
 *   - a single page produces rows a route can render, carrying the real extracted terms,
 *     phrases and topics (not just "a non-empty array")
 *   - a 3-page inventory produces duplicate-title and orphan rows, each with the state the
 *     module reported: `confirmed` for the duplicate titles and for the orphans when the link
 *     inventory was supplied, `needs_site` when it was not
 *   - a 1-page inventory never produces a site claim
 *   - a heuristic is never upgraded to a fact, and a score exists only where the module
 *     measured a share
 *   - tenant isolation: the report reads exactly url/title/description/content from a page
 *     object, and no other field reaches the output
 *   - the technical validators (hreflang, breadcrumbs, Product, FAQ, HowTo, link counters)
 *     join the same row shape with the same state discipline
 *
 * No network, no clock, no randomness — and the modules under test use none either.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const lib = (name) => pathToFileURL(path.join(here, '..', 'packages/rankmadar-core/src/lib', name)).href;
const report = await import(lib('content-intel-report.mjs'));
const ci = await import(lib('content-intel.mjs'));

let n = 0;
const ok = (name, fn) => {
  fn();
  n++;
  console.log('\u2713', name);
};

const ALLOWED_STATES = new Set(['confirmed', 'heuristic', 'needs_site', 'not_applicable', 'unsupported']);
const byId = (rows, id) => {
  const r = rows.find((x) => x.id === id);
  assert.ok(r, 'missing row ' + id + ' in ' + rows.map((x) => x.id).join(','));
  return r;
};

// ---------------------------------------------------------------------------
// fixtures — real text, so a real term has to come out
// ---------------------------------------------------------------------------

const PET = 'PET bottle export drives the Alexandria plant forward. PET bottle export grew again this year for us. '
  + 'Our PET bottle export line runs daily without stops. The team audits every PET bottle export batch before shipping.';

const AR = [
  'تُشحن العبوات المعتمدة إلى أوروبا كل أسبوع، وكل دفعة تُراجَع قبل الشحن من الإسكندرية.',
  'وتُحفظ سجلات المراجعة مع البضاعة حتى يمكن تتبع كل شحنة بدقة۔ هل تغطي العبوات جميع الأسواق؟ نعم، تغطي العبوات أسواق أوروبا والخليج.',
  'تُصنع العبوات من بلاستيك معاد تدويره، وكل العبوات تحمل رمز إعادة التدوير. كما تخضع العبوات لاختبار الضغط قبل الشحن.',
].join('\n\n');

const PAGE = { url: '/pet-bottle-export/', title: 'PET bottle export', description: 'PET bottle export from Alexandria.', content: PET };

const SITE = [
  { url: '/a/', title: 'PET bottle export', description: 'Same description', content: PET },
  { url: '/b/', title: 'PET bottle export', description: 'Same description', content: 'Our catalogue lists nozzles, seals and pressure gauges for the filling line, priced in Egyptian pounds.' },
  { url: '/c/', title: 'Spare parts catalogue', description: 'Nozzles, seals, gauges.', content: 'Spare parts ship from the warehouse in Cairo within two working days, with a printed record for every order.' },
];

const LINKS = { '/a/': ['/b/'] };

const stateOf = (rows, id) => byId(rows, id).state;

// ---------------------------------------------------------------------------
// tenant isolation
// ---------------------------------------------------------------------------

ok('projectPage reads exactly url/title/description/content', () => {
  assert.deepEqual(report.READ_FIELDS, ['url', 'title', 'description', 'content']);
  const page = {
    url: '/a/', title: 'T', description: 'D', content: 'C',
    tenantId: 'tenant-42', secret: 's3cret', sessionId: 'sess-1', token: 'tok', html: '<p>x</p>', links: ['/b/'],
  };
  const projected = report.projectPage(page);
  assert.deepEqual(projected, { url: '/a/', title: 'T', description: 'D', content: 'C' });
  assert.deepEqual(Object.keys(projected).sort(), ['content', 'description', 'title', 'url']);
  assert.equal(report.projectPage(null), null);
  assert.equal(report.projectPage('a string'), null);
  assert.equal(report.projectPage({ tenantId: 't1' }), null, 'a page with none of the four fields projects to nothing');
});

ok('no tenant field reaches the report output', () => {
  const tainted = {
    ...PAGE,
    tenantId: 'TENANT-SENTINEL-9f2',
    secret: 'SECRET-SENTINEL-4a1',
    session: 'SESSION-SENTINEL-7c3',
    cookies: 'COOKIE-SENTINEL-1b8',
    raw: { tenant: 'RAW-SENTINEL-2d4' },
  };
  const merged = report.buildContentIntelReport({
    page: tainted,
    pages: [{ ...tainted, url: '/x/' }, { ...SITE[2], tenantId: 'TENANT-SENTINEL-9f2' }],
  });
  const json = JSON.stringify(merged);
  for (const sentinel of ['TENANT-SENTINEL', 'SECRET-SENTINEL', 'SESSION-SENTINEL', 'COOKIE-SENTINEL', 'RAW-SENTINEL', 'tenantId', 'cookies']) {
    assert.equal(json.includes(sentinel), false, 'report leaked ' + sentinel);
  }
  assert.deepEqual(merged.reads, ['url', 'title', 'description', 'content']);
  // The link inventory is an explicit argument, never read off a page object.
  const leaked = report.reportSite([{ url: '/a/', content: PET, links: ['/b/'] }, { url: '/b/', content: PET }]);
  assert.equal(stateOf(leaked.rows, 'site/orphan-pages'), 'needs_site', 'page.links must not be used implicitly');
});

// ---------------------------------------------------------------------------
// one page
// ---------------------------------------------------------------------------

ok('one page: the row set a route attaches', () => {
  const rep = report.reportPage(PAGE);
  assert.equal(rep.state, 'confirmed');
  const ids = rep.rows.map((r) => r.id);
  for (const id of ['content/segmentation', 'content/terms', 'content/phrases', 'content/topics', 'content/coverage', 'content/repeated-paragraphs']) {
    assert.ok(ids.includes(id), 'missing ' + id);
  }
  assert.equal(new Set(ids).size, ids.length, 'one row per finding, no duplicates');
});

ok('terms row carries a real extracted term with its real count', () => {
  const rep = report.reportPage(PAGE);
  const terms = byId(rep.rows, 'content/terms');
  assert.equal(terms.state, 'confirmed');
  const pet = terms.items.find((t) => t.stem === 'pet');
  assert.ok(pet, 'the term "PET" is in the content 4 times and must survive extraction: ' + JSON.stringify(terms.items.slice(0, 4)));
  assert.equal(pet.count, 4);
  assert.equal(pet.term, 'PET');
  assert.ok(pet.tfPct > 0);
  assert.equal(terms.count, rep.terms.length);
  assert.match(terms.detail, /PET/);
  assert.equal(terms.score, null, 'a term count is not a score');
});

ok('phrases row carries the repeated phrase, not just a count', () => {
  const rep = report.reportPage(PAGE);
  const phrases = byId(rep.rows, 'content/phrases');
  const top = phrases.items.find((p) => /^PET bottle export$/i.test(p.phrase));
  assert.ok(top, 'the phrase repeated 4 times must be reported: ' + JSON.stringify(phrases.items));
  assert.equal(top.count, 4);
  assert.equal(top.words, 3);
});

ok('topics row is heuristic and ordered phrase-first', () => {
  const rep = report.reportPage(PAGE);
  const topics = byId(rep.rows, 'content/topics');
  assert.equal(topics.state, 'heuristic', 'a ranking by repeat weight is a judgement, not a fact');
  assert.equal(topics.score, null);
  assert.ok(topics.items.length > 0);
  assert.equal(topics.items[0].kind, 'phrase', JSON.stringify(topics.items));
  assert.equal(topics.items[0].topic, 'PET bottle export');
  assert.match(topics.detail, /not by meaning/);
});

ok('coverage row scores the measured share and names the basis', () => {
  const rep = report.reportPage({ ...PAGE, content: PET + '\n\n' + 'Delivery terms are agreed with each bottler before the season starts.' }, { keyphrase: 'PET bottle export' });
  const coverage = byId(rep.rows, 'content/coverage');
  assert.equal(coverage.state, 'confirmed');
  assert.equal(coverage.score, 50, '1 of 2 paragraphs contains the keyphrase');
  assert.match(coverage.scoreBasis, /1 of 2/);
  assert.equal(coverage.count, 1);
});

ok('Arabic content produces a real Arabic term and phrase', () => {
  const rep = report.reportPage({ url: '/ar/', title: 'العبوات', description: 'وصف', content: AR }, { keyphrase: 'العبوات' });
  assert.equal(rep.lang, 'ar');
  const terms = byId(rep.rows, 'content/terms');
  const packing = terms.items.find((t) => t.term === 'العبوات');
  assert.ok(packing, JSON.stringify(terms.items.slice(0, 4)));
  assert.equal(packing.count, 6);
  const phrases = byId(rep.rows, 'content/phrases');
  assert.ok(phrases.items.some((p) => p.phrase === 'قبل الشحن'), JSON.stringify(phrases.items));
  assert.equal(byId(rep.rows, 'content/coverage').score, 100);
});

ok('a page with no content claims nothing', () => {
  const rep = report.reportPage({ url: '/empty/', title: 'Title only' });
  assert.equal(rep.state, 'not_applicable');
  for (const r of rep.rows) {
    assert.ok(['not_applicable', 'unsupported'].includes(r.state), r.id + ' claimed ' + r.state + ' without content');
    assert.equal(r.score, null);
  }
  const terms = byId(rep.rows, 'content/terms');
  assert.match(terms.detail, /content is missing/);
});

// ---------------------------------------------------------------------------
// site rows
// ---------------------------------------------------------------------------

ok('3 pages: duplicate title is confirmed, with the pages it found', () => {
  const site = report.reportSite(SITE, { links: LINKS });
  assert.equal(site.state, 'confirmed');
  const dup = byId(site.rows, 'site/duplicate-titles');
  assert.equal(dup.state, 'confirmed');
  assert.equal(dup.count, 1);
  assert.deepEqual(dup.items[0].urls, ['/a/', '/b/']);
  assert.match(dup.detail, /1 title/);
  const desc = byId(site.rows, 'site/duplicate-descriptions');
  assert.equal(desc.state, 'confirmed');
  assert.deepEqual(desc.items[0].urls, ['/a/', '/b/']);
});

ok('3 pages: orphans are confirmed when the link inventory is supplied', () => {
  const site = report.reportSite(SITE, { links: LINKS });
  const orphans = byId(site.rows, 'site/orphan-pages');
  assert.equal(orphans.state, 'confirmed');
  assert.deepEqual(site.orphans.sort(), ['/a/', '/c/'], 'only /b/ has an inbound link from a supplied page');
  assert.equal(orphans.count, 2);
  assert.equal(orphans.score, 33.3, '1 of 3 pages has an inbound internal link');
  assert.match(orphans.scoreBasis, /1 of 3/);
  const cornerstone = byId(site.rows, 'site/cornerstone-hints');
  assert.equal(cornerstone.state, 'heuristic');
  assert.deepEqual(cornerstone.items.map((c) => c.url), ['/b/']);
});

ok('3 pages without a link inventory: orphan stays needs_site', () => {
  const site = report.reportSite(SITE);
  const orphans = byId(site.rows, 'site/orphan-pages');
  assert.equal(orphans.state, 'needs_site', 'without links no orphan claim is allowed');
  assert.equal(orphans.score, null);
  assert.equal(orphans.count, 0);
  assert.match(orphans.detail, /internal links were supplied for 0/);
});

ok('1 page: every site row is needs_site except the declared unsupported one', () => {
  const site = report.reportSite([SITE[0]]);
  assert.equal(site.state, 'needs_site');
  for (const r of site.rows) {
    if (r.id === 'site/semantic-similarity') {
      assert.equal(r.state, 'unsupported');
      continue;
    }
    assert.equal(r.state, 'needs_site', r.id + ' claimed ' + r.state + ' with one page');
    assert.equal(r.score, null, r.id + ' was scored without an inventory');
  }
  assert.equal(byId(site.rows, 'site/duplicate-titles').count, 0);
});

ok('0 pages, a string and an object all stay needs_site', () => {
  for (const bad of [[], 'x', 42, {}, null, undefined]) {
    const site = report.reportSite(bad);
    assert.equal(site.state, 'needs_site', JSON.stringify(bad));
    assert.equal(site.rows.some((r) => r.state === 'confirmed'), false, 'a site claim was made from ' + JSON.stringify(bad));
    assert.equal(site.usablePages, 0);
  }
  const two = report.reportSite([SITE[0], { notAPage: true }, null]);
  assert.equal(two.usablePages, 1, 'non-page entries are ignored, not counted');
  assert.equal(two.state, 'needs_site');
});

ok('a heuristic site row is never upgraded and never scored', () => {
  const site = report.reportSite([
    { url: '/n1/', title: 'A', description: 'a', content: PET },
    { url: '/n2/', title: 'B', description: 'b', content: PET.replace('Alexandria', 'Cairo') },
  ], { links: { '/n1/': ['/n2/'], '/n2/': ['/n1/'] } });
  const near = byId(site.rows, 'site/near-duplicate-content');
  assert.equal(near.state, 'heuristic', 'lexical overlap is not proof of duplication');
  assert.equal(near.score, null);
  assert.ok(near.items.length >= 1);
  assert.ok(near.items[0].similarity > 0 && near.items[0].similarity <= 1);
  assert.equal(byId(site.rows, 'site/keyword-cannibalization').state, 'heuristic');
  assert.equal(byId(site.rows, 'site/keyword-cannibalization').score, null);
  assert.equal(byId(site.rows, 'site/duplicate-content').state, 'confirmed');
});

// ---------------------------------------------------------------------------
// row contract
// ---------------------------------------------------------------------------

ok('every row carries the product row shape', () => {
  const merged = report.buildContentIntelReport({
    page: PAGE,
    pages: SITE,
    links: LINKS,
    technical: {
      hreflang: [{ lang: 'ar', url: '/ar/' }, { lang: 'ar', url: '/ar-eg/' }],
      breadcrumb: [{ name: 'Home', url: '/' }, { name: 'Products', url: '/products/' }],
      product: { name: 'Bottle', image: '/i.png', offers: { price: '10', priceCurrency: 'EGP' } },
      faq: [{ q: 'Is it food safe?', a: 'Yes, it is certified food safe.' }],
      howto: [{ name: 'Fill', text: 'Fill the bottle.' }, { name: 'Cap', text: 'Cap it.' }],
      links: { links: [{ href: '/a/', text: 'Our catalogue' }, { href: 'https://other.example/x', text: 'click here' }], linkOptions: { siteHost: 'https://example.com' } },
    },
  });
  assert.ok(merged.rows.length >= 25, 'expected the content, site and technical rows: ' + merged.rows.length);
  assert.equal(merged.rows.length, merged.counts.rows);
  assert.ok(merged.technical.rows.length >= 8, 'technical rows: ' + merged.technical.rows.length);
  const ids = merged.rows.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length, 'one row per finding across the whole report');
  for (const row of merged.rows) {
    assert.equal(typeof row.id, 'string');
    assert.ok(row.id.length > 0);
    assert.ok(ALLOWED_STATES.has(row.state), row.id + ' has state ' + row.state);
    assert.equal(typeof row.detail, 'string');
    assert.ok(row.detail.length > 0, row.id + ' has no detail');
    assert.equal(typeof row.recommendation, 'string');
    assert.ok(row.recommendation.length > 0, row.id + ' has no recommendation');
    assert.equal(typeof row.limitation, 'string');
    assert.ok(row.limitation.length > 0, row.id + ' has no limitation');
    assert.equal(row.engine, 'content-intel');
    assert.ok(['content', 'site', 'technical'].includes(row.category), row.id + ' category ' + row.category);
    assert.ok(row.score === null || (typeof row.score === 'number' && row.score >= 0 && row.score <= 100), row.id + ' score ' + row.score);
    if (row.score === null) assert.equal(row.scoreBasis, null, row.id + ' has a basis without a score');
    if (row.score !== null) assert.equal(typeof row.scoreBasis, 'string', row.id + ' has a score without a basis');
    assert.ok(['good', 'ok', 'bad'].includes(row.rating), row.id + ' rating ' + row.rating);
  }
  assert.deepEqual(merged.counts.rows, merged.rows.length);
  const summed = merged.counts.confirmed + merged.counts.heuristic + merged.counts.needs_site + merged.counts.not_applicable + merged.counts.unsupported;
  assert.equal(summed, merged.counts.rows, 'the state counts must cover every row');
  assert.equal(merged.state, 'confirmed');
  assert.equal(merged.claimsRichResult, undefined, 'the top-level report claims no rich result');
  assert.equal(merged.technical.claimsRichResult, false);
});

ok('the merged report needs no second analysis', () => {
  const merged = report.buildContentIntelReport({ page: PAGE, pages: SITE, links: LINKS });
  const termsRow = byId(merged.rows, 'content/terms');
  assert.equal(termsRow.items, merged.content.page.terms, 'the row carries the same array the analysis produced');
  assert.ok(merged.content.page.coverage.primaryPhrase, 'the derived keyphrase is exposed for the route');
  assert.equal(merged.content.site.usablePages, 3);
  assert.equal(merged.content.page.rows.filter((r) => r.category === 'content').length, merged.content.page.rows.length);
  const none = report.buildContentIntelReport({});
  assert.equal(none.state, 'needs_site');
  assert.deepEqual(none.rows, []);
  assert.equal(none.counts.rows, 0);
});

ok('the same input produces byte-identical rows', () => {
  const build = () => report.buildContentIntelReport({ page: PAGE, pages: SITE, links: LINKS, technical: { hreflang: [{ lang: 'en', url: '/en/' }] } });
  assert.equal(JSON.stringify(build()), JSON.stringify(build()));
  assert.equal(report.buildContentIntelReport({ page: PAGE }).deterministic, true);
});

// ---------------------------------------------------------------------------
// technical rows through the same surface
// ---------------------------------------------------------------------------

ok('a technical problem becomes a confirmed row with a limitation', () => {
  const tech = report.reportTechnical({
    hreflang: [
      { lang: 'en', url: '/en/' },
      { lang: 'en', url: '/en-gb/' },
      { lang: 'fr', url: '/en/' },
    ],
    hreflangOptions: { selfUrl: '/en/', pageLang: 'en' },
  });
  const conflict = byId(tech.rows, 'hreflang/conflicting-language');
  assert.equal(conflict.state, 'confirmed');
  assert.equal(conflict.category, 'technical');
  assert.match(conflict.detail, /en -> /);
  assert.match(conflict.limitation, /knownLanguages|registry/);
  assert.equal(conflict.score, null);
  assert.deepEqual(tech.checked, ['hreflang']);
  assert.equal(tech.jsonLd.breadcrumb, null);
});

ok('an absent technical input is skipped, never stubbed', () => {
  const tech = report.reportTechnical({});
  assert.deepEqual(tech.rows, []);
  assert.deepEqual(tech.checked, []);
  assert.equal(tech.state, undefined, 'nothing to report is not a state');
  const onlyProduct = report.reportTechnical({ product: { name: 'X' } });
  assert.deepEqual(onlyProduct.checked, ['product']);
  assert.equal(byId(onlyProduct.rows, 'product/offers').state, 'confirmed');
  assert.equal(onlyProduct.results.product.claimsRichResult, false);
});

ok('a validated builder exposes JSON-LD, an invalid one exposes none', () => {
  const tech = report.reportTechnical({
    breadcrumb: [{ name: 'Home', url: 'https://ex.com/' }, { name: 'Products', url: 'https://ex.com/products/' }],
    faq: [{ q: 'Is it food safe?', a: 'Yes, it is certified food safe.' }],
    howto: [{ name: 'Fill', text: 'Fill the bottle.' }, { name: 'Cap', text: 'Cap it.' }],
    howtoOptions: { name: 'Bottle a batch' },
  });
  assert.equal(tech.jsonLd.breadcrumb['@type'], 'BreadcrumbList');
  assert.equal(tech.jsonLd.faq['@type'], 'FAQPage');
  assert.equal(tech.jsonLd.howto['@type'], 'HowTo');
  const bad = report.reportTechnical({ breadcrumb: [{ name: 'Home' }, { url: '/products/' }] });
  assert.equal(bad.jsonLd.breadcrumb, null, 'incomplete markup must not be shipped');
  assert.equal(byId(bad.rows, 'breadcrumb/missing-name').state, 'confirmed');
  assert.equal(byId(bad.rows, 'breadcrumb/missing-url').state, 'confirmed');
});

ok('link counts reach the report with the internal/external split', () => {
  const tech = report.reportTechnical({
    links: [{ href: '/a/', text: 'Catalogue' }, { href: 'https://other.example/x', text: 'Read more' }, { href: '', text: '' }],
    linkOptions: { siteHost: 'https://example.com' },
  });
  assert.deepEqual(tech.results.links.counts, { total: 3, internal: 1, external: 1, empty: 1, nonpage: 0, emptyText: 0, vague: 1 });
  assert.equal(byId(tech.rows, 'links/internal-external').state, 'confirmed');
  assert.equal(byId(tech.rows, 'links/vague-anchor').state, 'heuristic', 'a generic label is a judgement');
  assert.equal(byId(tech.rows, 'links/anchor-text').state, 'confirmed');
  assert.equal(tech.rows.filter((r) => r.id === 'links/anchor-text').length, 1, 'no duplicate anchor rows');
});

// ---------------------------------------------------------------------------
// states module-wide
// ---------------------------------------------------------------------------

ok('every row of every surface uses the five documented states', () => {
  const sets = [
    report.reportPage(PAGE).rows,
    report.reportPage({ url: '/x/' }).rows,
    report.reportSite(SITE, { links: LINKS }).rows,
    report.reportSite([]).rows,
    report.reportTechnical({
      hreflang: [{ lang: 'ar', url: '/ar/' }],
      breadcrumb: [{ name: 'Home', url: '/' }],
      product: { name: 'X', image: '/i.png', offers: { price: '1', priceCurrency: 'EGP' } },
      faq: [{ q: 'Why?', a: 'Because it is required by the standard.' }],
      howto: [{ name: 'One', text: 'Do the thing.' }],
      links: ['/a/'],
    }).rows,
  ];
  for (const rows of sets) {
    for (const r of rows) assert.ok(ALLOWED_STATES.has(r.state), r.id + ' -> ' + r.state);
  }
  assert.deepEqual(ci.STATES, ['confirmed', 'heuristic', 'needs_site', 'not_applicable', 'unsupported']);
});

console.log('\nALL ' + n + ' CHECKS PASSED');
