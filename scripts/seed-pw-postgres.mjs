#!/usr/bin/env node
/**
 * Seed the real PostgreSQL database used by the browser acceptance suite.
 *
 * tests/browser/pg-persistence.spec.mjs must prove the editor against real PostgreSQL storage,
 * never JSON or SQLite. This script starts the application on `RANKMADAR_PG_URL`, creates the
 * synthetic account through the real setup route, seeds one website and one analysable page
 * through the same store the server uses, then restarts the server once to prove the seeded
 * record survives a process restart.
 *
 * A missing or unusable database is a hard failure with an explanation — never a silent skip.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PG_URL = String(process.env.RANKMADAR_PG_URL || '').trim();
const redact = (u) => String(u || '').replace(/:[^:@/]*@/, ':***@');

if (!PG_URL) {
  console.error('');
  console.error('RANKMADAR_PG_URL is required: the PostgreSQL browser suite never runs against JSON or SQLite.');
  console.error('  example: RANKMADAR_PG_URL=<postgres url> node scripts/seed-pw-postgres.mjs');
  console.error('  (the CI "real postgres" job provides this after it creates rankmadar_ci_test)');
  console.error('');
  process.exit(1);
}
if (!/^postgres(ql)?:\/\//i.test(PG_URL)) {
  console.error('RANKMADAR_PG_URL must be a PostgreSQL connection string (postgres://…); got: ' + redact(PG_URL));
  process.exit(1);
}

const EMAIL = 'pw@rankmadar.test';
const PASS = 'Quartz-Orbit-9n!v';
const PAGE_ID = 'pw_page';
const SEEDED_TITLE = 'PET bottles for export';
const SEEDED_MARKER = 'Seed record for the PostgreSQL browser suite.';
const EN = 'The plant ships certified containers to bottlers across Europe every week, and each batch is audited before it leaves the warehouse in Alexandria, with the record travelling with the goods.';
// Enough occurrences of the primary keyphrase for a real distribution verdict (not a stub).
const content = Array.from({ length: 8 }, (_, i) => (i < 6 ? 'PET bottles ' : '') + `Line ${i} — ${EN}`).join('\n\n');

const dataDir = process.env.RANKMADAR_PW_PG_DATA || path.join(root, 'artifacts', 'pw-pg-data');
fs.mkdirSync(dataDir, { recursive: true });

const { startServer } = await import(pathToFileURL(path.join(root, 'server/m2.mjs')).href);
const env = {
  ...process.env,
  // The server and this script must agree on both values; the storage is the database itself.
  RANKMADAR_DATA: dataDir,
  RANKMADAR_STORAGE: PG_URL,
  RANKMADAR_IDENTITY: 'postgres',
  RANKMADAR_PORT: '0',
  RANKMADAR_HOST: '127.0.0.1',
  NODE_ENV: 'test',
};

async function open() {
  const srv = await startServer({ env });
  const session = { cookie: '', csrf: '' };
  const call = async (p, { method = 'GET', body } = {}) => {
    const h = {};
    if (session.cookie) h.cookie = session.cookie;
    if (session.csrf && method !== 'GET') h['x-csrf-token'] = session.csrf;
    if (body !== undefined) h['content-type'] = 'application/json';
    const res = await fetch(srv.url + '/api/v1/' + p, {
      method, headers: h, body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const c of (res.headers.getSetCookie ? res.headers.getSetCookie() : [])) {
      const kv = c.split(';')[0];
      if (kv.startsWith('rm_sid=')) session.cookie = kv;
    }
    let json = null;
    try { json = await res.json(); } catch {}
    return { status: res.status, json };
  };
  const close = async () => {
    try {
      srv.server.close();
      if (srv.limiter && srv.limiter.close) await srv.limiter.close();
      if (srv.identity && srv.identity.close) await srv.identity.close();
      if (srv.store && srv.store.close) await srv.store.close();
    } catch {}
  };
  return { srv, call, session, close };
}

const die = async (session, message) => {
  await session.close();
  console.error('\nseed failed: ' + message);
  console.error('database: ' + redact(PG_URL));
  process.exit(1);
};

const first = await open();
// 1. The synthetic account, through the real setup route. 409 means an earlier run already
//    bootstrapped this database; both outcomes are usable and neither is a silent skip.
const setup = await first.call('auth/setup', {
  method: 'POST',
  body: { email: EMAIL, password: PASS, orgName: 'PW', website: { name: 'PW', baseUrl: 'https://pw.test' } },
});
if (![201, 409].includes(setup.status)) {
  await die(first, 'POST /api/v1/auth/setup returned ' + setup.status + ': '
    + JSON.stringify(setup.json).slice(0, 400)
    + (setup.status >= 500 ? ' (is the identity schema migrated? run: node packages/rankmadar-auth/src/migrate.mjs --url "$RANKMADAR_PG_URL")' : ''));
}

// 2. A real login: the seed writes with the same session shape the editor uses.
let login = await first.call('auth/login', { method: 'POST', body: { email: EMAIL, password: PASS } });
if (login.status === 401 && setup.status === 409) {
  // The database was already claimed by another suite's account (CI shares rankmadar_ci_test between
  // the identity and keyphrase suites). The setup route can only bootstrap an empty database, so
  // the synthetic fixture account is created through the same identity repository — the browser
  // still signs in with the real form; this is fixture data, not a bypass of the login path.
  try {
    const org = await first.srv.identity.createOrg({ name: 'PW' });
    const user = await first.srv.identity.createUser({
      email: EMAIL, password: PASS, name: 'PW', orgId: org.id, role: 'platform_owner',
    });
    await first.srv.identity.createWebsite({ orgId: org.id, name: 'PW', baseUrl: 'https://pw.test', actorId: user.id });
    console.log('created the synthetic account in an already-bootstrapped database: ' + org.id);
  } catch (e) {
    await die(first, 'the database is bootstrapped by another account and the synthetic one could not be created: '
      + (e && e.message ? e.message : String(e)));
  }
  login = await first.call('auth/login', { method: 'POST', body: { email: EMAIL, password: PASS } });
}
if (login.status !== 200) {
  await die(first, 'POST /api/v1/auth/login returned ' + login.status + ': ' + JSON.stringify(login.json).slice(0, 400));
}
first.session.csrf = (login.json && login.json.csrf) || '';

// 3. The website id comes from the account's own membership, never from a guess.
const sites = await first.call('websites');
const rows = (sites.json && sites.json.rows) || [];
const featured = (rows.find((s) => s.baseUrl === 'https://pw.test') || rows[0])
  || (setup.json && setup.json.website);
if (!featured || !featured.id) {
  await die(first, 'no website id was returned for ' + EMAIL + ': ' + JSON.stringify(rows).slice(0, 300));
}
const wid = featured.id;

// 4. One page the editor can open and analyse. Written through the same store the server
//    uses, because the application has no create-page route (pages arrive from the site's own
//    data) — this is data, not a mocked analysis.
try {
  await first.srv.store.put({
    id: PAGE_ID,
    websiteId: wid,
    url: '/sample/',
    contentType: 'page',
    slug: 'sample',
    title: SEEDED_TITLE,
    description: 'Food-grade PET bottles made in Egypt for European bottlers, with full traceability.',
    content: SEEDED_MARKER + '\n\n' + content,
    keyphrase: 'PET bottles',
    keyphrases: [],
  }, { actor: 'seed', source: 'seed' });
} catch (e) {
  await die(first, 'writing the seeded page failed: ' + (e && e.message ? e.message : String(e)));
}
const stored = first.srv.store.get(PAGE_ID);
if (!stored || stored.title !== SEEDED_TITLE) {
  await die(first, 'the page was not readable from the store right after writing it');
}
// The API must see it too, under the account the browser logs in with.
const readBack = await first.call('websites/' + encodeURIComponent(wid) + '/pages/' + encodeURIComponent(PAGE_ID));
if (readBack.status !== 200 || !readBack.json || !readBack.json.record) {
  await die(first, 'GET the seeded page through the API returned ' + readBack.status + ': ' + JSON.stringify(readBack.json).slice(0, 300));
}
await first.close();

// 5. Restart: a second process, the same database. If the seed only lived in memory the suite
//    would silently test a fresh database, so this must fail loudly instead.
const second = await open();
const again = second.srv.store.get(PAGE_ID);
if (!again || again.title !== SEEDED_TITLE || !String(again.content || '').includes(SEEDED_MARKER)) {
  await die(second, 'the seeded page did not survive a server restart on ' + redact(PG_URL));
}
await second.close();

console.log('seeded postgres: ' + redact(PG_URL) + ' · website ' + wid + ' · page ' + PAGE_ID + ' · title "' + SEEDED_TITLE + '" · restart verified');
process.exit(0);
