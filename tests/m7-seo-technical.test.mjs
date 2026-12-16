#!/usr/bin/env node
/**
 * Technical SEO checks that are honestly implementable offline.
 *
 * What this suite pins down, one capability at a time:
 *   - hreflang: missing / duplicated / conflicting / self-referential / undeclared-market entries,
 *     against a supplied list and a supplied market declaration (no registry is embedded, so
 *     nothing here pretends to be an ISO lookup)
 *   - breadcrumbs: a BreadcrumbList built from a supplied trail, validated, and withheld when it
 *     would be incomplete
 *   - Product: the fields that can be checked without a crawler, and an explicit refusal to
 *     claim rich-result eligibility
 *   - FAQ and HowTo: builders plus validation, with the same refusal
 *   - link counters: the internal/external rule content.rs already uses (internal when the host
 *     part is empty, has no scheme, or is the site host)
 *
 * Every finding carries `state`, `detail`, `recommendation` and `limitation`. `confirmed` means
 * a structural fact about the data that was supplied; `heuristic` means a judgement call;
 * `needs_site` means the check had no input. No network, no clock, no randomness.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ci = await import(pathToFileURL(path.join(here, '..', 'packages/rankmadar-core/src/lib/content-intel.mjs')).href);

let n = 0;
const ok = (name, fn) => {
  fn();
  n++;
  console.log('\u2713', name);
};

const ALLOWED_STATES = new Set(['confirmed', 'heuristic', 'needs_site', 'not_applicable', 'unsupported']);
const byId = (findings, id) => {
  const f = findings.find((x) => x.id === id);
  assert.ok(f, 'missing finding ' + id + ' in ' + findings.map((x) => x.id).join(','));
  return f;
};
const assertRow = (findings, idsThatMustBeAbsent = []) => {
  for (const f of findings) {
    assert.ok(ALLOWED_STATES.has(f.state), f.id + ' has state ' + f.state);
    assert.equal(typeof f.detail, 'string');
    assert.ok(f.detail.length > 0, f.id + ' has no detail');
    assert.equal(typeof f.recommendation, 'string');
    assert.ok(f.recommendation.length > 0, f.id + ' has no recommendation');
    assert.equal(typeof f.limitation, 'string');
    assert.ok(f.limitation.length > 0, f.id + ' has no limitation');
    assert.doesNotMatch(f.detail, /eligible|guarantee|will rank/i, f.id + ' claims a result it cannot verify: ' + f.detail);
    for (const id of idsThatMustBeAbsent) assert.notEqual(f.id, id, 'unexpected finding ' + id);
  }
};

// ---------------------------------------------------------------------------
// hreflang
// ---------------------------------------------------------------------------

ok('hreflang: a clean cluster produces no problem, and x-default is accepted', () => {
  const r = ci.validateHreflang([
    { lang: 'ar-EG', url: '/ar/' },
    { lang: 'en', url: '/en/' },
    { lang: 'x-default', url: '/en/' },
  ], { selfUrl: '/ar/', pageLang: 'ar-EG', knownLanguages: ['ar', 'en'], knownRegions: ['EG'] });
  assert.equal(r.state, 'confirmed');
  assert.equal(r.ok, true, JSON.stringify(r.problems));
  assert.deepEqual(r.problems, []);
  const inventory = byId(r.findings, 'hreflang/inventory');
  assert.equal(inventory.count, 3);
  assert.equal(r.entries[0].region, 'EG');
  assert.equal(r.entries[2].lang, 'x-default');
});

ok('hreflang: missing language, missing URL and a malformed tag are confirmed', () => {
  const r = ci.validateHreflang([
    { url: '/no-lang/' },
    { lang: 'ar' },
    { lang: 'english', url: '/en/' },
    { lang: 'en-GB-extra', url: '/x/' },
  ]);
  assert.equal(r.ok, false);
  const noLang = byId(r.findings, 'hreflang/missing-language');
  assert.equal(noLang.state, 'confirmed');
  assert.deepEqual(noLang.items, [0]);
  const noUrl = byId(r.findings, 'hreflang/missing-url');
  assert.equal(noUrl.state, 'confirmed');
  assert.deepEqual(noUrl.items, [1]);
  const bad = byId(r.findings, 'hreflang/invalid-format');
  assert.equal(bad.state, 'confirmed');
  assert.deepEqual(bad.items.sort(), ['en-gb-extra', 'english'], 'tags are reported lowercased');
  assert.match(bad.detail, /language\[-REGION\]/);
});

ok('hreflang: a duplicated pair and two URLs for one language are both confirmed', () => {
  const dup = ci.validateHreflang([{ lang: 'ar', url: '/ar/' }, { lang: 'ar', url: '/ar/' }]);
  assert.equal(byId(dup.findings, 'hreflang/duplicate-entry').state, 'confirmed');
  assert.equal(byId(dup.findings, 'hreflang/duplicate-entry').count, 1);

  const conflict = ci.validateHreflang([{ lang: 'en', url: '/en/' }, { lang: 'en', url: '/en-gb/' }]);
  const c = byId(conflict.findings, 'hreflang/conflicting-language');
  assert.equal(c.state, 'confirmed');
  assert.deepEqual(c.items[0], { lang: 'en', urls: ['/en-gb/', '/en/'] });
});

ok('hreflang: one URL declared under two languages is confirmed', () => {
  const r = ci.validateHreflang([{ lang: 'ar', url: '/x/' }, { lang: 'en', url: '/x/' }]);
  const c = byId(r.findings, 'hreflang/conflicting-url');
  assert.equal(c.state, 'confirmed');
  assert.deepEqual(c.items[0].langs, ['ar', 'en']);
});

ok('hreflang: self-reference is required, and its language must match the page', () => {
  const missing = ci.validateHreflang([{ lang: 'ar', url: '/ar/' }], { selfUrl: '/en/' });
  assert.equal(byId(missing.findings, 'hreflang/self-reference').state, 'confirmed');
  assert.equal(missing.ok, false);

  const wrong = ci.validateHreflang([{ lang: 'en', url: '/en/' }], { selfUrl: '/en/', pageLang: 'ar' });
  assert.equal(byId(wrong.findings, 'hreflang/self-language').state, 'confirmed');
  assert.match(byId(wrong.findings, 'hreflang/self-language').detail, /declares en but the page language is ar/);

  const unchecked = ci.validateHreflang([{ lang: 'ar', url: '/ar/' }]);
  assert.equal(byId(unchecked.findings, 'hreflang/self-reference').state, 'needs_site');

  // A relative entry and an absolute selfUrl name the same page: no false problem.
  const mixed = ci.validateHreflang([{ lang: 'ar', url: '/ar/' }, { lang: 'en', url: 'https://example.com/en/' }],
    { selfUrl: 'https://example.com/ar', pageLang: 'ar' });
  assert.equal(mixed.findings.some((f) => f.id === 'hreflang/self-reference'), false, JSON.stringify(mixed.findings));
});

ok('hreflang: an undeclared region or language is a fact about the supplied list', () => {
  const region = ci.validateHreflang(
    [{ lang: 'en-GB', url: '/en-gb/' }, { lang: 'en-EG', url: '/en-eg/' }],
    { knownRegions: ['EG'] },
  );
  const f = byId(region.findings, 'hreflang/region-not-declared');
  assert.equal(f.state, 'confirmed');
  assert.deepEqual(f.items, ['en-gb']);
  assert.match(f.limitation, /no ISO 639-1, ISO 3166-1/);

  const language = ci.validateHreflang([{ lang: 'fr', url: '/fr/' }], { knownLanguages: ['ar', 'en'] });
  assert.equal(byId(language.findings, 'hreflang/language-not-declared').state, 'confirmed');

  const noRegistry = ci.validateHreflang([{ lang: 'en-GB', url: '/en-gb/' }]);
  const d = byId(noRegistry.findings, 'hreflang/declared-markets');
  assert.equal(d.state, 'needs_site', 'without a declared market list no membership claim is allowed');
  assert.match(d.detail, /cannot be checked offline/);
});

ok('hreflang: an absent or empty list claims nothing', () => {
  const none = ci.validateHreflang(undefined);
  assert.equal(none.state, 'needs_site');
  assert.equal(byId(none.findings, 'hreflang/inventory').state, 'needs_site');
  assert.equal(none.findings.length, 1);
  const empty = ci.validateHreflang([]);
  assert.equal(empty.state, 'not_applicable');
  assert.equal(byId(empty.findings, 'hreflang/inventory').state, 'not_applicable');
  assert.equal(empty.ok, true);
  const strings = ci.validateHreflang(['ar-EG', '/ar/'], { selfUrl: '/ar/' });
  assert.equal(strings.entries[0].lang, 'ar-eg');
  assert.equal(strings.entries[1].url, '/ar/');
});

// ---------------------------------------------------------------------------
// breadcrumbs
// ---------------------------------------------------------------------------

ok('breadcrumb: a three-level trail becomes valid BreadcrumbList JSON-LD', () => {
  const r = ci.buildBreadcrumb([
    { name: 'Home', url: '/' },
    { name: 'Products', url: '/products/' },
    { name: 'PET bottle 500ml' },
  ], { baseUrl: 'https://example.com' });
  assert.equal(r.valid, true);
  assert.equal(r.state, 'confirmed');
  assert.equal(r.jsonLd['@context'], 'https://schema.org');
  assert.equal(r.jsonLd['@type'], 'BreadcrumbList');
  assert.deepEqual(r.jsonLd.itemListElement, [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://example.com/' },
    { '@type': 'ListItem', position: 2, name: 'Products', item: 'https://example.com/products/' },
    { '@type': 'ListItem', position: 3, name: 'PET bottle 500ml' },
  ]);
  assert.equal(r.problems.length, 0);
  assertRow(r.findings);
});

ok('breadcrumb: a missing name or a missing parent URL is confirmed and withholds the block', () => {
  const r = ci.buildBreadcrumb([{ name: 'Home' }, { url: '/products/' }, { name: 'Widget' }]);
  assert.equal(r.valid, false);
  assert.equal(r.jsonLd, null, 'incomplete markup must not be built');
  assert.equal(byId(r.findings, 'breadcrumb/missing-name').state, 'confirmed');
  assert.deepEqual(byId(r.findings, 'breadcrumb/missing-name').items, [2], 'items are 1-based positions');
  assert.equal(byId(r.findings, 'breadcrumb/missing-url').state, 'confirmed');
  assert.deepEqual(byId(r.findings, 'breadcrumb/missing-url').items, [1]);
});

ok('breadcrumb: the last crumb may omit its URL, and a repeat is confirmed', () => {
  const tail = ci.buildBreadcrumb([{ name: 'Home', url: '/', }, { name: 'Products', url: '/products/' }, { name: 'Widget' }]);
  assert.equal(tail.valid, true, JSON.stringify(tail.problems));
  assert.equal(tail.findings.some((f) => f.id === 'breadcrumb/missing-url'), false, 'the last crumb may omit its URL');
  assert.match(byId(tail.findings, 'breadcrumb/depth').detail, /3 levels/);

  const dup = ci.buildBreadcrumb([{ name: 'Home', url: '/' }, { name: 'Home again', url: '/' }]);
  assert.equal(byId(dup.findings, 'breadcrumb/duplicate-url').state, 'confirmed');
  assert.equal(dup.valid, false);
});

ok('breadcrumb: relative URLs and a one-item trail are heuristic, not errors', () => {
  const rel = ci.buildBreadcrumb([{ name: 'Home', url: '/' }, { name: 'Products', url: 'products/' }]);
  const f = byId(rel.findings, 'breadcrumb/relative-url');
  assert.equal(f.state, 'heuristic');
  assert.equal(f.count, 1);
  assert.equal(rel.valid, true, 'a relative URL is a risk, not a structural defect');

  const one = ci.buildBreadcrumb([{ name: 'Home', url: '/' }]);
  assert.equal(byId(one.findings, 'breadcrumb/depth').state, 'heuristic');
  assert.match(byId(one.findings, 'breadcrumb/depth').detail, /single item/);

  const none = ci.buildBreadcrumb([]);
  assert.equal(none.state, 'needs_site');
  assert.equal(byId(none.findings, 'breadcrumb/trail').state, 'needs_site');
  assert.equal(none.jsonLd, null);
});

// ---------------------------------------------------------------------------
// Product
// ---------------------------------------------------------------------------

const PRODUCT = {
  '@context': 'https://schema.org',
  '@type': 'Product',
  name: 'PET bottle 500ml',
  image: ['https://example.com/img/500ml-front.jpg', 'https://example.com/img/500ml-side.jpg'],
  offers: { '@type': 'Offer', price: '12.50', priceCurrency: 'EGP', availability: 'https://schema.org/InStock' },
};

ok('product: a complete object validates and carries no rich-result claim', () => {
  const r = ci.validateProduct(PRODUCT);
  assert.equal(r.valid, true, JSON.stringify(r.problems));
  assert.equal(r.claimsRichResult, false);
  assert.equal(r.jsonLd['@type'], 'Product');
  assert.equal(r.jsonLd.name, 'PET bottle 500ml');
  assert.equal(r.jsonLd.image.length, 2);
  assert.ok(r.notChecked.some((x) => /shippingDetails/.test(x)));
  assert.ok(r.notChecked.some((x) => /rich-result/.test(x)));
  assertRow(r.findings);
});

ok('product: name, image and offers are required and reported as confirmed', () => {
  const r = ci.validateProduct({ name: '', image: '', offers: [] });
  assert.equal(r.valid, false);
  assert.equal(r.jsonLd, null);
  for (const id of ['product/name', 'product/image', 'product/offers']) {
    assert.equal(byId(r.findings, id).state, 'confirmed', id);
  }
  const none = ci.validateProduct(null);
  assert.equal(none.state, 'needs_site');
  assert.equal(byId(none.findings, 'product/node').state, 'needs_site');
});

ok('product: price and currency are checked for shape, not for truth', () => {
  const bad = ci.validateProduct({ name: 'X', image: '/x.jpg', offers: [{ price: 'EGP 12.50', priceCurrency: 'EGP' }] });
  assert.equal(byId(bad.findings, 'product/offer-price').state, 'confirmed');
  assert.match(byId(bad.findings, 'product/offer-price').detail, /not a non-negative number/);

  const noCurrency = ci.validateProduct({ name: 'X', image: '/x.jpg', offers: [{ price: '10' }] });
  assert.equal(byId(noCurrency.findings, 'product/offer-currency').state, 'confirmed');

  const malformed = ci.validateProduct({ name: 'X', image: '/x.jpg', offers: [{ price: '10', priceCurrency: 'pounds' }] });
  assert.equal(byId(malformed.findings, 'product/offer-currency').state, 'confirmed');
  assert.match(byId(malformed.findings, 'product/offer-currency').detail, /ISO 4217/);

  const free = ci.validateProduct({ name: 'Sample', image: '/x.jpg', offers: [{ price: '0', priceCurrency: 'EGP' }] });
  assert.equal(free.valid, true, 'a zero price is a price');
});

ok('product: two currencies on one product is confirmed, an unknown availability is heuristic', () => {
  const r = ci.validateProduct({
    name: 'X',
    image: '/x.jpg',
    offers: [
      { price: '10', priceCurrency: 'EGP' },
      { price: '1', priceCurrency: 'USD' },
    ],
  });
  const f = byId(r.findings, 'product/currency-mismatch');
  assert.equal(f.state, 'confirmed');
  assert.deepEqual(f.items, ['EGP', 'USD']);
  assert.equal(r.valid, false);

  const odd = ci.validateProduct({ name: 'X', image: '/x.jpg', offers: [{ price: '1', priceCurrency: 'EGP', availability: 'https://schema.org/AlmostGone' }] });
  const h = byId(odd.findings, 'product/availability');
  assert.equal(h.state, 'heuristic', 'the availability vocabulary is open, so this is a judgement');
  assert.equal(odd.valid, true, 'an unknown availability does not make the object structurally incomplete');
});

// ---------------------------------------------------------------------------
// FAQ
// ---------------------------------------------------------------------------

ok('faq: a complete Q&A array builds a FAQPage and claims no rich result', () => {
  const r = ci.buildFaq([
    { q: 'Is the bottle food safe?', a: 'Yes, it is certified food safe by the packaging authority.' },
    { question: 'What sizes are available?', acceptedAnswer: { text: 'The range covers 250ml, 500ml and 1 litre.' } },
  ]);
  assert.equal(r.valid, true, JSON.stringify(r.problems));
  assert.equal(r.claimsRichResult, false);
  assert.equal(r.jsonLd['@type'], 'FAQPage');
  assert.equal(r.jsonLd.mainEntity.length, 2);
  assert.equal(r.jsonLd.mainEntity[0]['@type'], 'Question');
  assert.equal(r.jsonLd.mainEntity[1].acceptedAnswer.text, 'The range covers 250ml, 500ml and 1 litre.');
  assertRow(r.findings);
});

ok('faq: a missing question, a missing answer and a duplicate question are confirmed', () => {
  const r = ci.buildFaq([{ q: '', a: 'An answer long enough to pass.' }, { q: 'Why?', a: '' }, { q: 'Why?', a: 'Because it is required.' }]);
  assert.equal(r.valid, false);
  assert.equal(r.jsonLd, null);
  assert.deepEqual(byId(r.findings, 'faq/missing-question').items, [0]);
  assert.deepEqual(byId(r.findings, 'faq/missing-answer').items, [1]);
  assert.equal(byId(r.findings, 'faq/duplicate-question').state, 'confirmed');
  const none = ci.buildFaq(undefined);
  assert.equal(none.state, 'needs_site');
});

ok('faq: a one-word answer is a heuristic, not an error', () => {
  const r = ci.buildFaq([{ q: 'Is it recyclable?', a: 'Yes.' }]);
  const f = byId(r.findings, 'faq/thin-answer');
  assert.equal(f.state, 'heuristic');
  assert.equal(r.valid, true, 'structure is complete; only the copy is thin');
});

// ---------------------------------------------------------------------------
// HowTo
// ---------------------------------------------------------------------------

ok('howto: ordered steps build HowToStep JSON-LD', () => {
  const r = ci.buildHowTo([
    { name: 'Rinse', text: 'Rinse the bottle with clean water.' },
    { name: 'Fill', text: 'Fill to the 500ml line.' },
    { name: 'Cap', text: 'Cap and torque to the marked value.' },
  ], { name: 'Bottle a batch' });
  assert.equal(r.valid, true, JSON.stringify(r.problems));
  assert.equal(r.claimsRichResult, false);
  assert.equal(r.jsonLd['@type'], 'HowTo');
  assert.equal(r.jsonLd.name, 'Bottle a batch');
  assert.deepEqual(r.jsonLd.step.map((s) => s.position), [1, 2, 3]);
  assert.equal(r.jsonLd.step[0]['@type'], 'HowToStep');
  assert.ok(r.notChecked.some((x) => /retired/.test(x)));
  assertRow(r.findings);
});

ok('howto: a missing step field is confirmed, a thin procedure is heuristic', () => {
  const r = ci.buildHowTo([{ name: 'Rinse' }, { text: 'Fill it.' }], { name: 'Batch' });
  assert.equal(r.valid, false);
  assert.equal(r.jsonLd, null);
  assert.deepEqual(byId(r.findings, 'howto/missing-step-name').items, [2], 'items are 1-based positions');
  assert.deepEqual(byId(r.findings, 'howto/missing-step-text').items, [1]);

  const one = ci.buildHowTo([{ name: 'Fill', text: 'Fill the bottle.' }], { name: 'Batch' });
  assert.equal(byId(one.findings, 'howto/depth').state, 'heuristic');

  const dup = ci.buildHowTo([
    { name: 'Fill', text: 'Fill the bottle.' },
    { name: 'fill', text: 'Fill the second bottle.' },
  ], { name: 'Batch' });
  assert.equal(byId(dup.findings, 'howto/duplicate-step-name').state, 'heuristic');

  const noName = ci.buildHowTo([{ name: 'Fill', text: 'Fill the bottle.' }]);
  assert.equal(noName.state, 'needs_site');
  assert.equal(noName.valid, false);
  assert.equal(byId(noName.findings, 'howto/name').state, 'needs_site');
});

// ---------------------------------------------------------------------------
// link counters
// ---------------------------------------------------------------------------

ok('links: the content.rs rule — empty or unschemed host is internal', () => {
  const r = ci.countLinks({
    anchors: ['/a/', '/b/', 'https://other.example/x', 'mailto:sales@example.com', ''],
    hosts: ['', '', 'https://other.example', '', ''],
  });
  assert.equal(r.state, 'confirmed');
  assert.deepEqual(
    { total: r.counts.total, internal: r.counts.internal, external: r.counts.external, empty: r.counts.empty, nonpage: r.counts.nonpage },
    { total: 5, internal: 2, external: 1, empty: 1, nonpage: 1 },
  );
  assert.deepEqual(r.links.map((x) => x.kind), ['internal', 'internal', 'external', 'nonpage', 'empty']);
});

ok('links: siteHost decides same-origin absolute URLs, and href-only input works', () => {
  const same = ci.countLinks([{ href: 'https://example.com/a/', text: 'A' }], { siteHost: 'https://example.com' });
  assert.equal(same.counts.internal, 1);
  const away = ci.countLinks([{ href: 'https://other.example/a/', text: 'A' }], { siteHost: 'https://example.com' });
  assert.equal(away.counts.external, 1);
  const relative = ci.countLinks(['/a/', '/b/#top', 'https://other.example/']);
  assert.deepEqual({ internal: relative.counts.internal, external: relative.counts.external }, { internal: 2, external: 1 });
  assert.equal(relative.counts.emptyText, null, 'no text was supplied, so no empty-label claim is made');
  assert.equal(relative.counts.vague, null);
  assert.equal(byId(relative.findings, 'links/anchor-text').state, 'needs_site');
});

ok('links: a length mismatch between anchors and hosts is confirmed', () => {
  const r = ci.countLinks({ anchors: ['/a/', '/b/'], hosts: [''] });
  const f = byId(r.findings, 'links/inventory');
  assert.equal(f.state, 'confirmed');
  assert.match(f.detail, /differ/);
  assert.equal(r.counts.internal, 2, 'a missing host is treated as empty, which the rule calls internal');
});

ok('links: vague anchors are counted as a fact and judged as a heuristic', () => {
  const r = ci.countLinks([
    { href: '/a/', text: 'Click here' },
    { href: '/b/', text: 'Read more' },
    { href: '/c/', text: 'Our PET bottle catalogue' },
    { href: '/d/', text: '' },
  ], { siteHost: 'https://example.com' });
  assert.equal(r.counts.vague, 2);
  assert.equal(r.counts.emptyText, 1);
  assert.equal(byId(r.findings, 'links/anchor-text').state, 'confirmed');
  assert.equal(byId(r.findings, 'links/anchor-text').count, 1);
  assert.equal(byId(r.findings, 'links/vague-anchor').state, 'heuristic');

  const ar = ci.countLinks([{ href: '/ar/', text: 'اضغط هنا' }, { href: '/ar/b/', text: 'اقرأ المزيد' }], { siteHost: 'https://example.com' });
  assert.equal(ar.counts.vague, 2, 'the Arabic vague labels are in the same lexicon as content.rs');
});

ok('links: an absent inventory is needs_site, an empty one is a confirmed zero', () => {
  const none = ci.countLinks(undefined);
  assert.equal(none.state, 'needs_site');
  assert.equal(none.counts, null);
  assert.equal(byId(none.findings, 'links/inventory').state, 'needs_site');
  const empty = ci.countLinks([]);
  assert.equal(empty.counts.total, 0);
  assert.equal(byId(empty.findings, 'links/internal-external').state, 'confirmed');
});

// ---------------------------------------------------------------------------
// honesty and determinism
// ---------------------------------------------------------------------------

ok('the technical limits are exported so nobody has to guess them', () => {
  assert.ok(Array.isArray(ci.TECH_LIMITS) && ci.TECH_LIMITS.length >= 6);
  const all = ci.TECH_LIMITS.join(' ');
  assert.match(all, /registry/);
  assert.match(all, /crawl/);
  assert.match(all, /never claims eligibility/);
  assert.match(all, /retired HowTo/);
  // The content limits are untouched by the technical section.
  assert.ok(ci.LIMITS.every((l) => !/hreflang/.test(l)));
});

ok('no builder claims a rich result', () => {
  for (const r of [
    ci.validateProduct(PRODUCT),
    ci.buildFaq([{ q: 'Is it food safe?', a: 'Yes, it is certified food safe.' }]),
    ci.buildHowTo([{ name: 'A', text: 'Do A.' }, { name: 'B', text: 'Do B.' }], { name: 'X' }),
  ]) {
    assert.equal(r.claimsRichResult, false);
    assert.match(r.notChecked.join(' '), /rich[- ]result/i);
  }
  assert.equal(ci.validateProduct(PRODUCT).claimsRichResult, false);
});

ok('the technical checks are deterministic', () => {
  const build = () => JSON.stringify([
    ci.validateHreflang([{ lang: 'en-GB', url: '/en/' }, { lang: 'en', url: '/en/' }], { knownRegions: ['EG'], selfUrl: '/en/' }),
    ci.buildBreadcrumb([{ name: 'Home', url: '/' }, { name: 'Shop', url: '/shop/' }], { baseUrl: 'https://ex.com' }),
    ci.validateProduct(PRODUCT),
    ci.buildFaq([{ q: 'Q one?', a: 'An answer with several words.' }]),
    ci.buildHowTo([{ name: 'A', text: 'Do A.' }, { name: 'B', text: 'Do B.' }], { name: 'X' }),
    ci.countLinks(['/a/', 'https://o.example/', ''], { siteHost: 'https://ex.com' }),
  ]);
  assert.equal(build(), build());
});

console.log('\nALL ' + n + ' CHECKS PASSED');
