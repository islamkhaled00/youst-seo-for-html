#!/usr/bin/env node
/**
 * Independent package verification (WP-A task 3).
 *
 * Packs @rankmadar/auth, installs the tarball in a clean directory OUTSIDE the repo,
 * and proves from there that:
 *   • the SQL repository and every migration ship in the artifact
 *   • migrations execute against a real PostgreSQL database
 *   • authentication (bootstrap + login + session) works
 *
 *   DATABASE_URL=postgres://… RANKMADAR_TEST_DB=1 node scripts/verify-package.mjs
 *
 * Exit 0 pass · 1 fail · 3 not configured / refused
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const url = process.env.DATABASE_URL;
if (!url) { console.log('SKIPPED — no DATABASE_URL'); process.exit(3); }
{
  const u = new URL(url);
  const local = ['127.0.0.1', 'localhost', '::1', 'postgres', 'db'].includes(u.hostname);
  const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (!(local && process.env.RANKMADAR_TEST_DB === '1' && /(^|_)(test|ci|tmp|scratch|pkg)($|_)/i.test(db))) {
    console.log('REFUSED — needs RANKMADAR_TEST_DB=1 and a disposable database (got ' + u.hostname + '/' + db + ')');
    process.exit(3);
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-pkg-'));
const pkgDir = path.join(work, 'app');
fs.mkdirSync(pkgDir);

let n = 0;
const ok = (name) => { n++; console.log('✓', name); };

// 1) pack
const tgzName = execFileSync('npm', ['pack', path.join(root, 'packages/rankmadar-auth'), '--pack-destination', work, '--silent'], { encoding: 'utf8' }).trim().split('\n').pop();
const tgz = path.join(work, tgzName);
if (!fs.existsSync(tgz)) { console.error('pack failed'); process.exit(1); }
console.log('packed', tgzName, fs.statSync(tgz).size, 'bytes');

// 2) clean install outside the repository
fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ name: 'rankmadar-pkg-check', private: true, type: 'module' }, null, 2));
execFileSync('npm', ['install', tgz, 'pg@8', '--no-audit', '--no-fund', '--loglevel', 'error'], { cwd: pkgDir, stdio: 'inherit' });

const pkg = path.join(pkgDir, 'node_modules/@rankmadar/auth');
ok('package installed at ' + pkg);

// 3) artifact contents
for (const f of ['src/sql-identity-repository.mjs', 'src/migrate.mjs', 'migrations/001_identity.sql', 'migrations/002_identity_constraints.sql', 'src/password.mjs', 'src/tokens.mjs', 'src/permissions.mjs']) {
  if (!fs.existsSync(path.join(pkg, f))) { console.error('missing from the package:', f); process.exit(1); }
}
ok('SQL repository + both migrations + security modules ship in the artifact');

// 4) migrations execute from the installed package
execFileSync('node', [path.join(pkg, 'src/migrate.mjs'), '--url', url], { stdio: 'inherit' });
ok('migrations ran from the installed package');

// 5) authentication works from the installed package
const probe = path.join(pkgDir, 'probe.mjs');
fs.writeFileSync(probe, `
import { openSqlIdentity } from '@rankmadar/auth/sql-identity-repository';
const url = process.env.DATABASE_URL;
const repo = await openSqlIdentity(url);
const email = 'pkg+' + Date.now() + '@test.local';
const b = await repo.bootstrap({ email, password: 'Packaged-Pass-7q!z', name: 'Pkg', orgName: 'Pkg Org', website: { name: 'Site', baseUrl: 'https://pkg.test' } });
const l = await repo.login({ email, password: 'Packaged-Pass-7q!z' });
const other = await openSqlIdentity(url);
const v = await other.validateSession(l.session.token);
if (!v || v.user.id !== b.user.id) throw new Error('session did not validate on a second client');
console.log(JSON.stringify({ user: v.user.id, memberships: v.memberships.length }));
await repo.close(); await other.close();
`);
const out = execFileSync('node', [probe], { cwd: pkgDir, env: Object.assign({}, process.env), encoding: 'utf8' }).trim();
ok('authentication works from the installed package → ' + out);

fs.rmSync(work, { recursive: true, force: true });
console.log('\nALL ' + n + ' PACKAGE CHECKS PASSED');
