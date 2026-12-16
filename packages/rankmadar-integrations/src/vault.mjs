/**
 * Per-tenant, per-website secret storage.
 *
 * The project already has exactly one at-rest scheme for secrets — AES-256-GCM with a versioned
 * `vN:` prefix, used for MFA seeds in `packages/rankmadar-auth/src/mfa.mjs` and audited in
 * docs/SECURITY-MATRIX.md. This module reuses those primitives instead of inventing a second
 * scheme: same cipher, same key length, same blob format, so a key rotation policy applies to both.
 *
 * No key configured means NO secret is written. There is no "plaintext for development" path:
 * a provider token sitting in a JSON file is not a smaller problem than a missing integration.
 *
 * Storage is a tiny key/value port so the same code works with the JSON store, SQLite, PostgreSQL
 * and tests:
 *
 *   port.get(key)            → record | null
 *   port.set(key, record)    → void
 *   port.delete(key)         → void
 *   port.keys(prefix)        → string[]      (optional; only status/list uses it)
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
// Sibling packages are imported through their package specifier, never by a path relative to this
// file: inside node_modules a relative `../../rankmadar-auth/src/…` resolves to `@rankmadar/rankmadar-auth`,
// which does not exist. The subpath is declared in @rankmadar/auth's `exports` map.
import { parseKey, encryptSecret, decryptSecret } from '@rankmadar/auth/mfa';

export const SECRET_KINDS = Object.freeze({
  GSC_SERVICE_ACCOUNT: 'gsc_service_account',
  GSC_REFRESH_TOKEN: 'gsc_refresh_token',
  GSC_ACCESS_TOKEN: 'gsc_access_token',
  PSI_API_KEY: 'psi_api_key',
  INDEXNOW_KEY: 'indexnow_key',
});

const ENV_KEY = 'RANKMADAR_INTEGRATIONS_KEY';

const fingerprintOf = (plaintext) => crypto.createHash('sha256').update(String(plaintext), 'utf8').digest('hex').slice(0, 12);

/** `RANKMADAR_INTEGRATIONS_KEY` (base64, 32 bytes) → Buffer | null. Never throws for a missing value. */
export function vaultKeyFromEnv(env = process.env) {
  const raw = env && env[ENV_KEY];
  if (!raw) return null;
  return parseKey(raw);     // throws for a wrong length: a 16-byte key is a configuration error, not a default
}

export const VAULT_KEY_ENV = ENV_KEY;

/**
 * @param {{ port:object, key?:Buffer|string|null, keys?:Array<Buffer|string>|null, keyId?:number,
 *           clock?:()=>number, now?:()=>string }} options
 */
export function createVault({ port, key = null, keys = null, keyId = 1, clock = () => Date.now(), now = () => new Date().toISOString() } = {}) {
  if (!port || typeof port.get !== 'function' || typeof port.set !== 'function') {
    throw new Error('createVault: a key/value port with get() and set() is required');
  }
  const primary = key ? (Buffer.isBuffer(key) ? key : parseKey(key)) : null;
  const ring = new Map();
  if (primary) ring.set(keyId, primary);
  for (const [i, k] of (keys || []).entries()) {
    if (!k) continue;
    ring.set(i + 1, Buffer.isBuffer(k) ? k : parseKey(k));
  }

  const secretKey = (tenantId, websiteId, kind) => 'secret:' + tenantId + ':' + websiteId + ':' + kind;

  const vault = {
    /** false when no encryption key is configured: secrets cannot be stored, only reported as missing. */
    get encrypted() { return !!primary; },
    keyId,

    async put({ tenantId, websiteId, kind, value, expiresAt = null, meta = {} }) {
      if (!tenantId) throw Object.assign(new Error('tenantId is required'), { code: 'EVALID' });
      if (!websiteId) throw Object.assign(new Error('websiteId is required'), { code: 'EVALID' });
      if (!kind) throw Object.assign(new Error('kind is required'), { code: 'EVALID' });
      if (!primary) {
        throw Object.assign(new Error('ENOKEY: ' + ENV_KEY + ' is not configured — refusing to store a provider secret unencrypted'), { code: 'ENOKEY' });
      }
      const record = {
        v: 1,
        kind,
        tenantId,
        websiteId,
        blob: encryptSecret(String(value), primary, keyId),
        keyId,
        fingerprint: fingerprintOf(value),
        updatedAt: now(),
        expiresAt,
        meta: Object.assign({}, meta),
      };
      await port.set(secretKey(tenantId, websiteId, kind), record);
      return { kind, updatedAt: record.updatedAt, expiresAt, fingerprint: record.fingerprint };
    },

    async get({ tenantId, websiteId, kind }) {
      const record = await port.get(secretKey(tenantId, websiteId, kind));
      if (!record || !record.blob) return null;
      const key = ring.get(record.keyId);
      if (!key) throw Object.assign(new Error('ENOKEY: unknown key version ' + record.keyId + ' for ' + kind), { code: 'ENOKEY' });
      return {
        value: decryptSecret(record.blob, { [record.keyId]: key }),
        kind,
        updatedAt: record.updatedAt,
        expiresAt: record.expiresAt || null,
        fingerprint: record.fingerprint || null,
        meta: record.meta || {},
      };
    },

    /** Has it, without decrypting it: safe to call for a status screen. */
    async has({ tenantId, websiteId, kind }) {
      const record = await port.get(secretKey(tenantId, websiteId, kind));
      return !!record && !!record.blob;
    },

    async status({ tenantId, websiteId, kinds = Object.values(SECRET_KINDS) }) {
      const out = { encrypted: !!primary, keyConfigured: !!primary, secrets: {} };
      for (const kind of kinds) {
        const record = await port.get(secretKey(tenantId, websiteId, kind));
        out.secrets[kind] = record && record.blob
          ? { configured: true, updatedAt: record.updatedAt || null, expiresAt: record.expiresAt || null, fingerprint: record.fingerprint || null }
          : { configured: false, updatedAt: null, expiresAt: null, fingerprint: null };
      }
      return out;
    },

    async remove({ tenantId, websiteId, kind }) {
      if (typeof port.delete !== 'function') throw new Error('this port does not support delete');
      return port.delete(secretKey(tenantId, websiteId, kind));
    },

    /* Non-secret per-website configuration (robots.txt rules, sitemap options). Stored on the same
     * port so one backup contains everything, but never encrypted and never mixed with secrets.
     * A null websiteId is the single-site default, stored under the 'site' scope. */
    async putSettings({ tenantId, websiteId, name, value }) {
      if (!tenantId || !name) throw Object.assign(new Error('tenantId and name are required'), { code: 'EVALID' });
      const scope = websiteId || 'site';
      const record = { v: 1, name, tenantId, websiteId: scope, value, updatedAt: now() };
      await port.set('settings:' + tenantId + ':' + scope + ':' + name, record);
      return { name, updatedAt: record.updatedAt, value };
    },

    async getSettings({ tenantId, websiteId, name }) {
      const scope = websiteId || 'site';
      const record = await port.get('settings:' + tenantId + ':' + scope + ':' + name);
      return record ? { name, value: record.value, updatedAt: record.updatedAt || null } : null;
    },
  };

  return vault;
}

/* ------------------------------------------------------------------ ports ---- */

/** In-process port: tests, and a documented "secrets are lost on restart" mode. */
export function memoryPort(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    async get(key) { return map.has(key) ? map.get(key) : null; },
    async set(key, value) { map.set(key, value); },
    async delete(key) { return map.delete(key); },
    async keys(prefix = '') { return [...map.keys()].filter((k) => k.startsWith(prefix)); },
    _dump() { return Object.fromEntries(map); },
  };
}

/** JSON file port — one file, atomic replace, written only when something changed. */
export function jsonFilePort({ file, fsImpl = fs } = {}) {
  if (!file) throw new Error('jsonFilePort: file is required');
  const target = path.resolve(file);
  const read = () => {
    try {
      const raw = fsImpl.readFileSync(target, 'utf8');
      return raw.trim() ? JSON.parse(raw) : {};
    } catch (e) {
      if (e && e.code === 'ENOENT') return {};
      throw e;
    }
  };
  const write = (data) => {
    fsImpl.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = target + '.tmp-' + process.pid;
    fsImpl.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fsImpl.renameSync(tmp, target);
  };
  return {
    async get(key) { const d = read(); return key in d ? d[key] : null; },
    async set(key, value) { const d = read(); d[key] = value; write(d); },
    async delete(key) { const d = read(); const had = key in d; delete d[key]; if (had) write(d); return had; },
    async keys(prefix = '') { return Object.keys(read()).filter((k) => k.startsWith(prefix)); },
  };
}

/**
 * The JSON/in-memory store adapter: the store already persists `state`, so a namespaced slice of it
 * is durable without a second file. `_maybePersist` is the store's own batching hook.
 */
export function storePort(store) {
  if (!store || !store.state) throw new Error('storePort: a store instance is required');
  store.state.integrations = store.state.integrations || {};
  const bag = () => store.state.integrations;
  return {
    async get(key) { return bag()[key] || null; },
    async set(key, value) {
      bag()[key] = value;
      if (typeof store._maybePersist === 'function') await store._maybePersist();
    },
    async delete(key) {
      const had = key in bag();
      delete bag()[key];
      if (had && typeof store._maybePersist === 'function') await store._maybePersist();
      return had;
    },
    async keys(prefix = '') { return Object.keys(bag()).filter((k) => k.startsWith(prefix)); },
  };
}

/** SQLite port — the `meta` table the SqliteStore already creates (key/value TEXT). */
export function sqlitePort(store) {
  if (!store || !store.db) throw new Error('sqlitePort: an open SqliteStore is required');
  const db = store.db;
  return {
    async get(key) {
      const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
      return row ? JSON.parse(row.value) : null;
    },
    async set(key, value) {
      db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value));
    },
    async delete(key) {
      const info = db.prepare('DELETE FROM meta WHERE key = ?').run(key);
      return (info && info.changes) ? info.changes > 0 : true;
    },
    async keys(prefix = '') {
      const rows = db.prepare("SELECT key FROM meta WHERE key LIKE ?").all(prefix + '%');
      return rows.map((r) => r.key);
    },
  };
}

/** PostgreSQL port — the `youst_meta` table, under an `integrations:` key prefix. */
export function postgresPort(store, { prefix = 'integrations:' } = {}) {
  if (!store || typeof store._pg !== 'function') throw new Error('postgresPort: an open PostgresStore is required');
  const q = async () => store._pg();
  return {
    async get(key) {
      const r = await (await q()).query('SELECT value FROM youst_meta WHERE key = $1', [prefix + key]);
      return r.rows[0] ? r.rows[0].value : null;
    },
    async set(key, value) {
      await (await q()).query(
        'INSERT INTO youst_meta (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = $2::jsonb',
        [prefix + key, JSON.stringify(value)]);
    },
    async delete(key) {
      const r = await (await q()).query('DELETE FROM youst_meta WHERE key = $1', [prefix + key]);
      return r.rowCount > 0;
    },
    async keys(p = '') {
      const r = await (await q()).query('SELECT key FROM youst_meta WHERE key LIKE $1', [prefix + p + '%']);
      return r.rows.map((row) => String(row.key).slice(prefix.length));
    },
  };
}

/**
 * Pick the port that matches the store that is actually open. No store is silently replaced by an
 * in-memory one: an unknown adapter throws, because "secrets disappear on restart" must be a
 * deliberate choice, not a surprise.
 */
export function vaultPortFor(store, { dataDir = null } = {}) {
  const kind = store && (store.constructor && store.constructor.name);
  if (kind === 'SqliteStore') return sqlitePort(store);
  if (kind === 'PostgresStore') return postgresPort(store);
  if (kind === 'JsonStore') {
    if (dataDir) return jsonFilePort({ file: path.join(dataDir, 'integrations.vault.json') });
    return storePort(store);
  }
  if (store && store.state) return storePort(store);
  throw new Error('vaultPortFor: unsupported store adapter ' + (kind || typeof store));
}

export default { createVault, memoryPort, jsonFilePort, storePort, sqlitePort, postgresPort, vaultPortFor, vaultKeyFromEnv, SECRET_KINDS };
