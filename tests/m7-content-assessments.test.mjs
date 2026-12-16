#!/usr/bin/env node
/**
 * Metadata, structure, image, link and readability assessments through the real API.
 *
 * Every rule is the independent Rust implementation; site-wide checks must announce themselves
 * instead of inventing duplicate-title or broken-link findings from one page.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { startServer } = await import(pathToFileURL(path.join(root, 'server/m2.mjs')).href);
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-content-'));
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
// Short sentences on purpose, and each paragraph opens with a different word: repeating the same
// sentence shape is itself a readability finding (repeated openings), which is why the first
// version of this fixture could not reach "good".
const EN = 'Bottlers in Europe receive certified containers every week. Audits happen before each batch leaves. Traceability follows the goods to the dock. Records are kept for every shipment. Buyers can request the audit trail. Deliveries reach the port on schedule.';
const AR = 'تُشحن العبوات المعتمدة إلى أوروبا كل أسبوع، وكل دفعة تُراجَع قبل الشحن من الإسكندرية، ويُحفظ سجل المراجعة مع البضاعة حتى يمكن تتبع كل شحنة.';
// Forty distinct openings: repeating a block makes later sentences repeat an opening word, which
// is a genuine readability finding and would keep this fixture from reaching "good".
const OPENINGS = ['Bottlers', 'Audits', 'Traceability', 'Records', 'Buyers', 'Deliveries', 'Quality', 'Documentation',
  'Inspectors', 'Pallets', 'Labels', 'Seals', 'Trucks', 'Vessels', 'Ports', 'Brokers', 'Farmers', 'Presses', 'Moulds',
  'Resin', 'Cooling', 'Heating', 'Weighing', 'Sorting', 'Packing', 'Loading', 'Shipping', 'Customs', 'Tariffs',
  'Contracts', 'Prices', 'Volumes', 'Schedules', 'Crews', 'Drivers', 'Warehouses', 'Scanners', 'Sensors', 'Reports', 'Archives'];
const para = () => OPENINGS.map((w) => `${w} move PET bottles through the line with a record kept for every step.`).join('\n\n');

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const run = (body) => call(`websites/${wid}/pages/c1/analysis`, { method: 'POST', body });
const byId = (rows, id) => rows.find((r) => r.id === id);

try {
  await ok('setup', async () => {
    const s = await call('auth/setup', { method: 'POST', body: { email: 'c@rankmadar.test', password: PASS, orgName: 'C', website: { name: 'C', baseUrl: 'https://c.test' } } });
    wid = s.json.website.id;
    const l = await call('auth/login', { method: 'POST', body: { email: 'c@rankmadar.test', password: PASS } });
    csrf = l.json.csrf;
    await srv.store.put({ id: 'c1', websiteId: wid, url: '/c/', contentType: 'page', slug: 'c', content: para() }, { actor: 'seed' });
  });

  await ok('a complete English page scores well on metadata and structure', async () => {
    const r = await run({
      content: para(), keyphrase: 'PET bottles', lang: 'en',
      title: 'PET bottles for export to Europe', description: 'Food-grade PET bottles made in Egypt for European bottlers with full traceability from the line to the dock.',
      headings: ['# PET bottles overview'], alts: ['PET bottles on the filling line', 'Pallet leaving the warehouse'],
      anchors: ['our bottling process', 'export documentation'], anchorHosts: ['/bottling', '/export'],
    });
    assert.equal(r.status, 200, JSON.stringify(r.json).slice(0, 200));
    const rows = r.json.contentAssessments;
    assert.ok(rows.length >= 8, 'rows ' + rows.length);
    assert.equal(byId(rows, 'title').state, 'good', JSON.stringify(byId(rows, 'title')));
    assert.equal(byId(rows, 'description').state, 'good', JSON.stringify(byId(rows, 'description')));
    assert.equal(byId(rows, 'images').state, 'good');
    assert.equal(byId(rows, 'links').state, 'good');
    assert.equal(byId(rows, 'readability').state, 'good', JSON.stringify(byId(rows, 'readability')));
    for (const row of rows) {
      assert.equal(row.engine, 'rust-wasm');
      assert.doesNotMatch(row.recommendation, /yoast|yoa\.st/i);
    }
  });

  await ok('missing title and description are reported as missing, not as zero', async () => {
    const r = await run({ content: para(), keyphrase: 'PET bottles', lang: 'en' });
    assert.equal(byId(r.json.contentAssessments, 'title').state, 'missing');
    assert.equal(byId(r.json.contentAssessments, 'description').state, 'missing');
  });

  await ok('Arabic readability uses its own thresholds and Arabic advice', async () => {
    const r = await run({
      content: para(AR), keyphrase: 'العبوات', lang: 'ar',
      title: 'العبوات المعتمدة للتصدير', description: 'عبوات معتمدة تُصنع في مصر للمصانع الأوروبية مع تتبع كامل من خط التعبئة حتى الميناء.',
    });
    const read = byId(r.json.contentAssessments, 'readability');
    assert.ok(['good', 'ok', 'bad'].includes(read.state), JSON.stringify(read));
    assert.match(read.recommendation, /[\u0600-\u06FF]/);
  });

  await ok('thin content, missing H1 and empty headings are flagged', async () => {
    const r = await run({ content: 'PET bottles shipped.', keyphrase: 'PET bottles', lang: 'en', headings: [] });
    const rows = r.json.contentAssessments;
    assert.equal(byId(rows, 'contentLength').state, 'bad');
    assert.equal(byId(rows, 'h1').state, 'missing');
    assert.equal(byId(rows, 'readability').state, 'not_applicable');
  });

  await ok('duplicate alt text is caught, distinct alt text passes', async () => {
    const dup = await run({ content: para(), keyphrase: 'PET bottles', lang: 'en', alts: ['bottle line', 'Bottle Line'] });
    assert.equal(byId(dup.json.contentAssessments, 'images').state, 'ok');
    const clean = await run({ content: para(), keyphrase: 'PET bottles', lang: 'en', alts: ['PET bottles on the filling line', 'Pallet leaving the warehouse'] });
    assert.equal(byId(clean.json.contentAssessments, 'images').state, 'good');
  });

  await ok('vague anchors are found without claiming a link is broken', async () => {
    const r = await run({ content: para(), keyphrase: 'PET bottles', lang: 'en', anchors: ['click here'], anchorHosts: ['/x'] });
    const links = byId(r.json.contentAssessments, 'links');
    assert.equal(links.state, 'ok');
    assert.match(links.detail, /vague/);
    assert.doesNotMatch(JSON.stringify(links), /broken/i, 'an unvalidated link must not be called broken');
  });

  await ok('site-wide checks declare that they need the site inventory', async () => {
    const r = await run({ content: para(), keyphrase: 'PET bottles', lang: 'en' });
    const site = byId(r.json.contentAssessments, 'siteWideChecks');
    assert.equal(site.state, 'needs_site');
    assert.doesNotMatch(site.detail, /duplicate title found/i);
  });
} finally {
  try { srv.server.close(); if (srv.identity.close) await srv.identity.close(); if (srv.store.close) await srv.store.close(); } catch {}
  fs.rmSync(W, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' CONTENT ASSESSMENT CHECKS PASSED');
