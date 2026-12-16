#!/usr/bin/env node
/**
 * The keyphrase feature group through the real API: density, placement checks, synonyms,
 * duplicates, overuse, length — Arabic and English, and extra keyphrases must not raise the score.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { startServer } = await import(pathToFileURL(path.join(root, 'server/m2.mjs')).href);
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-kpgroup-'));
const srv = await startServer({ env: { ...process.env, RANKMADAR_DATA: path.join(W, 'data'), RANKMADAR_PORT: '0', NODE_ENV: 'test' } });
const PASS = 'Quartz-Orbit-9n!v';

let cookie = '', csrf = '', wid = '';
const call = async (p, { method = 'GET', body } = {}) => {
  const h = {};
  if (cookie) h.cookie = cookie;
  if (csrf && method !== 'GET') h['x-csrf-token'] = csrf;
  if (body !== undefined) h['content-type'] = 'application/json';
  const res = await fetch(srv.url + '/api/v1/' + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  for (const c of (res.headers.getSetCookie ? res.headers.getSetCookie() : [])) { const kv = c.split(';')[0]; if (kv.startsWith('rm_sid=')) cookie = kv; }
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, json };
};

const EN = 'The plant ships certified containers to bottlers across Europe every week, and each batch is audited before it leaves the warehouse in Alexandria, with the record travelling with the goods.';
const AR = 'تُشحن العبوات المعتمدة إلى أوروبا كل أسبوع، وكل دفعة تُراجَع قبل الشحن من الإسكندرية، ويُحفظ سجل المراجعة مع البضاعة حتى يمكن تتبع كل شحنة.';
const doc = (para, kp, hits, n = 12) => Array.from({ length: n }, (_, i) => `${i < hits ? kp + ' ' : ''}${i} ${para} ${para}`).join('\n\n');

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

const analyse = (body) => call(`websites/${wid}/pages/kp1/analysis`, { method: 'POST', body });

try {
  await ok('setup', async () => {
    const s = await call('auth/setup', { method: 'POST', body: { email: 'kp@rankmadar.test', password: PASS, orgName: 'KP', website: { name: 'KP', baseUrl: 'https://kp.test' } } });
    assert.equal(s.status, 201, JSON.stringify(s.json));
    wid = s.json.website.id;
    const l = await call('auth/login', { method: 'POST', body: { email: 'kp@rankmadar.test', password: PASS } });
    csrf = l.json.csrf;
    await srv.store.put({ id: 'kp1', websiteId: wid, url: '/kp/', contentType: 'page', slug: 'kp', content: doc(EN, 'PET bottles', 6) }, { actor: 'seed' });
  });

  await ok('English: every check is reported for the primary keyphrase', async () => {
    const r = await analyse({
      content: doc(EN, 'PET bottles', 6), keyphrase: 'PET bottles', lang: 'en',
      title: 'PET bottles for export', description: 'PET bottles made in Egypt', headings: 'PET bottles', slug: 'pet-bottles', alt: 'PET bottles on a line',
    });
    assert.equal(r.status, 200, JSON.stringify(r.json).slice(0, 200));
    const row = r.json.keyphrases[0];
    assert.equal(row.phrase, 'PET bottles');
    assert.equal(row.state, 'even', JSON.stringify(row));
    assert.ok(row.hits >= 6, 'hits ' + row.hits);
    assert.ok(row.density > 0 && row.density < 3, 'density ' + row.density);
    assert.ok(row.inTitle && row.inDescription && row.inIntroduction && row.inHeadings && row.inSlug && row.inAlt, JSON.stringify(row));
    assert.equal(row.length, 'good');
    assert.doesNotMatch(row.recommendation, /yoast|yoa\.st/i);
  });

  await ok('Arabic: same checks, Arabic advice', async () => {
    const r = await analyse({
      content: doc(AR, 'وجاجات بلاستيكية'.replace('وجاجات', 'زجاجات'), 6), keyphrase: 'زجاجات بلاستيكية', lang: 'ar',
      title: 'زجاجات بلاستيكية للتصدير', description: 'زجاجات بلاستيكية معتمدة', headings: 'زجاجات بلاستيكية', slug: 'زجاجات-بلاستيكية', alt: 'زجاجات بلاستيكية',
    });
    const row = r.json.keyphrases[0];
    assert.equal(row.state, 'even', JSON.stringify(row));
    assert.ok(row.inTitle && row.inSlug && row.inAlt, JSON.stringify(row));
    assert.match(row.recommendation, /[\u0600-\u06FF]/);
  });

  await ok('synonyms do not double count the same words', async () => {
    const text = doc(EN, 'PET bottles', 4);
    const plain = await analyse({ content: text, keyphrase: 'PET bottles', lang: 'en' });
    const withSyn = await analyse({ content: text, keyphrase: 'PET bottles', lang: 'en', synonyms: ['PET bottles', 'bottles'] });
    assert.equal(withSyn.json.keyphrases[0].hits, plain.json.keyphrases[0].hits, 'a repeated synonym must not add hits');
  });

  await ok('duplicate keyphrases are flagged, not counted twice', async () => {
    const r = await analyse({ content: doc(EN, 'PET bottles', 6), keyphrase: 'PET bottles', lang: 'en', keyphrases: ['pet bottles', 'bottling line'] });
    const rows = r.json.keyphrases;
    assert.equal(rows.length, 3);
    assert.equal(rows[1].state, 'duplicate');
    assert.equal(rows[1].hits, 0);
    assert.notEqual(rows[2].state, 'duplicate');
  });

  await ok('extra keyphrases never move the aggregate score', async () => {
    const base = { content: doc(EN, 'PET bottles', 6), keyphrase: 'PET bottles', lang: 'en', title: 'PET bottles', description: 'PET bottles' };
    const one = await analyse(base);
    const many = await analyse({ ...base, keyphrases: ['bottling line', 'food grade'] });
    assert.equal(many.json.scores.seo.score, one.json.scores.seo.score, 'the aggregate must not be inflated by extra keyphrases');
    assert.equal(many.json.distribution.state, one.json.distribution.state);
  });

  await ok('overuse is detected', async () => {
    const r = await analyse({ content: doc(EN, 'PET bottles', 6) + '\n\n' + 'PET bottles '.repeat(40), keyphrase: 'PET bottles', lang: 'en' });
    assert.equal(r.json.keyphrases[0].state, 'overused', JSON.stringify(r.json.keyphrases[0]));
  });

  await ok('missing, short and empty inputs stay distinct', async () => {
    const missing = await analyse({ content: doc(EN, 'PET bottles', 0), keyphrase: 'recycling', lang: 'en' });
    assert.equal(missing.json.keyphrases[0].state, 'missing');
    const short = await analyse({ content: 'PET bottles shipped.', keyphrase: 'PET bottles', lang: 'en' });
    assert.equal(short.json.keyphrases[0].state, 'not_applicable');
    const empty = await analyse({ content: doc(EN, 'PET bottles', 2), keyphrase: '', lang: 'en' });
    assert.equal(empty.json.keyphrases.length, 0, 'an empty keyphrase produces no rows');
  });

  await ok('keyphrase length is classified', async () => {
    const shortKp = await analyse({ content: doc(EN, 'bottles', 6), keyphrase: 'bottles', lang: 'en' });
    assert.equal(shortKp.json.keyphrases[0].length, 'short');
    const longKp = await analyse({ content: doc(EN, 'a b c d e f g', 6), keyphrase: 'a b c d e f g', lang: 'en' });
    assert.equal(longKp.json.keyphrases[0].length, 'long');
  });
} finally {
  try { srv.server.close(); if (srv.identity.close) await srv.identity.close(); if (srv.store.close) await srv.store.close(); } catch {}
  fs.rmSync(W, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' KEYPHRASE GROUP CHECKS PASSED');
