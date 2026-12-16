#!/usr/bin/env node
/**
 * Apply SEO grants + RLS. Must run AFTER the SEO tables exist and with a role
 * that can change policies (migrator/owner) — never as rankmadar_runtime.
 *
 *   DATABASE_URL=postgres://owner… node scripts/apply-seo-rls.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const url = process.env.DATABASE_URL;
if (!url) { console.log('SKIPPED — no DATABASE_URL'); process.exit(3); }
const sql = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'sql/seo-rls.sql'), 'utf8');
const pg = await import('pg');
const Pool = pg.Pool || pg.default.Pool;
const pool = new Pool({ connectionString: url, max: 1 });
const role = await pool.query('SELECT rolsuper FROM pg_roles WHERE rolname = current_user');
if (!role.rows[0] || !role.rows[0].rolsuper) {
  // a non-superuser may still own the tables; only refuse if it cannot alter them
  try { await pool.query('ALTER TABLE youst_pages ENABLE ROW LEVEL SECURITY'); }
  catch (e) { console.error('REFUSED — this script needs the table owner/migrator role:', e.message); process.exit(3); }
}
await pool.query(sql);
const check = await pool.query("SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname IN ('youst_pages','youst_revisions') ORDER BY relname");
console.log('RLS:', JSON.stringify(check.rows));
await pool.end();
console.log('SEO grants + RLS applied');
