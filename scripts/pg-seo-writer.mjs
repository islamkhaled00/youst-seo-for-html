#!/usr/bin/env node
/** SEO writer worker — one independent OS process for the concurrency test. */
import { openStore } from '../packages/rankmadar-store/src/index.mjs';

const arg = (n, d = null) => { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : d; };
const url = arg('url');
const pageId = arg('id');
const expected = Number(arg('expect'));
const at = Number(arg('at'));

const store = await openStore(url);
if (store.refresh) await store.refresh();

const wait = at - Date.now();
if (wait > 0) await new Promise((r) => setTimeout(r, wait));

let out;
try {
  const r = await store.put({ id: pageId, url: '/concurrent', title: 'w' + process.pid, description: 'd' + process.pid },
    { expectedVersion: expected, actor: 'pid' + process.pid, source: 'manual' });
  out = { ok: true, version: r.record.version, revision: r.revision && r.revision.id };
} catch (e) {
  out = { ok: false, code: e.code || 'EUNKNOWN', message: e.message };
}
console.log(JSON.stringify(out));
if (store.close) await store.close();
