#!/usr/bin/env node
/**
 * Identity migration into the normalized PostgreSQL tables.
 *
 *   node scripts/migrate-identity.mjs --from-json <path/to/rankmadar-identity.json> [--dry-run]
 *   node scripts/migrate-identity.mjs --from-pg-blob [--dry-run]
 *
 * Rules:
 *   • the legacy source is only READ; a backup copy is written next to it
 *   • one transaction: a failure leaves the target untouched
 *   • sessions are never imported — every pre-migration session is invalid
 *   • audit rows keep their original seq / prev_hash / hash (not rewritten)
 *   • idempotent: re-running inserts nothing new
 *   • no secret (hash, token, key) is printed
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const has = (f) => argv.includes('--' + f);
const val = (f, d = null) => { const i = argv.indexOf('--' + f); return i >= 0 ? argv[i + 1] : d; };
const dryRun = has('dry-run');
const url = val('url', process.env.DATABASE_URL);
const fromJson = val('from-json');
const fromBlob = has('from-pg-blob');
const log = (...a) => console.log(...a);

if (!fromJson && !fromBlob) { console.error('usage: --from-json <file> | --from-pg-blob  [--dry-run]'); process.exit(2); }
if (!dryRun && !url) { console.error('DATABASE_URL (or --url) is required'); process.exit(2); }

/* ---------------- source ---------------- */
let doc, sourceLabel, backupPath = null;

if (fromJson) {
  if (!fs.existsSync(fromJson)) { console.error('source not found:', fromJson); process.exit(2); }
  doc = JSON.parse(fs.readFileSync(fromJson, 'utf8'));
  sourceLabel = 'json:' + fromJson;
  backupPath = fromJson + '.bak-' + new Date().toISOString().replace(/[:.]/g, '-');
  if (!dryRun) fs.copyFileSync(fromJson, backupPath);   // never modify the original
} else {
  const pg = await import('pg');
  const Pool = pg.Pool || pg.default.Pool;
  const pool = new Pool({ connectionString: url, max: 1 });
  const r = await pool.query("SELECT doc FROM youst_identity WHERE id = 'default'");
  await pool.end();
  if (!r.rows.length) { console.error('no JSONB identity document (youst_identity.doc) found'); process.exit(2); }
  doc = typeof r.rows[0].doc === 'string' ? JSON.parse(r.rows[0].doc) : r.rows[0].doc;
  sourceLabel = 'pg-blob';
  backupPath = path.join(process.cwd(), 'identity-blob-backup-' + Date.now() + '.json');
  if (!dryRun) fs.writeFileSync(backupPath, JSON.stringify(doc, null, 2));
}

const S = {
  orgs: doc.orgs || [], websites: doc.websites || [], users: doc.users || [],
  memberships: doc.memberships || [], apiKeys: doc.apiKeys || [],
  invites: doc.invites || [], resets: doc.resets || [], audit: doc.audit || [],
  settings: doc.settings || {},
};

/* ---------------- validation (fails closed before any write) ---------------- */
const problems = [];
const orgIds = new Set(S.orgs.map((o) => o.id));
const websiteById = new Map(S.websites.map((w) => [w.id, w]));
const userIds = new Set(S.users.map((u) => u.id));
const emails = new Map();
for (const u of S.users) {
  const e = String(u.email || '').toLowerCase();
  if (!e) problems.push('user ' + u.id + ' has no email');
  if (emails.has(e)) problems.push('duplicate email: ' + e);
  emails.set(e, u.id);
  if (!u.passwordHash && !u.invited) problems.push('user ' + e + ' has no password hash');
}
for (const w of S.websites) if (!orgIds.has(w.orgId)) problems.push('website ' + w.id + ' references missing org ' + w.orgId);
for (const m of S.memberships) {
  if (!userIds.has(m.userId)) problems.push('membership references missing user ' + m.userId);
  if (!orgIds.has(m.orgId)) problems.push('membership references missing org ' + m.orgId);
  if (m.websiteId) {
    const w = websiteById.get(m.websiteId);
    if (!w) problems.push('membership references missing website ' + m.websiteId);
    else if (w.orgId !== m.orgId) problems.push('membership ' + m.id + ' crosses organizations');
  }
}
for (const k of S.apiKeys) {
  if (!orgIds.has(k.orgId)) problems.push('api key ' + k.id + ' references missing org');
  if (k.websiteId && !websiteById.has(k.websiteId)) problems.push('api key ' + k.id + ' references missing website');
}
for (const a of S.audit) if (!a.hash) problems.push('audit seq ' + a.seq + ' has no hash (legacy chain incomplete)');

const counts = { orgs: S.orgs.length, websites: S.websites.length, users: S.users.length, memberships: S.memberships.length, api_keys: S.apiKeys.length, audit_logs: S.audit.length, sessions_dropped: (doc.sessions || []).length };
log('source:', sourceLabel);
log('counts:', JSON.stringify(counts));
if (problems.length) { console.error('VALIDATION FAILED:'); for (const p of problems.slice(0, 20)) console.error('  ·', p); process.exit(1); }

if (dryRun) {
  log('DRY-RUN — no database changes. Backup would be:', backupPath);
  log('sessions that WOULD be invalidated:', counts.sessions_dropped);
  process.exit(0);
}

/* ---------------- transactional import ---------------- */
const pg = await import('pg');
const Pool = pg.Pool || pg.default.Pool;
const pool = new Pool({ connectionString: url, max: 1 });
const client = await pool.connect();
const inserted = { orgs: 0, websites: 0, users: 0, memberships: 0, api_keys: 0, audit: 0 };

try {
  await client.query('BEGIN');
  await client.query("DELETE FROM security_settings WHERE key = 'bootstrap'");   // allow a clean bootstrap afterwards only if desired
  await client.query("INSERT INTO security_settings (key, value) VALUES ('bootstrap', $1::jsonb)", [JSON.stringify({ migratedAt: new Date().toISOString(), source: sourceLabel })]);

  for (const o of S.orgs) {
    const r = await client.query('INSERT INTO organizations (id, name) VALUES ($1,$2) ON CONFLICT (id) DO NOTHING', [o.id, o.name || o.id]);
    inserted.orgs += r.rowCount;
  }
  for (const w of S.websites) {
    const r = await client.query('INSERT INTO websites (id, org_id, name, base_url, root) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING',
      [w.id, w.orgId, w.name || w.id, w.baseUrl || '', w.root || '']);
    inserted.websites += r.rowCount;
  }
  for (const u of S.users) {
    const r = await client.query(
      `INSERT INTO users (id, email, name, password_hash, status, failed_count, locked_until, last_login_at, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8, COALESCE($9::timestamptz, now())) ON CONFLICT (id) DO NOTHING`,
      [u.id, String(u.email).toLowerCase(), u.name || '', u.passwordHash || null, u.status || 'active',
       u.failedCount || 0, u.lockedUntil || null, u.lastLoginAt || null, u.createdAt || null]);
    inserted.users += r.rowCount;
  }
  for (const m of S.memberships) {
    const r = await client.query(
      'INSERT INTO memberships (id, user_id, org_id, website_id, role) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',
      [m.id, m.userId, m.orgId, m.websiteId || null, m.role]);
    inserted.memberships += r.rowCount;
  }
  for (const k of S.apiKeys) {
    const r = await client.query(
      `INSERT INTO api_keys (id, org_id, website_id, name, prefix, secret_hash, permissions, ip_allow, rate_per_min, created_at, expires_at, last_used_at, revoked_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9, COALESCE($10::timestamptz, now()), $11, $12, $13) ON CONFLICT (id) DO NOTHING`,
      [k.id, k.orgId, k.websiteId || null, k.name || k.id, k.prefix || '', k.secretHash || k.hash,
       JSON.stringify(k.permissions || []), JSON.stringify(k.ipAllow || []), k.ratePerMinute || 120,
       k.createdAt || null, k.expiresAt || new Date(Date.now() + 86400000).toISOString(), k.lastUsedAt || null, k.revokedAt || null]);
    inserted.api_keys += r.rowCount;
  }
  for (const a of S.audit) {
    const r = await client.query(
      `INSERT INTO audit_logs (seq, actor_id, actor_type, org_id, website_id, resource, resource_id, op, result, request_id, details, at, prev_hash, hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,COALESCE($12::timestamptz, now()),$13,$14)
       ON CONFLICT (seq) DO NOTHING`,
      [a.seq, a.actorId || null, a.actorType || 'system', a.orgId || null, a.websiteId || null, a.resource || null,
       a.resourceId || null, a.op || 'legacy', a.result || 'ok', a.requestId || null,
       a.details ? JSON.stringify(a.details) : null, a.at || null, a.prevHash || 'GENESIS', a.hash]);
    inserted.audit += r.rowCount;
  }
  // historical audit rows must keep their own sequence space
  await client.query("SELECT setval(pg_get_serial_sequence('audit_logs','seq'), COALESCE((SELECT MAX(seq) FROM audit_logs), 1))");

  // post-import verification inside the same transaction
  const check = await client.query(`SELECT
      (SELECT count(*) FROM organizations) AS orgs, (SELECT count(*) FROM users) AS users,
      (SELECT count(*) FROM websites) AS websites, (SELECT count(*) FROM memberships) AS memberships,
      (SELECT count(*) FROM api_keys) AS api_keys, (SELECT count(*) FROM audit_logs) AS audit_logs`);
  const c = check.rows[0];
  for (const [k, v] of Object.entries(counts)) {
    if (k === 'sessions_dropped') continue;
    const got = Number(c[k] ?? 0);
    const want = Number(v);
    if (got !== want) throw new Error('count mismatch for ' + k + ': db=' + got + ' source=' + want);
  }

  // password hashes must survive byte-for-byte
  for (const u of S.users) {
    if (!u.passwordHash) continue;
    const r = await client.query('SELECT password_hash FROM users WHERE id = $1', [u.id]);
    if (r.rows[0].password_hash !== u.passwordHash) throw new Error('password hash changed for user ' + u.email);
  }

  await client.query('COMMIT');
} catch (e) {
  await client.query('ROLLBACK');
  console.error('MIGRATION FAILED — rolled back:', e.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}

if (!process.exitCode) {
  log('inserted:', JSON.stringify(inserted));
  log('sessions invalidated (not imported):', counts.sessions_dropped);
  log('backup:', backupPath);
  log('audit chain preserved as-is (historical hashes are not rewritten)');
}
