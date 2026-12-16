#!/usr/bin/env node
/**
 * M7 locale handling, title width and per-check source — on the wire, not in a unit stub.
 *
 * Three audit findings, one suite:
 *
 *   D3  `server/api-v1.mjs` coerced every language that was not exactly `'en'` to `'ar'`
 *       (`const lang = b.lang === 'en' ? 'en' : 'ar'`). A request for `fr` was analysed with Arabic
 *       thresholds and came back labelled `'ar'` — a silent wrong answer indistinguishable from a
 *       right one. The route now honours `ar`/`en`, refuses to coerce, and reports
 *       `language`, `languageSupported`, `languageSource` and `analysisLanguage` separately.
 *   D4  `titleWidth` was hard-coded `null` on the independent path, so the one number the result
 *       list truncates at was never available. It is now produced by the estimator that mirrors the
 *       Rust `width_px`, and labelled `titleWidthEstimate: true` because it is not a canvas
 *       measurement.
 *   D5  The HTTP layer dropped `source` from every check row, so a consumer could not tell a
 *       Rust-produced finding from anything else. Restored additively on every row.
 *
 *   node tests/m7-locale-handling.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-m7-locale-'));
const { startServer } = await import(pathToFileURL(path.join(root, 'server/m2.mjs')).href);
const srv = await startServer({ env: { ...process.env, RANKMADAR_DATA: path.join(W, 'data'), RANKMADAR_PORT: '0', NODE_ENV: 'test' } });

const PASS = 'Quartz-Orbit-9n!v';
const EMAIL = 'locale@rankmadar.test';
let cookie = '', csrf = '', wid = '';

const call = async (p, { method = 'GET', body } = {}) => {
  const h = {};
  if (cookie) h.cookie = cookie;
  if (csrf && method !== 'GET') h['x-csrf-token'] = csrf;
  if (body !== undefined) h['content-type'] = 'application/json';
  const res = await fetch(srv.url + '/api/v1/' + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
  for (const c of sc) { const kv = c.split(';')[0]; if (kv.startsWith('rm_sid=')) cookie = kv; }
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, json };
};

let n = 0;
const fails = [];
const ok = async (name, fn) => {
  try { await fn(); n++; console.log('✓ ' + name); }
  catch (e) { fails.push(name + ' — ' + (e && e.message ? e.message.split('\n')[0] : String(e))); console.log('✗ ' + name + ' — ' + (e && e.message ? e.message.split('\n')[0] : String(e))); }
};

/* ------------------------------------------------------------------ fixtures */

const AR = /[\u0600-\u06FF]/;
const arabic = (s) => AR.test(String(s || ''));

/** A body long enough for every assessment to apply, in either script. */
const prose = (kp, filler) => Array.from({ length: 8 }, (_, i) => `${kp} ${i} — ${filler}`).join('\n\n');
const EN_PROSE = prose('PET bottles', 'the plant ships certified containers to bottlers across Europe every week and each batch is audited before it leaves the warehouse in Alexandria.');
const AR_PROSE = prose('زجاجات بلاستيكية', 'يشحن المصنع حاويات معتمدة إلى شركات التعبئة في أوروبا كل أسبوع، ويتم تدقيق كل دفعة قبل مغادرتها المخزن في الإسكندرية.');
/** A full document: the only place `<html lang>` can be read from. */
const doc = (lang, body) => `<!doctype html><html${lang ? ` lang="${lang}"` : ''}><head><title>Factories</title></head><body><main>${body}</main></body></html>`;

const analysis = (pid, body) => call(`websites/${wid}/pages/${pid}/analysis`, { method: 'POST', body });

try {
  await ok('setup: a website, a session and a CSRF token', async () => {
    const s = await call('auth/setup', { method: 'POST', body: { email: EMAIL, password: PASS, orgName: 'Locale', website: { name: 'Locale', baseUrl: 'https://locale.test' } } });
    assert.equal(s.status, 201, JSON.stringify(s.json));
    wid = s.json.website.id;
    const l = await call('auth/login', { method: 'POST', body: { email: EMAIL, password: PASS } });
    assert.equal(l.status, 200, JSON.stringify(l.json));
    csrf = l.json.csrf;
    // One page per fixture: the stored record body is where `<html lang>` is read from when the
    // request body carries none.
    await srv.store.put({ id: 'loc_en', websiteId: wid, url: '/en/', title: 'PET bottles export', keyphrase: 'PET bottles', content: doc('en', EN_PROSE) }, { actor: 'seed' });
    await srv.store.put({ id: 'loc_ar', websiteId: wid, url: '/ar/', title: 'زجاجات بلاستيكية للتصدير', keyphrase: 'زجاجات بلاستيكية', content: doc('ar', AR_PROSE) }, { actor: 'seed' });
    await srv.store.put({ id: 'loc_none', websiteId: wid, url: '/none/', title: 'Undeclared', keyphrase: 'PET bottles', content: EN_PROSE }, { actor: 'seed' });
    await srv.store.put({ id: 'loc_de', websiteId: wid, url: '/de/', title: 'Deutsch', keyphrase: 'PET bottles', content: doc('de', EN_PROSE) }, { actor: 'seed' });
  });

  /* ---------------------------------------------------------------- D3: language */

  await ok('en is honoured and reported as coming from the request', async () => {
    const r = await analysis('loc_en', { content: EN_PROSE, keyphrase: 'PET bottles', title: 'PET bottles export', lang: 'en' });
    assert.equal(r.status, 200, JSON.stringify(r.json).slice(0, 200));
    assert.equal(r.json.language, 'en');
    assert.equal(r.json.languageSupported, true);
    assert.equal(r.json.languageSource, 'request');
    assert.equal(r.json.analysisLanguage, 'en');
    assert.equal(r.json.direction, 'ltr');
    assert.equal(r.json.message, undefined, 'a supported language needs no explanation');
  });

  await ok('ar is honoured, reported from the request, and analysed right-to-left', async () => {
    const r = await analysis('loc_ar', { content: AR_PROSE, keyphrase: 'زجاجات بلاستيكية', title: 'زجاجات بلاستيكية للتصدير', lang: 'ar' });
    assert.equal(r.status, 200);
    assert.equal(r.json.language, 'ar');
    assert.equal(r.json.languageSupported, true);
    assert.equal(r.json.languageSource, 'request');
    assert.equal(r.json.analysisLanguage, 'ar');
    assert.equal(r.json.direction, 'rtl');
    const row = r.json.checks.seo.find((c) => /title|keyphrase/i.test(c.id));
    assert.ok(row, 'a check row exists');
    assert.ok(arabic(row.text), 'Arabic analysis must answer in Arabic: ' + row.text);
  });

  await ok('a regional form resolves to its primary subtag instead of being treated as foreign', async () => {
    const en = await analysis('loc_en', { content: EN_PROSE, keyphrase: 'PET bottles', lang: 'en-GB' });
    assert.equal(en.json.language, 'en');
    assert.equal(en.json.languageSupported, true);
    const ar = await analysis('loc_ar', { content: AR_PROSE, keyphrase: 'زجاجات بلاستيكية', lang: 'ar_EG' });
    assert.equal(ar.json.language, 'ar');
    assert.equal(ar.json.languageSupported, true);
  });

  await ok('fr is NOT coerced to Arabic: it is reported unsupported, with a message', async () => {
    const r = await analysis('loc_en', { content: EN_PROSE, keyphrase: 'PET bottles', title: 'PET bottles export', lang: 'fr' });
    assert.equal(r.status, 200, 'an unsupported language is a reported state, not a server error');
    assert.equal(r.json.language, 'fr', "the requested code must come back as 'fr', never as 'ar'");
    assert.equal(r.json.languageSupported, false);
    assert.equal(r.json.languageSource, 'request');
    assert.equal(typeof r.json.message, 'string');
    assert.match(r.json.message, /not supported/i);
    assert.match(r.json.message, /ar and en/);
    // The analysis still ran, in a language the build implements, and says which one.
    assert.ok(['ar', 'en'].includes(r.json.analysisLanguage), 'analysisLanguage: ' + r.json.analysisLanguage);
    assert.equal(r.json.analysisLanguage, 'en', 'the English document declares <html lang="en">');
    assert.equal(r.json.direction, 'ltr');
    assert.ok(typeof r.json.scores.seo.score === 'number', 'the numbers are still real');
  });

  await ok('fr on an Arabic document falls back to Arabic and still says the request was unsupported', async () => {
    const r = await analysis('loc_ar', { content: AR_PROSE, keyphrase: 'زجاجات بلاستيكية', lang: 'fr' });
    assert.equal(r.json.language, 'fr');
    assert.equal(r.json.languageSupported, false);
    assert.equal(r.json.analysisLanguage, 'ar', 'the document declares <html lang="ar">');
    assert.equal(r.json.direction, 'rtl');
  });

  await ok('an absent lang falls back to the English document\'s <html lang>, and says so', async () => {
    const r = await analysis('loc_en', { content: EN_PROSE, keyphrase: 'PET bottles', title: 'PET bottles export' });
    assert.equal(r.json.language, 'en');
    assert.equal(r.json.languageSupported, true);
    assert.equal(r.json.languageSource, 'document');
    assert.equal(r.json.analysisLanguage, 'en');
    assert.equal(r.json.direction, 'ltr');
    // Not silently Arabic: the English advice carries no Arabic script.
    const texts = [...r.json.checks.seo, ...r.json.checks.readability].map((c) => c.text);
    assert.ok(texts.length >= 5, 'checks: ' + texts.length);
    for (const t of texts) assert.ok(!arabic(t), 'an English analysis must not answer in Arabic: ' + t);
  });

  await ok('an absent lang falls back to the Arabic document\'s <html lang>', async () => {
    const r = await analysis('loc_ar', { content: AR_PROSE, keyphrase: 'زجاجات بلاستيكية', title: 'زجاجات بلاستيكية للتصدير' });
    assert.equal(r.json.language, 'ar');
    assert.equal(r.json.languageSource, 'document');
    assert.equal(r.json.direction, 'rtl');
    const texts = [...r.json.checks.seo, ...r.json.checks.readability].map((c) => c.text).filter(Boolean);
    assert.ok(texts.some(arabic), 'an Arabic document must be answered in Arabic');
  });

  await ok('the request body\'s <html lang> outranks the stored record body', async () => {
    // The stored record is the English document; the body being analysed declares Arabic.
    const r = await analysis('loc_en', { content: doc('ar', AR_PROSE), keyphrase: 'زجاجات بلاستيكية' });
    assert.equal(r.json.language, 'ar');
    assert.equal(r.json.languageSource, 'document');
    assert.equal(r.json.direction, 'rtl');
  });

  await ok('nothing declared anywhere falls back to ar, as the last resort, and names that source', async () => {
    const r = await analysis('loc_none', { content: EN_PROSE, keyphrase: 'PET bottles' });
    assert.equal(r.json.language, 'ar');
    assert.equal(r.json.languageSource, 'default');
    assert.equal(r.json.languageSupported, true);
  });

  await ok('a malformed lang is treated as absent (not as a foreign language that was refused)', async () => {
    const r = await analysis('loc_en', { content: EN_PROSE, keyphrase: 'PET bottles', lang: '!!!' });
    assert.equal(r.json.language, 'en', 'falls through to the document');
    assert.equal(r.json.languageSource, 'document');
    assert.equal(r.json.languageSupported, true);
    assert.equal(r.json.message, undefined);
  });

  await ok('a document that declares a language the build does not implement falls back to ar', async () => {
    const r = await analysis('loc_de', { content: EN_PROSE, keyphrase: 'PET bottles' });
    assert.equal(r.json.language, 'ar');
    assert.equal(r.json.languageSource, 'default', 'de is declared but not implemented, so it cannot be the source of an analysis');
  });

  /* ---------------------------------------------------------------- D4: title width */

  await ok('titleWidth is a number on the independent path, labelled an estimate', async () => {
    const r = await analysis('loc_en', { content: EN_PROSE, keyphrase: 'PET bottles', title: 'PET bottles export', lang: 'en' });
    assert.equal(typeof r.json.measurements.titleWidth, 'number');
    assert.ok(r.json.measurements.titleWidth > 0);
    assert.equal(r.json.measurements.titleWidthEstimate, true);
    assert.equal(r.json.measurements.titleWidthMethod, 'nominal-unigram-per-char-class');
  });

  await ok('the estimate agrees with the Rust title row for the same string', async () => {
    const r = await analysis('loc_en', { content: EN_PROSE, keyphrase: 'PET bottles', title: 'PET bottles export', lang: 'en' });
    const row = r.json.contentAssessments.find((x) => x.id === 'title');
    assert.ok(row && typeof row.detail === 'string', 'the Rust title row carries its own detail: ' + JSON.stringify(row));
    const rustPx = Number((row.detail.match(/(\d+)\s*px/) || [])[1]);
    assert.ok(rustPx > 0, 'Rust detail: ' + row.detail);
    assert.equal(r.json.measurements.titleWidth, rustPx, 'JS estimate and Rust width_px must not disagree');
    const chars = [...'PET bottles export'].length;
    assert.match(row.detail, new RegExp('^' + chars + ' chars'));
  });

  await ok('Arabic is narrower than English at the same character count, and both match Rust', async () => {
    // Exactly the same number of characters in both scripts. Spaces are Latin-block characters and
    // are charged 7.2px in both strings, so the comparison isolates the script.
    const enTitle = 'PET bottles export l';
    const arTitle = Array.from('زجاجات بلاستيكية معبأة للتصدير والبيع بالجملة').slice(0, Array.from(enTitle).length).join('');
    assert.equal([...arTitle].length, [...enTitle].length, 'fixtures must be equal-length');

    const en = await analysis('loc_en', { content: EN_PROSE, keyphrase: 'PET bottles', title: enTitle, lang: 'en' });
    const ar = await analysis('loc_ar', { content: AR_PROSE, keyphrase: 'زجاجات بلاستيكية', title: arTitle, lang: 'ar' });

    const enPx = en.json.measurements.titleWidth;
    const arPx = ar.json.measurements.titleWidth;
    const count = [...enTitle].length;
    // The estimator's own arithmetic, restated here: 7.2px per Latin character, 6.6px per
    // Arabic-block character (U+0600–U+06FF). Asserting the sum, not just the shape, is what makes
    // "narrower by design" checkable rather than a coincidence of two strings.
    const px = (s) => Math.round([...String(s)].reduce((t, ch) => t + (ch.codePointAt(0) >= 0x0600 && ch.codePointAt(0) <= 0x06ff ? 6.6 : 7.2), 0));
    assert.equal(enPx, px(enTitle), 'English ' + count + ' chars');
    assert.equal(arPx, px(arTitle), 'Arabic ' + count + ' chars');
    assert.equal(enPx, Math.round(count * 7.2), 'an all-Latin title is exactly 7.2px per character');
    assert.ok(arPx < enPx, `Arabic ${arPx}px must be narrower than English ${enPx}px at ${count} characters`);
    assert.equal(Number(arPx / enPx < 1 ? 1 : 0), 1, 'the documented relationship: Arabic is the narrower script');

    // Both agree with the Rust assessment of the same title — the estimate is not a second opinion.
    for (const [label, res, title] of [['en', en, enTitle], ['ar', ar, arTitle]]) {
      const row = res.json.contentAssessments.find((x) => x.id === 'title');
      const rustPx = Number((row.detail.match(/(\d+)\s*px/) || [])[1]);
      assert.equal(res.json.measurements.titleWidth, rustPx, label + ' — Rust detail: ' + row.detail);
      assert.equal([...String(title)].length, Number((row.detail.match(/^(\d+) chars/) || [])[1]));
    }
    console.log(`    title width @${count} chars: English ${enPx}px · Arabic ${arPx}px (Arabic/Latin = ${(arPx / enPx).toFixed(3)}, 6.6/7.2 = ${(6.6 / 7.2).toFixed(3)})`);
  });

  await ok('an empty title is 0px, not null and not a crash', async () => {
    const r = await analysis('loc_en', { content: EN_PROSE, keyphrase: 'PET bottles', title: '', lang: 'en' });
    assert.equal(r.json.measurements.titleWidth, 0);
    assert.equal(r.json.measurements.titleWidthEstimate, true);
  });

  /* ---------------------------------------------------------------- D5: per-check source */

  await ok('every check row carries the component that produced it', async () => {
    const r = await analysis('loc_en', { content: EN_PROSE, keyphrase: 'PET bottles', title: 'PET bottles export', lang: 'en' });
    const rows = [...r.json.checks.seo, ...r.json.checks.readability];
    assert.ok(rows.length >= 9, 'rows: ' + rows.length);
    for (const row of rows) {
      assert.equal(typeof row.source, 'string', 'row ' + row.id + ' lost its source');
      assert.ok(['rust-wasm', 'rust-score'].includes(row.source), 'row ' + row.id + ' source: ' + row.source);
    }
    assert.ok(rows.some((x) => x.source === 'rust-wasm'));
    // Scores are the scored path, and say so — separately from the row they came from.
    assert.equal(r.json.scores.seo.source, 'rust-score');
    assert.equal(r.json.scores.readability.source, 'rust-score');
    assert.equal(r.json.scoring.source, 'rust-score');
    assert.equal(r.json.distribution.engine, 'rust-wasm');
  });

  await ok('the restored fields are additive: the documented row shape is unchanged', async () => {
    const r = await analysis('loc_en', { content: EN_PROSE, keyphrase: 'PET bottles', lang: 'en' });
    const row = r.json.checks.seo[0];
    for (const key of ['id', 'score', 'rating', 'hasScore', 'text']) {
      assert.ok(key in row, 'the row must keep ' + key);
    }
    assert.ok('source' in row, 'and gain `source`');
    for (const key of ['language', 'languageSupported', 'languageSource', 'analysisLanguage', 'direction', 'distribution', 'feature', 'keyphrases', 'contentAssessments', 'input', 'scores', 'scoring', 'checks', 'recommendations', 'measurements', 'notes']) {
      assert.ok(key in r.json, 'top-level ' + key + ' must survive');
    }
  });
} finally {
  try { srv.server.close(); if (srv.identity.close) await srv.identity.close(); if (srv.store.close) await srv.store.close(); } catch {}
  fs.rmSync(W, { recursive: true, force: true });
}

if (fails.length) {
  console.error('\n' + fails.length + ' M7 LOCALE CHECK(S) FAILED:\n  - ' + fails.join('\n  - '));
  process.exit(1);
}
console.log('\nALL ' + n + ' M7 LOCALE / TITLE-WIDTH / SOURCE CHECKS PASSED');
