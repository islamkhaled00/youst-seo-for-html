import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openStore, resolveMetadata, isStale, ENGINE_VERSION } from '../src/index.mjs';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-store-'));

/* ------------------------------------------------------------------ */
/* Every adapter must behave identically                               */
/* ------------------------------------------------------------------ */
async function suite(label, target) {
  const store = await openStore(target);

  await ok(label + ': create → version 1 + one revision', async () => {
    const r = await store.put({ url: '/factories/a/', slug: 'a', title: 'عنوان أول' }, { actor: 'tester' });
    assert.equal(r.created, true);
    assert.equal(r.record.version, 1);
    assert.ok(r.revision && r.revision.id.startsWith('r'));
    assert.equal(store.history(r.record.id).length, 1);
  });

  const page = store.byUrl('/factories/a/');
  const pageId = page.id;

  await ok(label + ': update bumps version and appends an immutable revision', async () => {
    const r = await store.put(Object.assign({}, page, { title: 'عنوان ثانٍ' }), { actor: 'tester' });
    assert.equal(r.record.version, 2);
    assert.equal(store.history(pageId).length, 2);
    const first = store.history(pageId)[1];
    assert.equal(first.next.title, 'عنوان أول', 'history must keep the old value');
    assert.equal(first.next.title !== r.record.title, true);
  });

  await ok(label + ': optimistic concurrency rejects a stale writer', async () => {
    let threw = null;
    try {
      await store.put(Object.assign({}, store.get(pageId), { title: 'من كاتب قديم' }), { expectedVersion: 1 });
    } catch (e) { threw = e; }
    assert.ok(threw && threw.code === 'ECONFLICT', 'expected ECONFLICT');
  });

  await ok(label + ': rollback restores the previous values as a NEW revision', async () => {
    const before = store.history(pageId).length;
    const first = store.history(pageId)[store.history(pageId).length - 1];  // creation
    const r = await store.rollback(pageId, first.id, { actor: 'tester' });
    assert.equal(store.get(pageId).title, 'عنوان أول');
    assert.ok(store.get(pageId).version > 2);
    assert.equal(store.history(pageId).length, before + 1, 'rollback must add, not erase');
  });

  await ok(label + ': a URL change keeps the stable id and the old URL history', async () => {
    await store.remap(pageId, '/factories/a-renamed/', { actor: 'tester' });
    const moved = store.get(pageId);
    assert.ok(moved);
    assert.equal(moved.url, '/factories/a-renamed/');
    assert.ok(moved.historicalUrls.includes('/factories/a/'));
    assert.equal(store.byUrl('/factories/a/').id, pageId, 'old URL still resolves to the same page');
  });

  await ok(label + ': obsolete URLs are detected and redirect suggestions never loop', async () => {
    const built = ['/factories/a-renamed/', '/other/'];
    const obs = store.obsolete(built).map((o) => o.url);
    assert.ok(obs.includes('/factories/a/'), 'old URL reported obsolete: ' + obs.join(','));
    const sug = store.redirectSuggestions(built);
    assert.ok(sug.length >= 1, 'a redirect is suggested for the moved page');
    assert.equal(sug.every((s) => s.from !== s.to), true, 'no self-redirect');
    assert.equal(sug.every((s) => built.includes(s.to)), true, 'target must exist in the build');
  });

  await ok(label + ': export → import round-trips records', async () => {
    const dump = store.exportAll();
    const other = await openStore(label.includes('sqlite')
      ? path.join(tmp(), 'copy.db') : path.join(tmp(), 'copy.json'));
    await other.importAll(dump, { mode: 'replace' });
    assert.equal(other.list().total, store.list().total);
    assert.equal(other.get(pageId).title, store.get(pageId).title);
    await other.close();
  });

  await store.close();
}

await suite('json', path.join(tmp(), 'data'));

/* ------------------------------------------------------------------ */
/* Staleness                                                          */
/* ------------------------------------------------------------------ */
await ok('analysis goes stale when the content hash or engine changes', async () => {
  const store = await openStore(path.join(tmp(), 'stale'));
  const { record } = await store.put({ url: '/x/', title: 't', contentHash: 'aaa' });
  record.analysis = { engineVersion: ENGINE_VERSION, contentHash: 'aaa', seo: [], at: new Date().toISOString() };
  record.analysisStale = false;
  await store.put(record, { actor: 't' });
  assert.equal(isStale(store.get(record.id)), false);
  await store.put(Object.assign({}, store.get(record.id), { contentHash: 'bbb' }), { actor: 't' });
  assert.equal(isStale(store.get(record.id)), true, 'changed content must invalidate analysis');
  await store.close();
});

/* ------------------------------------------------------------------ */
/* Precedence                                                          */
/* ------------------------------------------------------------------ */
await ok('resolution honours override → source → template → site → generated', async () => {
  const site = {
    name: 'موقعي',
    defaults: { description: 'وصف الموقع', robots: 'index,follow' },
    templates: { factory: { title: '%%title%% %%sep%% %%sitename%%' } },
  };
  const gen = { title: 'عنوان من H1', description: 'وصف مولَّد', canonical: 'https://s.test/x/' };

  const override = resolveMetadata({ title: 'تجاوز يدوي', states: { title: 'override' }, contentType: 'factory' }, site, gen);
  assert.equal(override.title.value, 'تجاوز يدوي');
  assert.equal(override.title.state, 'override');

  const source = resolveMetadata({ title: 'من المصدر', contentType: 'factory' }, site, gen);
  assert.equal(source.title.state, 'source');

  const tpl = resolveMetadata({ title: null, contentType: 'factory' }, site, gen);
  assert.equal(tpl.title.state, 'template');
  assert.equal(tpl.title.value, 'عنوان من H1 – موقعي');

  const siteLevel = resolveMetadata({ title: null, description: null, contentType: 'page' }, site, gen);
  assert.equal(siteLevel.description.state, 'site');
  assert.equal(siteLevel.description.value, 'وصف الموقع');

  const generated = resolveMetadata({ title: null, description: null, contentType: 'page' }, { defaults: {} }, gen);
  assert.equal(generated.title.state, 'generated');
  assert.equal(generated.title.value, 'عنوان من H1');

  const disabled = resolveMetadata({ title: 'x', states: { title: 'disabled' } }, site, gen);
  assert.equal(disabled.title.value, null);
  assert.equal(disabled.title.state, 'disabled');
});

/* ------------------------------------------------------------------ */
/* Legacy migration                                                    */
/* ------------------------------------------------------------------ */
await ok('migration imports legacy pages, keeps titles and flags conflicts', async () => {
  const store = await openStore(path.join(tmp(), 'legacy'));
  await store.put({ url: '/keep/', title: 'عنوان قائم' });
  const report = await store.migrateLegacy({ pages: [
    { url: '/keep/', title: 'عنوان مختلف' },
    { url: '/new/', title: 'جديد', description: 'وصف' },
    { title: 'بلا رابط' },
  ] });
  assert.equal(report.imported, 2);
  assert.equal(report.ambiguous.length, 1);
  assert.equal(report.skipped.length, 1);
  assert.equal(store.byUrl('/keep/').title, 'عنوان قائم', 'existing title must not be silently replaced');
  await store.close();
});

/* ------------------------------------------------------------------ */
/* SQLite parity                                                       */
/* ------------------------------------------------------------------ */
await suite('sqlite', path.join(tmp(), 'store.db'));

await ok('sqlite data survives a reopen (no in-memory state)', async () => {
  const dir = tmp();
  const f = path.join(dir, 'persist.db');
  const a = await openStore(f);
  const { record } = await a.put({ url: '/p/', title: 'يبقى بعد الإغلاق' });
  await a.close();
  const b = await openStore(f);
  assert.equal(b.get(record.id).title, 'يبقى بعد الإغلاق');
  assert.equal(b.history(record.id).length, 1);
  await b.close();
});

await ok('json data survives a reopen', async () => {
  const dir = tmp();
  const a = await openStore(dir);
  const { record } = await a.put({ url: '/p/', title: 'ثابت' });
  await a.close();
  const b = await openStore(dir);
  assert.equal(b.get(record.id).title, 'ثابت');
  await b.close();
});

await ok('postgres adapter fails loudly when no server is reachable (never pretends)', async () => {
  let e2 = null;
  try { await openStore('postgres://user@127.0.0.1:1/db'); } catch (e) { e2 = e; }
  assert.ok(e2, 'must throw');
  assert.ok(['ENODEP', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN'].includes(e2.code) || /connect|refused|timeout/i.test(e2.message),
    'unexpected error: ' + e2.code + ' ' + e2.message);
});

console.log('\nALL ' + n + ' CHECKS PASSED');
