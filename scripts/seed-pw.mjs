#!/usr/bin/env node
/**
 * Seed the disposable browser-test environment: one account, one website, one analysable page.
 *
 * The application has no create-page route (pages arrive from the site's own data), so the seed
 * goes through the same store the server uses. It is data, not a mocked analysis: the editor and
 * the Rust component do the rest.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = process.env.RANKMADAR_PW_DATA || path.join(root, 'artifacts', 'pw-data');
process.env.RANKMADAR_DATA = dir;

// Disposable environment: start from nothing so a rerun cannot inherit a half-seeded state
// (the second run used to die with ALREADY_BOOTSTRAPPED).
fs.rmSync(dir, { recursive: true, force: true });

const { startServer } = await import(pathToFileURL(path.join(root, 'server/m2.mjs')).href);
const srv = await startServer({ env: { ...process.env, RANKMADAR_DATA: dir, RANKMADAR_PORT: '0', NODE_ENV: 'test' } });

const EN = 'The plant ships certified containers to bottlers across Europe every week, and each batch is audited before it leaves the warehouse in Alexandria, with the record travelling with the goods.';
const content = Array.from({ length: 8 }, (_, i) => 'PET bottles ' + (i < 6 ? '' : '') + `Line ${i} — ${EN}`).join('\n\n');

try {
  const setup = await fetch(srv.url + '/api/v1/auth/setup', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'pw@rankmadar.test', password: 'Quartz-Orbit-9n!v', orgName: 'PW', website: { name: 'PW', baseUrl: 'https://pw.test' } }),
  });
  const body = await setup.json();
  // The website id comes from the setup response itself; guessing it would file the page under a
  // website that does not exist, and the editor would still say "no pages".
  const wid = (body.website && body.website.id) || (body.websiteId) || null;
  if (!wid) throw new Error('setup did not return a website id: ' + JSON.stringify(body).slice(0, 200));
  await srv.store.put({
    id: 'pw_page', websiteId: wid, url: '/sample/', contentType: 'page', slug: 'sample',
    title: 'PET bottles for export',
    description: 'Food-grade PET bottles made in Egypt for European bottlers, with full traceability.',
    content,
  }, { actor: 'seed' });
  const stored = await srv.store.list ? await srv.store.list({ websiteId: wid }) : null;
  console.log('seeded', dir, 'website', wid, stored ? 'pages=' + (stored.rows || stored).length : '');
} finally {
  try { srv.server.close(); if (srv.identity.close) await srv.identity.close(); if (srv.store.close) await srv.store.close(); } catch {}
}
