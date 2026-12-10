import assert from 'node:assert/strict';
import { validateLd, extractLd } from '../lib/schema-validate.mjs';

let n = 0; const ok = (name, fn) => { fn(); n++; console.log('✓', name); };

const ld = (obj) => '<html><head><script type="application/ld+json">' + JSON.stringify(obj) + '</script></head><body></body></html>';

ok('valid Product with name + image passes', () => {
  const r = validateLd(ld({ '@context': 'https://schema.org', '@type': 'Product', name: 'عبوات', image: '/img/a.jpg' }));
  assert.equal(r.valid, true);
  assert.deepEqual(r.types, ['Product']);
  assert.equal(r.issues.length, 0);
});

ok('Product without image is reported with the missing property name', () => {
  const r = validateLd(ld({ '@type': 'Product', name: 'عبوات' }));
  assert.equal(r.valid, false);
  assert.deepEqual(r.issues[0].missing, ['image']);
  assert.equal(r.issues[0].type, 'Product');
});

ok('Organization missing url is caught (tender entities in this site)', () => {
  const r = validateLd(ld({ '@type': 'Organization', name: 'ILO' }));
  assert.equal(r.issues[0].type, 'Organization');
  assert.deepEqual(r.issues[0].missing, ['url']);
});

ok('@graph nodes are all validated', () => {
  const page = ld({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Organization', name: 'أبكو', url: 'https://x.test' },
      { '@type': 'BreadcrumbList', itemListElement: [{ name: 'الرئيسية' }] },
      { '@type': 'Product', name: 'عبوات' },
    ],
  });
  const r = validateLd(page);
  assert.equal(r.nodes, 3);
  assert.equal(r.types.length, 3);
  assert.equal(r.issues.length, 1, 'only the Product is incomplete');
  assert.equal(r.issues[0].type, 'Product');
});

ok('broken JSON is fatal, not silently ignored', () => {
  const r = validateLd('<html><head><script type="application/ld+json">{oops</script></head></html>');
  assert.equal(r.issues[0].fatal, true);
  assert.equal(r.valid, false);
});

ok('empty values count as missing ("" and [])', () => {
  const r = validateLd(ld({ '@type': 'Product', name: '', image: [] }));
  const miss = r.issues.flatMap((i) => i.missing);
  assert.ok(miss.includes('name') && miss.includes('image'));
});

ok('pages without JSON-LD produce no issues and no types', () => {
  const r = validateLd('<html><body>no ld</body></html>');
  assert.equal(r.blocks, 0);
  assert.equal(r.valid, true);
  assert.deepEqual(r.types, []);
});

ok('extractLd keeps both good and bad blocks', () => {
  const html = ld({ '@type': 'WebSite', name: 'x', url: 'https://x.test' }) +
    '<script type="application/ld+json">{bad}</script>';
  const b = extractLd(html);
  assert.equal(b.length, 2);
  assert.equal(b.filter((x) => x.ok).length, 1);
});

console.log('\nALL ' + n + ' CHECKS PASSED');
