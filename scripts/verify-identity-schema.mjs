#!/usr/bin/env node
/**
 * Negative schema tests — the database must refuse these, not the application.
 *
 *   DATABASE_URL=postgres://… node scripts/verify-identity-schema.mjs
 *
 * Exit: 0 pass · 1 fail · 3 not configured
 */
import assert from 'node:assert/strict';

const url = process.env.DATABASE_URL;
if (!url) { console.log('SKIPPED — no DATABASE_URL'); process.exit(3); }

const pg = await import('pg');
const Pool = pg.Pool || pg.default.Pool;
const pool = new Pool({ connectionString: url, max: 1 });
const q = (sql, params = []) => pool.query(sql, params);
const rejects = async (fn, code, label) => {
  try { await fn(); } catch (e) { assert.ok([code, '23503', '23505', '23502', '23514'].includes(e.code), label + ' → ' + e.code); return e; }
  throw new Error(label + ' must be rejected by the database');
};

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const rnd = () => Math.random().toString(36).slice(2, 10);

const orgA = 'org_fix_' + rnd(), orgB = 'org_fix_' + rnd();
const siteA = 'web_fix_' + rnd(), siteB = 'web_fix_' + rnd();
const user = 'usr_fix_' + rnd();

await q('INSERT INTO organizations (id, name) VALUES ($1,$2), ($3,$4)', [orgA, 'A', orgB, 'B']);
await q('INSERT INTO websites (id, org_id, name) VALUES ($1,$2,$3), ($4,$5,$6)', [siteA, orgA, 'Site A', siteB, orgB, 'Site B']);
await q("INSERT INTO users (id, email, password_hash) VALUES ($1,$2,'scrypt$test')", [user, 'schema+' + rnd() + '@test.local']);

await ok('a website from another organization cannot be attached to a membership', async () => {
  await rejects(() => q("INSERT INTO memberships (id, user_id, org_id, website_id, role) VALUES ($1,$2,$3,$4,'viewer')",
    ['mem_bad_' + rnd(), user, orgA, siteB]), '23503', 'cross-org membership');
  await q("INSERT INTO memberships (id, user_id, org_id, website_id, role) VALUES ($1,$2,$3,$4,'viewer')",
    ['mem_ok_' + rnd(), user, orgA, siteA]);
});

await ok('two organization-level memberships (website_id NULL) are refused', async () => {
  await q("INSERT INTO memberships (id, user_id, org_id, website_id, role) VALUES ($1,$2,$3,NULL,'seo_analyst')",
    ['mem_org_' + rnd(), user, orgA]);
  await rejects(() => q("INSERT INTO memberships (id, user_id, org_id, website_id, role) VALUES ($1,$2,$3,NULL,'seo_analyst')",
    ['mem_dup_' + rnd(), user, orgA]), '23505', 'duplicate org-level membership');
});

await ok('a cross-org API key scope is refused by the database', async () => {
  await rejects(() => q("INSERT INTO api_keys (id, org_id, website_id, name, prefix, secret_hash, expires_at) VALUES ($1,$2,$3,'k','p',$4, now() + interval '1 day')",
    ['key_bad_' + rnd(), orgA, siteB, 'h_' + rnd()]), '23503', 'cross-org api key');
});

await ok('a cross-org invitation is refused by the database', async () => {
  await rejects(() => q("INSERT INTO invitations (id, email, org_id, website_id, role, token_hash, expires_at) VALUES ($1,'x@test.local',$2,$3,'viewer',$4, now() + interval '1 day')",
    ['inv_bad_' + rnd(), orgA, siteB, 't_' + rnd()]), '23503', 'cross-org invitation');
});

await ok('emails are unique regardless of case', async () => {
  const e = 'Case+' + rnd() + '@test.local';
  await q("INSERT INTO users (id, email, password_hash) VALUES ($1,$2,'scrypt$x')", ['usr_case_' + rnd(), e]);
  await rejects(() => q("INSERT INTO users (id, email, password_hash) VALUES ($1,$2,'scrypt$y')", ['usr_case2_' + rnd(), e.toUpperCase()]), '23505', 'case-insensitive duplicate email');
});

await ok('a session cannot reference a missing user', async () => {
  await rejects(() => q("INSERT INTO sessions (id, user_id, token_hash, csrf, idle_expires_at, absolute_expires_at) VALUES ($1,'usr_missing',$2,'c', now(), now())",
    ['ses_bad_' + rnd(), 'h_' + rnd()]), '23503', 'orphan session');
});

// cleanup
await q('DELETE FROM api_keys WHERE org_id = ANY($1::text[])', [[orgA, orgB]]);
await q('DELETE FROM invitations WHERE org_id = ANY($1::text[])', [[orgA, orgB]]);
await q('DELETE FROM memberships WHERE org_id = ANY($1::text[])', [[orgA, orgB]]);
await q('DELETE FROM sessions WHERE user_id = $1', [user]);
await q('DELETE FROM websites WHERE org_id = ANY($1::text[])', [[orgA, orgB]]);
await q('DELETE FROM organizations WHERE id = ANY($1::text[])', [[orgA, orgB]]);
await q('DELETE FROM users WHERE id = $1 OR email LIKE $2', [user, 'case+%@test.local']);
await pool.end();

console.log('\nALL ' + n + ' NEGATIVE SCHEMA CHECKS PASSED');
