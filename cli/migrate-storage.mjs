#!/usr/bin/env node
/**
 * migrate-storage — move a pre-rename (Youst) installation onto RankMadar storage.
 *
 *   node cli/migrate-storage.mjs --store <dir|file.json|file.db|postgres://…> [--dry-run] [--backup-dir <dir>]
 *   node cli/migrate-storage.mjs --store <…> --rollback <backup dir that migrate printed>
 *   RANKMADAR_MIGRATE_FROM=postgres://…/old node cli/migrate-storage.mjs --store postgres://…/new
 *
 * Exit codes: 0 migrated / nothing to do · 1 refused (conflict, failed verification) · 2 usage
 * Nothing is written before a backup exists, and `--dry-run` writes nothing at all.
 */
import fs from 'node:fs';
import path from 'node:path';
import { migrate, rollback, planMigration } from '@rankmadar/store/migrate';

const argv = process.argv.slice(2);
const arg = (name, fallback = null) => {
  const i = argv.indexOf('--' + name);
  return i < 0 ? fallback : (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true);
};
const flag = (name) => argv.includes('--' + name);

const usage = () => {
  process.stderr.write(`usage: rankmadar migrate --store <dir|file.json|file.db|postgres://…> [options]

  --store <target>      the storage to migrate (a data directory, a .json/.db file, or a postgres URL)
  --dry-run             print the plan and the record counts; write nothing
  --backup-dir <dir>    where the backup goes (default: <data dir>/backups/migration-<stamp>)
  --legacy-db [name]    the pre-rename database name to copy from (default: youst)
  --rollback <dir>      restore the backup written by a previous migrate and remove the new artefact
  --json                machine-readable output

Exit codes: 0 ok · 1 refused · 2 usage
`);
  process.exit(2);
};

const target = arg('store', arg('target', null));
if (!target || target === true) usage();

// `--legacy-db [name]`: the pre-rename database held the same schema under the old default name.
// Given only the new DSN, derive the source from it — the operator does not have to retype it.
const legacyDb = arg('legacy-db', null);
if (legacyDb && !process.env.RANKMADAR_MIGRATE_FROM) {
  if (!/^postgres(ql)?:\/\//i.test(String(target))) {
    process.stderr.write('--legacy-db only applies to a postgres:// target\n');
    process.exit(2);
  }
  const u = new URL(target);
  u.pathname = '/' + (legacyDb === true ? 'youst' : legacyDb);
  process.env.RANKMADAR_MIGRATE_FROM = u.toString();
}
const out = (o) => {
  if (flag('json')) process.stdout.write(JSON.stringify(o, null, 2) + '\n');
};

const summarise = (plan) => {
  if (!plan) return;
  const lines = [];
  lines.push(`kind      ${plan.kind}`);
  lines.push(`target    ${plan.target}`);
  if (plan.from) lines.push(`from      ${plan.from}`);
  if (plan.noop) lines.push(`nothing   ${plan.reason || 'already migrated'}`);
  if (plan.writes && plan.writes.length) {
    lines.push('plan');
    for (const w of plan.writes) lines.push(w.table ? `  table  ${w.table}` : `  rename ${w.from} -> ${w.to}`);
  }
  if (plan.counts) {
    lines.push('counts (before)');
    for (const [role, c] of Object.entries(plan.counts)) {
      if (!c) continue;
      lines.push(`  ${role}: ` + Object.entries(c).filter(([, v]) => typeof v === 'number' || Array.isArray(v))
        .map(([k, v]) => `${k}=${Array.isArray(v) ? v.length : v}`).join(' '));
    }
  }
  process.stdout.write(lines.join('\n') + '\n');
};

try {
  if (arg('rollback', null)) {
    const r = await rollback({ target, backupDir: arg('rollback') });
    summarise(null);
    process.stdout.write(`rollback  ${r.ok ? 'ok' : 'FAILED'} · backup ${r.backup}\n`);
    for (const [role, v] of Object.entries(r.verified || {})) {
      process.stdout.write(`  ${role}: ${v.ok ? 'restored, unchanged' : 'MISMATCH'} (${v.sha256 || 'missing'})\n`);
    }
    out(r);
    process.exit(r.ok ? 0 : 1);
  }

  const plan = await planMigration({ target });
  const dryRun = flag('dry-run');
  if (dryRun) {
    process.stdout.write('dry run — no file was written\n');
    summarise(plan);
    out({ dryRun: true, plan });
    process.exit(0);
  }

  const r = await migrate({ target, backupDir: arg('backup-dir', null) });
  summarise(r);
  if (!r.applied) {
    process.stdout.write(`no-op     ${r.reason || (r.dryRun ? 'dry run' : 'already migrated')}\n`);
    out(r);
    process.exit(0);
  }
  process.stdout.write(`migrated  ok · backup ${r.backup}\n`);
  if (r.verified && r.verified.ok === false) {
    process.stderr.write('verification FAILED: ' + r.verified.mismatch + '\n');
    process.exit(1);
  }
  process.stdout.write('verified  record counts and password-hash digest unchanged\n');
  out(r);
} catch (e) {
  process.stderr.write((e.code ? e.code + ': ' : '') + e.message + '\n');
  if (e.code === 'ECONFLICT') process.stderr.write('nothing was written\n');
  out({ error: { code: e.code || 'EFAIL', message: e.message } });
  process.exit(1);
}
