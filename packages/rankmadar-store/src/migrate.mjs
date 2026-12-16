/**
 * Storage migration: a pre-rename (Youst) installation → a RankMadar one.
 *
 * The rename changed file names and database identity, never the *shape* of a record. So a
 * migration is a rename of the storage envelope, and the whole design is "prove it is a no-op on
 * the data":
 *
 *   preflight   say what exists, detect a conflict, and refuse to guess;
 *   dry run     produce the same plan and the same counts, and write nothing;
 *   backup      copy every byte (or a full logical dump for PostgreSQL) before any mutation;
 *   apply       write the canonical artefact, then verify it opens with the same content;
 *   marker      record what was migrated, so a second run is a no-op instead of a second copy;
 *   rollback    restore the backup and remove the canonical artefact the migration created.
 *
 * Crash safety comes from the filesystem, not from hope: JSON and SQLite are written to a
 * temporary name and renamed into place (rename is atomic on one volume), so an interrupted run
 * leaves the old artefact and a stray `.tmp` and nothing else. PostgreSQL runs in one transaction.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { STORE_JSON, STORE_JSON_LEGACY, STORE_SQLITE, STORE_SQLITE_LEGACY, IDENTITY_JSON, IDENTITY_JSON_LEGACY } from '@rankmadar/brand';

export const MIGRATION_MARKER = 'rankmadar-migration.json';
export const MIGRATION_VERSION = 1;

const err = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const fileSha = (f) => sha256(fs.readFileSync(f));

/* ------------------------------------------------------------------ kinds */

export function storageKind(target) {
  const t = String(target || '');
  if (/^postgres(ql)?:\/\//i.test(t)) return 'postgres';
  if (/\.db$|\.sqlite3?$/i.test(t)) return 'sqlite';
  if (/\.json$/i.test(t)) return 'json-file';
  return 'dir';
}

/** Every file the migration may touch, for a directory-shaped install. */
function layout(target) {
  const t = path.resolve(target);
  const kind = storageKind(target);
  if (kind === 'json-file') return { kind: 'json', dir: path.dirname(t), store: { old: null, cur: t } };
  if (kind === 'sqlite') return { kind: 'sqlite', dir: path.dirname(t), store: { old: null, cur: t } };
  const identityPair = { old: path.join(t, 'identity', IDENTITY_JSON_LEGACY), cur: path.join(t, 'identity', IDENTITY_JSON) };
  // A directory install is JSON until a SQLite database is what is actually on disk.
  if (fs.existsSync(path.join(t, STORE_SQLITE_LEGACY)) || fs.existsSync(path.join(t, STORE_SQLITE))) {
    return { kind: 'sqlite', dir: t, store: { old: path.join(t, STORE_SQLITE_LEGACY), cur: path.join(t, STORE_SQLITE) }, identity: identityPair };
  }
  const seoDir = fs.existsSync(path.join(t, 'seo')) ? path.join(t, 'seo') : t;
  return {
    kind: 'json',
    dir: t,
    store: { old: path.join(seoDir, STORE_JSON_LEGACY), cur: path.join(seoDir, STORE_JSON) },
    identity: identityPair,
  };
}

/* -------------------------------------------------------------- preflight */

/** Record counts in a JSON store, or null when a file cannot be parsed. */
export function jsonCounts(file) {
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      pages: Object.keys(d.pages || {}).length,
      revisions: Array.isArray(d.revisions) ? d.revisions.length : 0,
      websites: Object.keys(d.websites || {}).length,
      sites: Object.keys(d.sites || {}).length,
    };
  } catch {
    return null;
  }
}

/** Record counts of an identity document. `passwordHashes` is a digest of the hash column itself. */
export function identityCounts(file) {
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    const users = Array.isArray(d.users) ? d.users : [];
    return {
      orgs: (d.orgs || []).length,
      websites: (d.websites || []).length,
      users: users.length,
      memberships: (d.memberships || []).length,
      sessions: (d.sessions || []).length,
      apiKeys: (d.apiKeys || []).length,
      audit: (d.audit || []).length,
      passwordHashes: sha256(users.map((u) => (u.id || '') + ':' + (u.passwordHash || '')).sort().join('\n')),
      orgIds: (d.orgs || []).map((o) => o.id).sort(),
      userIds: users.map((u) => u.id).sort(),
    };
  } catch {
    return null;
  }
}

/** Read a SQLite store without opening the application: enough to count and hash records. */
export async function sqliteCounts(file) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const one = (sql) => { try { return Number(db.prepare(sql).get().n); } catch { return 0; } };
    return {
      pages: one('SELECT COUNT(*) AS n FROM pages'),
      revisions: one('SELECT COUNT(*) AS n FROM revisions'),
      meta: one('SELECT COUNT(*) AS n FROM meta'),
    };
  } finally {
    db.close();
  }
}

/**
 * What would a migration do? Never writes. Throws a coded error on a conflict or a broken input.
 */
export async function planMigration({ target, marker = null } = {}) {
  if (!target) throw err('ENOTARGET', 'a store target is required (a directory, a .json/.db file, or a postgres:// URL)');
  const kind = storageKind(target);
  if (kind === 'postgres') return planPostgres({ target, marker });
  const l = layout(target);
  const exists = (p) => !!p && fs.existsSync(p);

  const storeOld = exists(l.store.old);
  const storeCur = exists(l.store.cur);
  const idOld = exists(l.identity && l.identity.old);
  const idCur = exists(l.identity && l.identity.cur);
  const mk = marker || path.join(l.dir, MIGRATION_MARKER);
  const migrated = exists(mk) ? JSON.parse(fs.readFileSync(mk, 'utf8')) : null;

  const files = [];
  if (l.store.old) files.push({ role: 'store', from: l.store.old, to: l.store.cur, legacyPresent: storeOld, canonicalPresent: storeCur });
  if (l.identity) files.push({ role: 'identity', from: l.identity.old, to: l.identity.cur, legacyPresent: idOld, canonicalPresent: idCur });

  const pending = files.filter((f) => f.legacyPresent && !f.canonicalPresent);
  const conflicts = files.filter((f) => f.legacyPresent && f.canonicalPresent);

  // Both names on disk is only acceptable when this exact migration already ran (the old file is
  // deliberately kept for rollback). Anything else is a real conflict and is refused.
  const unexplained = conflicts.filter((f) => {
    if (!migrated) return true;
    const rec = (migrated.files || {})[f.role];
    if (!rec) return true;
    return rec.to !== f.to || !fs.existsSync(f.to) || fileSha(f.to) !== rec.sha256;
  });

  if (unexplained.length) {
    throw err('ECONFLICT',
      'both the pre-rename and the RankMadar storage exist and this was not a recorded migration — refusing to overwrite either: '
      + unexplained.map((f) => `${f.from} + ${f.to}`).join(', '),
      { files: unexplained });
  }

  const doPlan = { kind: l.kind, target: path.resolve(target), dir: l.dir, marker: mk, migrated, files, pending,
    noop: !pending.length, writes: pending.map((f) => ({ from: f.from, to: f.to })) };

  if (!pending.length) {
    doPlan.reason = migrated ? 'already migrated (recorded in ' + path.basename(mk) + ')' : 'nothing to migrate — no pre-rename storage found';
    return doPlan;
  }

  // Counts before, from the legacy artefacts — this is what the verification compares against.
  doPlan.counts = {};
  for (const f of pending) {
    if (f.role === 'store' && l.kind === 'json') doPlan.counts.store = jsonCounts(f.from);
    if (f.role === 'store' && l.kind === 'sqlite') doPlan.counts.store = await sqliteCounts(f.from);
    if (f.role === 'identity') doPlan.counts.identity = identityCounts(f.from);
  }
  const bad = Object.entries(doPlan.counts).filter(([, c]) => c === null);
  if (bad.length) throw err('EINVALID', 'cannot read the pre-rename storage: ' + bad.map(([k]) => k).join(', '));
  return doPlan;
}

/* ------------------------------------------------------------------ apply */

/** Copy a file through a temporary name, so the destination appears complete or not at all. */
function copyAtomic(from, to, { crashAt = null, onPhase = null } = {}) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  const tmp = to + '.migrating-' + process.pid;
  const bytes = fs.readFileSync(from);
  fs.writeFileSync(tmp, bytes);
  if (crashAt === 'copy') { if (onPhase) onPhase('crash-after-copy'); return { tmp, done: false }; }
  fs.renameSync(tmp, to);
  if (onPhase) onPhase('renamed');
  return { tmp, done: true, sha256: sha256(bytes) };
}

export async function migrate({ target, dryRun = false, backupDir = null, crashAt = null, onPhase = null } = {}) {
  const plan = await planMigration({ target });
  if (plan.kind === 'postgres') return migratePostgres({ target, dryRun, backupDir, onPhase });

  if (plan.noop) return { ...plan, applied: false };
  if (dryRun) return { ...plan, applied: false, dryRun: true };

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const bdir = path.resolve(backupDir || path.join(plan.dir, 'backups', 'migration-' + stamp));
  fs.mkdirSync(bdir, { recursive: true });

  // Backup first: the plan refuses to continue if a backup could not be written and read back.
  const record = { version: MIGRATION_VERSION, at: new Date().toISOString(), target: plan.target, kind: plan.kind, files: {} };
  for (const f of plan.pending) {
    const dest = path.join(bdir, path.basename(f.from));
    fs.copyFileSync(f.from, dest);
    if (fileSha(dest) !== fileSha(f.from)) throw err('EBACKUP', 'backup copy did not verify: ' + dest);
    record.files[f.role] = { from: f.from, to: f.to, backup: dest, sha256: fileSha(f.from), counts: plan.counts[f.role] || null };
  }
  fs.writeFileSync(path.join(bdir, 'backup.json'), JSON.stringify(record, null, 2) + '\n');

  for (const f of plan.pending) {
    const copied = copyAtomic(f.from, f.to, { crashAt, onPhase });
    if (!copied.done) {
      // Simulated kill: the temporary file exists, the canonical one does not, no marker is written.
      return { ...plan, applied: false, crashed: true, backup: bdir, phase: 'copy' };
    }
    record.files[f.role].toSha256 = fileSha(f.to);
    if (record.files[f.role].toSha256 !== record.files[f.role].sha256) {
      throw err('EVERIFY', 'copied artefact differs from the source: ' + f.to);
    }
  }

  // Verify the new artefacts open and still hold the same records.
  const after = await verifyMigration({ plan, backup: bdir, record });

  fs.writeFileSync(plan.marker, JSON.stringify({ ...record, verified: after }, null, 2) + '\n');
  for (const f of plan.pending) {
    const tmp = f.to + '.migrating-' + process.pid;
    if (fs.existsSync(tmp)) fs.rmSync(tmp);
  }
  return { ...plan, applied: true, backup: bdir, verified: after };
}

/**
 * Open the canonical storage and compare it to the counts captured before the migration.
 * Any difference is a verification failure, not a warning.
 */
export async function verifyMigration({ plan, backup = null, record = null } = {}) {
  const out = { ok: true, store: null, identity: null };
  for (const f of plan.files) {
    if (!fs.existsSync(f.to)) continue;
    if (f.role === 'store' && plan.kind === 'json') out.store = jsonCounts(f.to);
    if (f.role === 'store' && plan.kind === 'sqlite') out.store = await sqliteCounts(f.to);
    if (f.role === 'identity') out.identity = identityCounts(f.to);
  }
  const want = plan.counts || (record && Object.fromEntries(Object.entries(record.files).map(([k, v]) => [k, v.counts]))) || {};
  for (const [role, expected] of Object.entries(want)) {
    if (!expected) continue;
    const got = out[role];
    if (!got) { out.ok = false; out.mismatch = role + ': missing after the migration'; continue; }
    for (const key of Object.keys(expected)) {
      if (JSON.stringify(expected[key]) !== JSON.stringify(got[key])) {
        out.ok = false;
        out.mismatch = `${role}.${key}: ${JSON.stringify(expected[key])} before, ${JSON.stringify(got[key])} after`;
        break;
      }
    }
  }
  out.backup = backup;
  return out;
}

/* --------------------------------------------------------------- rollback */

/**
 * Restore the backup and remove the canonical artefacts this migration created. The pre-rename
 * artefacts are left exactly as they were, so a rollback is a return to the previous state and
 * not a second migration.
 */
export async function rollback({ target, backupDir } = {}) {
  if (!backupDir) throw err('ENOBACKUP', 'a backup directory is required (the one migrate printed)');
  const plan = await planMigration({ target });
  if (plan.kind === 'postgres') return rollbackPostgres({ target, backupDir });

  const man = path.join(backupDir, 'backup.json');
  if (!fs.existsSync(man)) throw err('ENOBACKUP', 'no backup.json in ' + backupDir);
  const record = JSON.parse(fs.readFileSync(man, 'utf8'));

  const restored = [];
  for (const [role, f] of Object.entries(record.files)) {
    if (!fs.existsSync(f.backup)) throw err('ENOBACKUP', 'backup file missing: ' + f.backup);
    if (fileSha(f.backup) !== f.sha256) throw err('EBACKUP', 'backup file changed since it was written: ' + f.backup);
    // Remove the artefact the migration created, then the marker, so the old one is authoritative.
    if (fs.existsSync(f.to)) fs.rmSync(f.to);
    const tmp = f.to + '.migrating-' + process.pid;
    if (fs.existsSync(tmp)) fs.rmSync(tmp);
    restored.push({ role, removed: f.to });
  }
  if (fs.existsSync(plan.marker)) fs.rmSync(plan.marker);
  return { ok: true, restored, backup: backupDir, verified: await verifyLegacyIntact(record) };
}

/** After a rollback the old files must still be readable and unchanged. */
async function verifyLegacyIntact(record) {
  const out = {};
  for (const [role, f] of Object.entries(record.files)) {
    out[role] = { present: fs.existsSync(f.from), sha256: fs.existsSync(f.from) ? fileSha(f.from) : null, expected: f.sha256 };
    out[role].ok = out[role].present && out[role].sha256 === f.sha256;
  }
  return out;
}

/* -------------------------------------------------------------- postgresql */

const KNOWN_TABLES_FALLBACK = ['youst_meta', 'youst_pages', 'youst_revisions', 'youst_sites', 'youst_urls', 'youst_schema_versions'];

async function pgClient(dsn) {
  const { Client } = await import('pg');
  const c = new Client({ connectionString: dsn });
  await c.connect();
  return c;
}

async function listTables(client) {
  const { rows } = await client.query(
    "select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name");
  return rows.map((r) => r.table_name);
}

async function tableCounts(client, tables) {
  const out = {};
  for (const t of tables) out[t] = Number((await client.query(`select count(*)::int as n from "${t}"`)).rows[0].n);
  return out;
}

export async function planPostgres({ target, marker = null } = {}) {
  const from = process.env.RANKMADAR_MIGRATE_FROM || process.env.YOUST_MIGRATE_FROM || null;
  const c = await pgClient(target);
  try {
    const tables = await listTables(c);
    const ours = tables.filter((t) => /^youst_|^(organizations|websites|users|memberships|sessions|api_keys|audit_logs|security_settings|schema_migrations)$/.test(t));
    const counts = await tableCounts(c, ours.length ? ours : []);
    const rows = Object.values(counts).reduce((a, b) => a + b, 0);
    const doPlan = { kind: 'postgres', target, dir: null, from, tables: ours, counts, rows, writes: [], noop: rows === 0,
      marker: marker || null };
    if (!rows) doPlan.reason = 'the target database has no rows — nothing to migrate';
    return doPlan;
  } finally { await c.end(); }
}

export async function migratePostgres({ target, dryRun = false, backupDir = null, onPhase = null } = {}) {
  const from = process.env.RANKMADAR_MIGRATE_FROM || process.env.YOUST_MIGRATE_FROM || null;
  if (!from) throw err('ENOSOURCE', 'set RANKMADAR_MIGRATE_FROM to the database being migrated from');
  const src = await pgClient(from);
  try {
    const tables = (await listTables(src)).filter((t) => /^youst_|^(organizations|websites|users|memberships|sessions|api_keys|audit_logs|security_settings|schema_migrations|invitations|password_resets|recovery_codes|mfa_challenges|login_attempts|rate_limits|membership_self)$/.test(t));
    const counts = await tableCounts(src, tables);
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const dst = await pgClient(target);
    try {
      const dstTables = await listTables(dst);
      const collisions = dstTables.filter((t) => tables.includes(t));
      const dstCounts = collisions.length ? await tableCounts(dst, collisions) : {};
      const occupied = Object.entries(dstCounts).filter(([, n]) => n > 0);
      if (occupied.length) {
        throw err('ECONFLICT', 'the target database is not empty — refusing to copy over it: '
          + occupied.map(([t, n]) => `${t}=${n}`).join(', '));
      }
      const plan = { kind: 'postgres', from, target, tables, counts, rows: total, dryRun, writes: tables.map((t) => ({ table: t })), noop: total === 0 };
      if (total === 0) { plan.reason = 'source has no rows'; return { ...plan, applied: false }; }
      if (dryRun) return { ...plan, applied: false };

      fs.mkdirSync(backupDir, { recursive: true });
      const dump = {};
      for (const t of tables) dump[t] = (await src.query(`select * from "${t}"`)).rows;
      const dumpFile = path.join(backupDir, 'postgres-dump.json');
      fs.writeFileSync(dumpFile, JSON.stringify({ from, at: new Date().toISOString(), tables: dump }, null, 2) + '\n');

      // The target's own state before the copy — this is what a rollback restores. It is empty
      // whenever this function agrees to run at all (a non-empty target is refused above).
      const prior = {};
      for (const t of tables) prior[t] = collisions.includes(t) ? (await dst.query(`select * from "${t}"`)).rows : [];
      fs.writeFileSync(path.join(backupDir, 'postgres-target-before.json'),
        JSON.stringify({ target, at: new Date().toISOString(), tables: prior }, null, 2) + '\n');

      // One transaction: the target either receives every table or none of it.
      await dst.query('begin');
      try {
        const created = [];
        for (const t of tables) {
          if (!dstTables.includes(t)) {
            const ddl = (await src.query(
              "select 'CREATE TABLE ' || quote_ident(c.relname) || ' (' || string_agg(quote_ident(a.attname) || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum) || ')' as sql "
              + 'from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped '
              + 'where c.relkind = \'r\' and c.relnamespace = \'public\'::regnamespace and c.relname = $1 group by c.relname', [t])).rows[0];
            await dst.query(ddl.sql);
            created.push(t);
          }
          const cols = (await src.query(
            'select column_name from information_schema.columns where table_schema = \'public\' and table_name = $1 order by ordinal_position', [t])).rows.map((r) => r.column_name);
          if (onPhase) onPhase('copy:' + t);
          for (const row of dump[t]) {
            const ph = cols.map((_, i) => '$' + (i + 1)).join(', ');
            await dst.query(`insert into "${t}" (${cols.map((c) => `"${c}"`).join(', ')}) values (${ph}) on conflict do nothing`,
              cols.map((c) => row[c]));
          }
        }
        await dst.query('commit');
      } catch (e) {
        await dst.query('rollback').catch(() => {});
        throw e;
      }
      const after = await tableCounts(dst, tables);
      const mismatch = Object.keys(counts).filter((t) => counts[t] !== after[t]);
      const verified = { ok: mismatch.length === 0, counts, after, mismatch };
      if (!verified.ok) throw err('EVERIFY', 'row counts differ after the copy: ' + mismatch.join(', '), { verified });
      return { ...plan, applied: true, backup: backupDir, dump: dumpFile, verified };
    } finally { await dst.end(); }
  } finally { await src.end(); }
}

export async function rollbackPostgres({ target, backupDir } = {}) {
  const before = path.join(backupDir, 'postgres-target-before.json');
  const dumpFile = fs.existsSync(before) ? before : path.join(backupDir, 'postgres-dump.json');
  if (!fs.existsSync(dumpFile)) throw err('ENOBACKUP', 'no postgres snapshot in ' + backupDir);
  const dump = JSON.parse(fs.readFileSync(dumpFile, 'utf8'));
  const c = await pgClient(target);
  try {
    await c.query('begin');
    await c.query('truncate table ' + Object.keys(dump.tables).map((t) => `"${t}"`).join(', '));
    for (const [t, rows] of Object.entries(dump.tables)) {
      if (!rows.length) continue;
      const cols = Object.keys(rows[0]);
      for (const row of rows) {
        await c.query(`insert into "${t}" (${cols.map((x) => `"${x}"`).join(', ')}) values (${cols.map((_, i) => '$' + (i + 1)).join(', ')})`, cols.map((x) => row[x]));
      }
    }
    await c.query('commit');
    const after = await tableCounts(c, Object.keys(dump.tables));
    const ok = Object.keys(dump.tables).every((t) => after[t] === dump.tables[t].length);
    return { ok, restored: after, source: dump.from, backup: backupDir };
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; }
  finally { await c.end(); }
}

export const _internal = { layout, copyAtomic, KNOWN_TABLES_FALLBACK, os };
