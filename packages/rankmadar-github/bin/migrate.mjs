#!/usr/bin/env node
/**
 * Apply the GitHub App migration (additive; idempotent).
 *
 *   node packages/rankmadar-github/bin/migrate.mjs --url "$DATABASE_URL"
 *   node packages/rankmadar-github/bin/migrate.mjs --url "$DATABASE_URL" --dry-run
 *
 * The SQLite and JSON collections need no migration: the collection is created on first use
 * inside the store's own file/database.
 */
import { GITHUB_PG_MIGRATION, GITHUB_PG_OBJECTS, migrateGithubApp } from '../src/migrations.mjs';

const args = process.argv.slice(2);
const urlIndex = args.indexOf('--url');
const url = urlIndex >= 0 ? args[urlIndex + 1] : process.env.DATABASE_URL;
const dryRun = args.includes('--dry-run');

if (!url) {
  console.error('usage: rankmadar-github-migrate --url postgres://…');
  process.exit(2);
}

if (dryRun) {
  console.log(GITHUB_PG_MIGRATION);
  process.exit(0);
}

const { default: pg } = await import('pg');
const pool = new pg.Pool({ connectionString: url, max: 1 });
pool.on('error', (e) => console.warn('[pg] idle connection error:', e.code || e.message));
try {
  const out = await migrateGithubApp(pool);
  console.log('github app migration applied: ' + out.objects.length + ' objects');
  for (const o of out.objects) console.log('  - ' + o);
} catch (e) {
  console.error('migration failed: ' + (e.code || '') + ' ' + e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}

export { GITHUB_PG_OBJECTS };
