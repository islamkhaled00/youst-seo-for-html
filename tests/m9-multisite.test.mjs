#!/usr/bin/env node
/**
 * M9 — multi-site central management, proven against a real server.
 *
 * Two organizations, three websites, pages with stored analyses. Every aggregate asserted here is
 * computed from the seed by this test, not read back from the code under test:
 *   • averages are recomputed from the analysis blobs the seed actually stored;
 *   • issue counts are recomputed from the stored findings;
 *   • the health breakdown is compared to a map built from those same blobs.
 *
 * What it pins:
 *   • tenant isolation: another organization's website answers 404 (and its name never leaks),
 *     never appears in an inventory, and is never analysed by a bulk run;
 *   • search / status filter / pagination correctness on values the seed fixed;
 *   • bulk analysis is bounded (maxPages, maxConcurrency), resumable (cursor until done) and
 *     tenant-safe (cursor bound to its website);
 *   • the same URL path on two websites stays independent.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { analyzeIndependent } from '@rankmadar/core';
import {
  MAX_BULK_PAGES, MAX_BULK_CONCURRENCY, DEFAULT_INVENTORY_LIMIT,
} from '../packages/rankmadar-core/src/lib/multisite.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-m9-'));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { startServer } = await import(pathToFileURL(path.join(root, 'server/m2.mjs')).href);
const srv = await startServer({ env: { ...process.env, RANKMADAR_DATA: path.join(dir, 'data'), RANKMADAR_PORT: '0', NODE_ENV: 'test' } });

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const PASS = 'Quartz-Orbit-9n!v';

/* ------------------------------------------------------------------ HTTP clients */

function client() {
  const c = { cookie: '', csrf: '' };
  c.call = async (p, { method = 'GET', headers = {}, body, csrf = true } = {}) => {
    const h = Object.assign({}, headers);
    if (c.cookie) h.cookie = c.cookie;
    if (body !== undefined) h['content-type'] = 'application/json';
    if (csrf && c.csrf && method !== 'GET') h['x-csrf-token'] = c.csrf;
    const res = await fetch(srv.url + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const raw of (res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean))) {
      const kv = raw.split(';')[0];
      if (kv.startsWith('rm_sid=')) c.cookie = kv;
    }
    let json = null;
    try { json = await res.json(); } catch { /* html or empty */ }
    return { status: res.status, json, headers: res.headers, text: json ? null : null };
  };
  c.login = async (email) => {
    const r = await c.call('/api/v1/auth/login', { method: 'POST', body: { email, password: PASS } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    c.csrf = r.json.csrf;
    return r.json;
  };
  return c;
}

const ownerA = client();
const ownerB = client();
const admin = (p, opts) => ownerA.call('/api/admin' + p, opts);

/* ------------------------------------------------------------------ seed helpers */

const round1 = (v) => Math.round(v * 10) / 10;

/** The stored shape the CLI writes — reproduced here so a change in the layer is caught. */
function analysisBlob(res, rec) {
  return {
    engine: res.engine,
    engineVersion: 'rankmadar-core@1.0.0',
    seo: res.checks.seo,
    readability: res.checks.readability,
    scores: { seo: res.scores.seo, readability: res.scores.readability, seoState: res.scores.seoState, readabilityState: res.scores.readabilityState },
    scoring: res.scoring,
    distribution: res.distribution,
    keyphrases: res.keyphrases,
    contentAssessments: res.contentAssessments,
    language: res.language,
    languageSource: 'record',
    words: res.measurements.wordCount,
    at: new Date().toISOString(),
    contentHash: rec.contentHash,
  };
}

const FILLER = 'The plant ships certified containers to bottlers across Europe every week, and each batch is audited before it leaves the warehouse in Alexandria, with the audit record travelling with the goods.';
const bodyFor = (kp, hits = 6, lines = 8) => Array.from({ length: lines }, (_, i) => `${i < hits ? kp + ' ' : ''}Line ${i} — ${FILLER}`).join('\n\n');

/** Seed one page; returns the aggregate contribution it makes (or null when unanalysed). */
async function seedPage({ wid, id, url, title, description, keyphrase, content, analysed, stale = false, contentHash }) {
  const hash = contentHash || (content ? 'h-' + id : null);
  const rec = { id, websiteId: wid, url, slug: String(url).replace(/^\//, ''), title, description, keyphrase, content, contentType: 'page', contentHash: hash };
  let contribution = null;
  if (analysed) {
    const res = await analyzeIndependent({ content, title, description, slug: rec.slug, keyphrase, lang: 'en', permalink: url });
    rec.analysis = analysisBlob(res, rec);
    if (stale) {
      // A different content hash than the one the analysis recorded: stored, but out of date.
      rec.contentHash = 'changed-' + id;
      rec.analysis.contentHash = hash;
      rec.analysisStale = true;
    }
    const findings = [...res.checks.seo, ...res.checks.readability].filter((f) => f && f.id);
    contribution = {
      id,
      seo: res.scores.seo,
      readability: res.scores.readability,
      bad: findings.filter((f) => f.rating === 'bad').length,
      ok: findings.filter((f) => f.rating === 'ok').length,
      good: findings.filter((f) => f.rating === 'good').length,
      at: rec.analysis.at,
      findings,
    };
  }
  await srv.store.put(rec, { actor: 'seed' });
  return contribution;
}

/** Expected aggregates for one site, from the contributions the seed produced. */
function expectAggregates(pages, contributions) {
  const list = contributions.filter(Boolean);
  const seo = list.map((c) => c.seo).filter((v) => typeof v === 'number');
  const readability = list.map((c) => c.readability).filter((v) => typeof v === 'number');
  return {
    total: pages,
    analysed: list.length,
    unanalysed: pages - list.length,
    seo: seo.length ? round1(seo.reduce((a, b) => a + b, 0) / seo.length) : null,
    readability: readability.length ? round1(readability.reduce((a, b) => a + b, 0) / readability.length) : null,
    bad: list.reduce((a, c) => a + c.bad, 0),
    good: list.reduce((a, c) => a + c.good, 0),
    lastAnalysedAt: list.length ? list.map((c) => c.at).sort().slice(-1)[0] : null,
  };
}

/* ------------------------------------------------------------------ seed */

let orgAId = '';
let siteA1 = '';
let siteA2 = '';
let siteB = '';
const a1Contrib = [];
let a1Expected = null;
let b1Expected = null;
let healthExpected = null;
let aboutTitles = {};

try {
  await ok('the admin shell and its assets are served without third-party references', async () => {
    const ar = await fetch(srv.url + '/admin');
    assert.equal(ar.status, 200);
    const html = await ar.text();
    assert.match(html, /<html lang="ar" dir="rtl">/);
    assert.match(html, /\/__rankmadar\/admin\/admin\.css/);
    assert.match(html, /\/__rankmadar\/admin\/admin\.js/);
    assert.doesNotMatch(html, /https?:\/\/(?!127\.0\.0\.1)/, 'no third-party asset may be referenced');
    assert.match(html, /data-max-pages="\d+"/);
    const en = await (await fetch(srv.url + '/admin?lang=en')).text();
    assert.match(en, /<html lang="en" dir="ltr">/);

    for (const [name, type] of [['admin.css', 'text/css'], ['admin.js', 'application/javascript']]) {
      const r = await fetch(srv.url + '/__rankmadar/admin/' + name);
      assert.equal(r.status, 200, name);
      assert.match(r.headers.get('content-type') || '', new RegExp(type));
      assert.equal(r.headers.get('cache-control'), 'no-cache');
      assert.ok((await r.text()).length > 2000, name + ' is not empty');
    }
    assert.equal((await fetch(srv.url + '/__rankmadar/admin/../server/admin.mjs')).status, 404, 'no traversal');
    assert.equal((await fetch(srv.url + '/__rankmadar/admin/nope.js')).status, 404);
  });

  await ok('the dashboard API refuses an anonymous caller and needs the session CSRF token', async () => {
    const anon = await fetch(srv.url + '/api/admin/sites');
    assert.equal(anon.status, 401, 'inventory must not be public');
    assert.equal((await anon.json()).error.code, 'UNAUTHENTICATED');
    const anonBulk = await fetch(srv.url + '/api/admin/sites/w/bulk-analysis', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(anonBulk.status, 401);
  });

  await ok('two organizations and three websites exist', async () => {
    const setup = await ownerA.call('/api/v1/auth/setup', { method: 'POST', body: { email: 'm9a@rankmadar.test', password: PASS, orgName: 'Alpha Group', website: { name: 'Alpha Packaging', baseUrl: 'https://alpha.test' } } });
    assert.equal(setup.status, 201, JSON.stringify(setup.json));
    orgAId = setup.json.org.id;
    siteA1 = setup.json.website.id;
    await ownerA.login('m9a@rankmadar.test');

    const a2 = await ownerA.call('/api/v1/websites', { method: 'POST', body: { name: 'Atlas Plants', baseUrl: 'https://atlas.test' } });
    assert.equal(a2.status, 201, JSON.stringify(a2.json));
    siteA2 = a2.json.website.id;

    // The second tenant is seeded through the same identity store the server uses (a real second
    // customer: its own organization, its own owner, its own website).
    const orgB = await srv.identity.createOrg({ name: 'Beta Group', actorId: null });
    const userB = await srv.identity.createUser({ email: 'm9b@rankmadar.test', password: PASS, orgId: orgB.id, role: 'platform_owner' });
    const b1 = await srv.identity.createWebsite({ orgId: orgB.id, name: 'Beta Bottling', baseUrl: 'https://beta.test', actorId: userB.id });
    siteB = b1.id;
    await ownerB.login('m9b@rankmadar.test');

    assert.notEqual(orgAId, orgB.id);
    assert.ok(siteA1 && siteA2 && siteB);
  });

  await ok('pages with stored analyses are seeded for both tenants (same /about/ path on A and B)', async () => {
    const A1 = [
      { id: 'alpha_home', url: '/', title: 'PET bottles for export', description: 'Food-grade PET bottles from Egypt for European bottlers.', keyphrase: 'PET bottles', content: bodyFor('PET bottles', 6), analysed: true },
      { id: 'alpha_about', url: '/about/', title: 'About Alpha Packaging', description: 'Who we are and how our lines are audited.', keyphrase: 'packaging plant', content: bodyFor('packaging plant', 4), analysed: true },
      { id: 'alpha_products', url: '/products/', title: 'Products', description: 'Bottle ranges.', keyphrase: 'bottles', content: bodyFor('', 0, 6), analysed: false },
      { id: 'alpha_p1', url: '/products/a/', title: 'Range A', description: 'Range A bottles.', keyphrase: '', content: bodyFor('', 0, 5), analysed: false },
      { id: 'alpha_p2', url: '/products/b/', title: 'Range B', description: 'Range B bottles.', keyphrase: '', content: bodyFor('', 0, 5), analysed: false },
      { id: 'alpha_p3', url: '/products/c/', title: 'Range C', description: 'Range C bottles.', keyphrase: '', content: bodyFor('', 0, 5), analysed: false },
      { id: 'alpha_p4', url: '/products/d/', title: 'Range D', description: 'Range D bottles.', keyphrase: '', content: bodyFor('', 0, 5), analysed: false },
    ];
    for (const p of A1) a1Contrib.push(await seedPage({ wid: siteA1, ...p }));
    a1Expected = expectAggregates(A1.length, a1Contrib);

    const B1 = [
      { id: 'beta_about', url: '/about/', title: 'About Beta Bottling', description: 'A different tenant, a different page, the same path.', keyphrase: 'bottling line', content: bodyFor('bottling line', 5), analysed: true },
      { id: 'beta_home', url: '/', title: 'Beta Bottling | industrial lines', description: 'Bottling lines for beverage producers.', keyphrase: 'bottling line', content: bodyFor('bottling line', 3), analysed: true },
    ];
    const bContrib = [];
    for (const p of B1) bContrib.push(await seedPage({ wid: siteB, ...p }));
    b1Expected = expectAggregates(B1.length, bContrib);

    aboutTitles = {
      a1: srv.store.get('alpha_about').title,
      b1: srv.store.get('beta_about').title,
    };
    assert.notEqual(aboutTitles.a1, aboutTitles.b1);

    // Atlas Plants is deliberately empty: it proves the empty state and the `empty` filter.
    assert.equal((await srv.store.list({ limit: 1000 })).rows.filter((r) => r.websiteId === siteA2).length, 0);
  });

  await ok('inventory lists only the caller\'s sites, with aggregates computed from the seed', async () => {
    const r = await admin('/sites');
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const ids = r.json.rows.map((x) => x.id);
    assert.deepEqual(ids.sort(), [siteA1, siteA2].sort(), 'exactly the two sites of this organization');
    assert.equal(r.json.total, 2);

    const alpha = r.json.rows.find((x) => x.id === siteA1);
    assert.equal(alpha.name, 'Alpha Packaging');
    assert.equal(alpha.baseUrl, 'https://alpha.test');
    assert.equal(alpha.pages.total, a1Expected.total);
    assert.equal(alpha.pages.analysed, a1Expected.analysed);
    assert.equal(alpha.pages.unanalysed, a1Expected.unanalysed);
    assert.equal(alpha.pages.stale, 0);
    assert.equal(alpha.scores.seo, a1Expected.seo, 'average SEO comes from the stored analyses');
    assert.equal(alpha.scores.readability, a1Expected.readability);
    assert.equal(alpha.issues.bad, a1Expected.bad, 'issue count by state sums the stored findings');
    assert.equal(alpha.issues.good, a1Expected.good);
    assert.equal(alpha.lastAnalysedAt, a1Expected.lastAnalysedAt);
    assert.equal(alpha.status, 'partial', 'two of seven pages analysed');
    assert.equal(alpha.capabilities.analyse, true, 'this caller may run a bulk analysis here');
    assert.equal(alpha.capabilities.selectable, true);

    const atlas = r.json.rows.find((x) => x.id === siteA2);
    assert.equal(atlas.pages.total, 0);
    assert.equal(atlas.status, 'empty');
    assert.equal(atlas.scores.seo, null);

    assert.deepEqual(r.json.counts.byStatus, { ok: 0, partial: 1, stale: 0, empty: 1 });
    assert.equal(r.json.limits.maxLimit, 100);
    assert.equal(r.json.limits.defaultLimit, DEFAULT_INVENTORY_LIMIT);
  });

  await ok('search matches name and URL, and never leaks another tenant\'s site', async () => {
    const byName = await admin('/sites?q=alp');
    assert.deepEqual(byName.json.rows.map((x) => x.id), [siteA1]);
    const byUrl = await admin('/sites?q=' + encodeURIComponent('atlas.test'));
    assert.deepEqual(byUrl.json.rows.map((x) => x.id), [siteA2]);
    const foreign = await admin('/sites?q=beta');
    assert.equal(foreign.json.rows.length, 0, 'a tenant cannot search another tenant into view');
    assert.equal(foreign.json.total, 0);
    const noMatch = await admin('/sites?q=zzz-nothing');
    assert.equal(noMatch.json.rows.length, 0);
  });

  await ok('status filter selects on the derived status and an unknown status matches nothing', async () => {
    assert.deepEqual((await admin('/sites?status=partial')).json.rows.map((x) => x.id), [siteA1]);
    assert.deepEqual((await admin('/sites?status=empty')).json.rows.map((x) => x.id), [siteA2]);
    assert.deepEqual((await admin('/sites?status=ok')).json.rows.map((x) => x.id), []);
    assert.deepEqual((await admin('/sites?status=stale')).json.rows.map((x) => x.id), []);
    assert.deepEqual((await admin('/sites?status=bogus')).json.rows.map((x) => x.id), [], 'an unknown filter must not mean "all"');
    assert.equal((await admin('/sites?status=all')).json.rows.length, 2);
  });

  await ok('pagination clamps the limit and reports the window it served', async () => {
    const first = await admin('/sites?limit=1');
    assert.equal(first.json.rows.length, 1);
    assert.equal(first.json.total, 2);
    assert.equal(first.json.limit, 1);
    assert.equal(first.json.hasMore, true);

    const second = await admin('/sites?limit=1&offset=1');
    assert.equal(second.json.rows.length, 1);
    assert.notEqual(second.json.rows[0].id, first.json.rows[0].id);
    assert.equal(second.json.hasMore, false);

    const fallback = await admin('/sites?limit=0');
    assert.equal(fallback.json.limit, DEFAULT_INVENTORY_LIMIT, 'limit=0 must fall back, not return nothing');

    const capped = await admin('/sites?limit=5000');
    assert.equal(capped.json.limit, 100, 'the documented maximum is enforced');
  });

  await ok('per-site detail summarises settings, health by assessment and revisions', async () => {
    const r = await admin('/sites/' + siteA1);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.site.id, siteA1);
    assert.equal(r.json.site.orgId, orgAId);
    assert.equal(r.json.settings.name, 'Alpha Packaging');
    assert.equal(r.json.settings.baseUrl, 'https://alpha.test');
    assert.ok(Array.isArray(r.json.settings.defaults));
    assert.ok(Array.isArray(r.json.settings.templates));
    assert.equal(r.json.pages.total, a1Expected.total);
    assert.equal(r.json.scores.seo, a1Expected.seo);
    assert.equal(r.json.capabilities.analyse, true);
    assert.equal(r.json.bulk.maxPages, MAX_BULK_PAGES);
    assert.equal(r.json.bulk.maxConcurrency, MAX_BULK_CONCURRENCY);

    // Health by assessment id, compared to a map built from the seeded blobs.
    healthExpected = new Map();
    for (const c of a1Contrib.filter(Boolean)) {
      const seen = new Set();
      for (const f of c.findings) {
        if (seen.has(f.id)) continue;
        seen.add(f.id);
        const row = healthExpected.get(f.id) || { pages: 0, bad: 0, ok: 0, good: 0 };
        const rating = f.rating === 'bad' || f.rating === 'good' ? f.rating : 'ok';
        row.pages++;
        row[rating]++;
        healthExpected.set(f.id, row);
      }
    }
    const byId = new Map(r.json.health.assessments.map((x) => [x.id, x]));
    assert.equal(byId.size, healthExpected.size, 'one row per assessment id');
    for (const [id, want] of healthExpected) {
      const got = byId.get(id);
      assert.ok(got, 'missing assessment ' + id);
      assert.deepEqual({ pages: got.pages, bad: got.bad, ok: got.ok, good: got.good }, want, 'health mismatch for ' + id);
    }
    assert.equal(r.json.health.totals.bad, a1Expected.bad);

    // Revisions: the seed wrote every page, so the site has history and a 7-day window.
    assert.equal(r.json.revisions.windowDays, 7);
    assert.equal(r.json.revisions.windowApplied, true);
    assert.equal(r.json.revisions.recent, a1Expected.total, 'one create revision per seeded page');
    assert.equal(r.json.revisions.scannedPages, a1Expected.total);

    assert.equal(r.json.pageRows.length, Math.min(20, a1Expected.total));
    assert.equal(r.json.pageRowCount, Math.min(20, a1Expected.total));
    const withScores = r.json.pageRows.filter((p) => p.analysed);
    assert.equal(withScores.length, a1Expected.analysed);
  });

  await ok('a website from another organization answers 404 and discloses nothing', async () => {
    const foreign = await ownerB.call('/api/admin/sites/' + siteA1);
    assert.equal(foreign.status, 404);
    assert.equal(foreign.json.error.code, 'ENOTFOUND', 'the same code the REST API uses for a scoped miss');
    const missing = await ownerB.call('/api/admin/sites/web_does_not_exist');
    assert.equal(missing.status, 404);
    assert.equal(missing.json.error.code, foreign.json.error.code);
    assert.equal(missing.json.error.message, foreign.json.error.message, 'foreign and unknown are indistinguishable');
    assert.doesNotMatch(JSON.stringify(foreign.json), /Alpha/, 'the site name must not leak');

    assert.deepEqual((await ownerB.call('/api/admin/sites')).json.rows.map((x) => x.id), [siteB]);

    const bulkForeign = await ownerB.call('/api/admin/sites/' + siteA1 + '/bulk-analysis', { method: 'POST', body: { maxPages: 5 } });
    assert.equal(bulkForeign.status, 404, 'bulk analysis is not a way around the tenant wall');

    const detailForA2 = await admin('/sites/' + siteB);
    assert.equal(detailForA2.status, 404, 'and the reverse direction too');
    assert.equal((await admin('/sites/' + siteB + '/bulk-analysis', { method: 'POST', body: {} })).status, 404);
  });

  await ok('the same path on two websites resolves to different metadata', async () => {
    const a1 = await admin('/sites/' + siteA1);
    const b1 = await ownerB.call('/api/admin/sites/' + siteB);
    assert.equal(b1.status, 200, 'the other tenant reads its own site');
    const a1About = a1.json.pageRows.find((p) => p.url === '/about/');
    const b1About = b1.json.pageRows.find((p) => p.url === '/about/');
    assert.ok(a1About && b1About, 'both sites have an /about/ page');
    assert.notEqual(a1About.id, b1About.id, 'page identity is per website');
    assert.notEqual(a1About.title, b1About.title, 'the records are independent');
    assert.equal(a1About.title, aboutTitles.a1);
    assert.equal(b1About.title, aboutTitles.b1);
    assert.equal(a1.json.site.id, siteA1);
    assert.equal(b1.json.site.id, siteB);
  });

  await ok('the caller\'s own profile reports the limits the UI renders', async () => {
    const r = await admin('/me');
    assert.equal(r.status, 200);
    assert.equal(r.json.user.email, 'm9a@rankmadar.test');
    assert.ok(r.json.permissions.includes('analysis.run'));
    assert.equal(r.json.limits.bulk.maxPages, MAX_BULK_PAGES);
    assert.equal(r.json.limits.inventory.maxLimit, 100);
    assert.equal(typeof r.json.csrf, 'string');
  });

  await ok('the CSRF token is required for a bulk run from a cookie session', async () => {
    const r = await admin('/sites/' + siteA1 + '/bulk-analysis', { method: 'POST', body: {}, csrf: false });
    assert.equal(r.status, 403);
    assert.equal(r.json.error.code, 'CSRF_FAILED');
    const wrong = await admin('/sites/' + siteA1 + '/bulk-analysis', { method: 'POST', body: {}, csrf: false, headers: { 'x-csrf-token': 'nope' } });
    assert.equal(wrong.status, 403);
  });

  let bulkCursor = null;
  let bulkAnalysed = 0;

  await ok('bulk analysis is bounded, resumable and runs the existing engine', async () => {
    const first = await admin('/sites/' + siteA1 + '/bulk-analysis', { method: 'POST', body: { maxPages: 2, concurrency: 99 } });
    assert.equal(first.status, 200, JSON.stringify(first.json).slice(0, 300));
    assert.equal(first.json.analysed.length, 2, 'maxPages is a real bound');
    assert.equal(first.json.skipped.length, 0);
    assert.equal(first.json.errors.length, 0);
    assert.equal(first.json.limits.pageLimit, 2);
    assert.equal(first.json.limits.concurrency, MAX_BULK_CONCURRENCY, 'concurrency is clamped to the documented maximum');
    assert.equal(first.json.eligible, 5, 'five pages had no independent analysis');
    assert.equal(first.json.remaining, 3);
    assert.equal(first.json.done, false);
    assert.equal(typeof first.json.cursor, 'string');
    bulkCursor = first.json.cursor;
    bulkAnalysed += first.json.analysed.length;

    // The engine that produced the numbers is the one the product ships.
    const spec = first.json.analysed[0];
    const stored = srv.store.get(spec.id);
    assert.equal(stored.analysis.engine, 'rust-wasm');
    assert.equal(stored.analysis.scoring.source, 'rust-score');
    assert.equal(typeof stored.analysis.scores.seo, 'number');
    assert.equal(stored.analysisStale, false);
    assert.ok(stored.version > 1, 'the analysis was written to the record it belongs to');

    const second = await admin('/sites/' + siteA1 + '/bulk-analysis', { method: 'POST', body: { maxPages: 2, cursor: bulkCursor } });
    assert.equal(second.json.analysed.length, 2);
    assert.equal(second.json.remaining, 1);
    assert.equal(second.json.done, false);
    bulkAnalysed += second.json.analysed.length;

    const third = await admin('/sites/' + siteA1 + '/bulk-analysis', { method: 'POST', body: { maxPages: 2, cursor: second.json.cursor } });
    assert.equal(third.json.analysed.length, 1);
    assert.equal(third.json.remaining, 0);
    assert.equal(third.json.done, true);
    assert.equal(third.json.cursor, null, 'a finished run hands back no cursor');
    bulkAnalysed += third.json.analysed.length;

    assert.equal(bulkAnalysed, 5, 'every unanalysed page was covered exactly once');

    const after = await admin('/sites/' + siteA1);
    assert.equal(after.json.pages.analysed, a1Expected.total, 'seven of seven pages now carry an analysis');
    assert.equal(after.json.siteStatus, 'ok');

    const again = await admin('/sites/' + siteA1 + '/bulk-analysis', { method: 'POST', body: { maxPages: 5 } });
    assert.equal(again.json.analysed.length, 0, 'nothing left to do');
    assert.equal(again.json.done, true);
    assert.deepEqual(again.json.analysed, []);
  });

  await ok('a cursor minted for one website is refused on another', async () => {
    // The cursor came from an Alpha run; the other tenant's site must reject it outright.
    const r = await ownerB.call('/api/admin/sites/' + siteB + '/bulk-analysis', { method: 'POST', body: { cursor: bulkCursor, maxPages: 2 } });
    assert.equal(r.status, 400, JSON.stringify(r.json));
    assert.equal(r.json.error.code, 'EVALID');
    assert.match(r.json.error.message, /another website/);
    const junk = await admin('/sites/' + siteA1 + '/bulk-analysis', { method: 'POST', body: { cursor: 'not-a-cursor!!' } });
    assert.equal(junk.status, 400);
  });

  await ok('a bulk run never touches another tenant\'s pages', async () => {
    const alphaAtBefore = srv.store.get('alpha_home').analysis.at;
    const alphaVersionBefore = srv.store.get('alpha_home').version;
    const r = await ownerB.call('/api/admin/sites/' + siteB + '/bulk-analysis', { method: 'POST', body: { maxPages: 25, includeAnalysed: true } });
    assert.equal(r.status, 200);
    // The caller's own site was re-analysed (includeAnalysed), and only its pages came back.
    assert.equal(r.json.analysed.length, 2);
    const ids = r.json.analysed.map((x) => x.id).sort();
    assert.deepEqual(ids, ['beta_about', 'beta_home']);
    for (const id of ids) assert.ok(!id.startsWith('alpha_'), 'a foreign page id leaked into the run');

    // Alpha's pages were not part of that run: their analyses and versions are untouched.
    const alpha = srv.store.get('alpha_home');
    assert.equal(alpha.analysis.at, alphaAtBefore, 'a foreign tenant\'s analysis was rewritten');
    assert.equal(alpha.version, alphaVersionBefore, 'a foreign tenant\'s record was rewritten');
    const alphaRows = (await admin('/sites/' + siteA1)).json.pageRows.map((p) => p.id);
    assert.ok(alphaRows.every((id) => !ids.includes(id)));
  });

  await ok('a page with no stored content is skipped with a reason, never scored', async () => {
    await srv.store.put({ id: 'alpha_empty', websiteId: siteA1, url: '/empty/', title: 'No body yet', description: '', keyphrase: 'bottles' }, { actor: 'seed' });
    const r = await admin('/sites/' + siteA1 + '/bulk-analysis', { method: 'POST', body: { maxPages: 5 } });
    assert.equal(r.status, 200);
    assert.equal(r.json.analysed.length, 0);
    assert.equal(r.json.skipped.length, 1);
    assert.equal(r.json.skipped[0].id, 'alpha_empty');
    assert.equal(r.json.skipped[0].reason, 'no-stored-content');
    assert.equal(srv.store.get('alpha_empty').analysis, null, 'nothing was invented for it');
    const detail = await admin('/sites/' + siteA1);
    assert.equal(detail.json.pages.analysed, a1Expected.total);
    assert.equal(detail.json.pages.total, a1Expected.total + 1);
    assert.equal(detail.json.siteStatus, 'partial');
  });

  await ok('a stale analysis is counted as stale, and the site status follows', async () => {
    const rec = srv.store.get('alpha_home');
    await srv.store.put(Object.assign({}, rec, { contentHash: 'moved-on' }), { actor: 'seed' });
    const r = await admin('/sites/' + siteA1);
    assert.equal(r.json.pages.stale, 1);
    assert.equal(r.json.siteStatus, 'stale');
    const list = await admin('/sites?status=stale');
    assert.deepEqual(list.json.rows.map((x) => x.id), [siteA1]);
  });

  await ok('an empty site reports zeros instead of invented numbers', async () => {
    const r = await admin('/sites/' + siteA2);
    assert.equal(r.status, 200);
    assert.equal(r.json.pages.total, 0);
    assert.equal(r.json.pages.analysed, 0);
    assert.equal(r.json.scores.seo, null);
    assert.equal(r.json.scores.readability, null);
    assert.equal(r.json.lastAnalysedAt, null);
    assert.deepEqual(r.json.health.assessments, []);
    assert.deepEqual(r.json.pageRows, []);
    assert.equal(r.json.siteStatus, 'empty');
    const bulk = await admin('/sites/' + siteA2 + '/bulk-analysis', { method: 'POST', body: {} });
    assert.equal(bulk.status, 200);
    assert.equal(bulk.json.done, true);
    assert.deepEqual(bulk.json.analysed, []);
  });

  await ok('unknown routes and methods answer 404 without internals', async () => {
    assert.equal((await admin('/nope')).status, 404);
    assert.equal((await admin('/sites/' + siteA1 + '/bulk-analysis')).status, 404, 'bulk is POST-only');
    const r = await admin('/sites/' + siteA1);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.match(r.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
  });
} finally {
  try { srv.server.close(); await srv.identity.close(); await srv.store.close(); } catch { /* best effort */ }
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('\nALL ' + n + ' MULTISITE CHECKS PASSED');
