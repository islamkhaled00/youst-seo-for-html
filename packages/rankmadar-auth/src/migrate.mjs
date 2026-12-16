#!/usr/bin/env node
/**
 * Identity schema migration runner (WP-A step 1).
 *
 *   node packages/rankmadar-auth/src/migrate.mjs --url postgres://… [--dry-run]
 *
 * Applies migrations/*.sql in order, records them in schema_migrations, and is
 * idempotent (CREATE TABLE IF NOT EXISTS + ON CONFLICT DO NOTHING).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(here, '..', 'migrations');

const argv = process.argv.slice(2);
const arg = (n, d = null) => { const i = argv.indexOf('--' + n); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : d; };
const dryRun = argv.includes('--dry-run');
const url = arg('url', process.env.DATABASE_URL);

const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
if (!files.length) { console.error('no migrations found'); process.exit(2); }

if (dryRun) {
  console.log('DRY-RUN — would apply', files.length, 'migration(s) to', url ? '(configured url)' : '(no url)');
  for (const f of files) console.log('  ·', f);
  process.exit(0);
}
if (!url) { console.error('usage: node …/migrate.mjs --url postgres://… [--dry-run]'); process.exit(2); }

const pg = await import('pg');
const Pool = pg.Pool || pg.default.Pool;
const pool = new Pool({ connectionString: url, max: 1 });
let applied = 0;

try {
  for (let i = 0; i < files.length; i++) {
    const version = i + 1;
    const sql = fs.readFileSync(path.join(migrationsDir, files[i]), 'utf8');
    // the runner table must exist before it can record anything
    await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
    const seen = await pool.query('SELECT 1 FROM schema_migrations WHERE version = $1', [version]);
    if (seen.rows.length) { console.log('skip  ', files[i], '(applied)'); continue; }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (version, name) VALUES ($1, $2) ON CONFLICT DO NOTHING', [version, files[i]]);
      await client.query('COMMIT');
      applied++;
      console.log('apply ', files[i]);
    } catch (e) {
      await client.query('ROLLBACK');
      console.error('FAIL  ', files[i], '·', e.message);
      throw e;
    } finally { client.release(); }
  }

  const tables = await pool.query("SELECT count(*)::int AS c FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('users','organizations','websites','memberships','sessions','api_keys','invitations','password_resets','audit_logs','recovery_codes','security_settings','rate_limits','login_attempts')");
  const rows = await pool.query('SELECT count(*)::int AS c FROM schema_migrations');
  console.log(`\napplied ${applied} · identity tables ${tables.rows[0].c}/13 · migrations recorded ${rows.rows[0].c}`);
  if (tables.rows[0].c !== 13) { console.error('schema incomplete'); process.exitCode = 1; }
} finally { await pool.end(); }
