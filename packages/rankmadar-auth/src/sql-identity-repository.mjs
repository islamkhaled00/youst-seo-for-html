/**
 * Normalized PostgreSQL identity repository (WP-A).
 *
 * Design rules:
 *   • no authoritative in-memory document, no merge, no full load per request
 *   • every mutation is one transaction; success is returned only after COMMIT
 *   • single-use credentials are consumed with `UPDATE … WHERE used_at IS NULL … RETURNING`
 *   • the audit log is append-only and hash-chained inside the same transaction
 *
 * The legacy JSON / JSONB stores remain only for migration and explicitly
 * supported local use; they are not used when this repository is selected.
 */
import crypto from 'node:crypto';
import { hashPassword, verifyPassword, checkPasswordPolicy, needsRehash } from './password.mjs';
import { newToken, hashToken, safeEqual, shortId, newApiKey, parseApiKey, TTL } from './tokens.mjs';
import { ROLES, authorize, permissionsFor } from './permissions.mjs';
import { newTotpSecret, provisioningUri, verifyTotp, encryptSecret, decryptSecret, parseKey, newRecoveryCodes, hashRecovery } from './mfa.mjs';
import { envGet } from '@rankmadar/brand';

const now = () => new Date().toISOString();

/** PostgreSQL jsonb does not preserve key order, so the audit hash uses a canonical form. */
function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') {
    return Object.keys(v).sort().reduce((o, k) => { o[k] = canon(v[k]); return o; }, {});
  }
  return v;
}
const sha = (s) => hashToken(String(s));

export class SqlIdentityRepository {
  constructor({ connectionString, poolOptions = {}, settings = {} }) {
    this.connectionString = connectionString;
    this.poolOptions = poolOptions;
    this.settings = Object.assign({ sessionIdleMinutes: 60, sessionAbsoluteHours: 12, loginMaxAttempts: 5, lockMinutes: 15 }, settings);
    this.pool = null;
  }

  async _pg() {
    if (!this.pool) {
      let pg;
      try { pg = await import('pg'); } catch {
        const e = new Error('ENODEP: pg غير مثبَّتة — نفّذ: npm i pg'); e.code = 'ENODEP'; throw e;
      }
      const Pool = pg.Pool || (pg.default && pg.default.Pool);
      this.pool = new Pool(Object.assign({ connectionString: this.connectionString, max: 10, connectionTimeoutMillis: 5000 }, this.poolOptions));
      // An idle client losing its backend (database restart, network cut) emits
      // 'error' on the pool; without a listener Node turns it into an uncaught
      // exception and the whole server dies instead of failing the next request.
      // /readyz reports the outage (503) and the pool rebuilds on demand.
      this.pool.on('error', (e) => console.warn('[pg] idle connection error:', e.code || e.message));
    }
    return this.pool;
  }

  async tx(fn) {
    const client = await (await this._pg()).connect();
    try {
      await client.query('BEGIN');
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (e) {
      try { await client.query('ROLLBACK'); } catch {}
      throw e;
    } finally { client.release(); }
  }

  async q(sql, params = []) { return (await this._pg()).query(sql, params); }

  /**
   * Run `fn` inside a transaction whose tenant context is the AUTHORIZED set of
   * organizations. The context is transaction-scoped, so it cannot leak when the
   * pooled connection is reused, and it is cleared by COMMIT or ROLLBACK.
   */
  async withTenant(orgIds, fn) {
    const ids = (orgIds || []).filter((x) => typeof x === 'string' && x);
    if (!ids.length) throw Object.assign(new Error('no authorized tenant context'), { code: 'ENOTENANT' });
    return this.tx(async (client) => {
      await client.query("SELECT set_config('app.org_ids', $1, true)", [ids.join(',')]);
      return fn(client);
    });
  }
  async close() { if (this.pool) { await this.pool.end(); this.pool = null; } }
  async refresh() { /* nothing is cached in this repository */ }
  async health() {
    try { const r = await this.q('SELECT 1 AS ok'); return { ok: r.rows[0].ok === 1, kind: 'postgres' }; }
    catch (e) { return { ok: false, kind: 'postgres', error: e.code || e.message }; }
  }

  /* ---------------- audit (append-only, chained in-transaction) ---------------- */
  async _audit(client, entry) {
    // A single row-level lock is not enough: two writers can both read the same
    // head before either inserts. A transaction-scoped advisory lock serialises
    // the whole append (and works on an empty table too).
    await client.query('SELECT pg_advisory_xact_lock(982451653)');
    // The head is read through a SECURITY DEFINER function: RLS hides tenant rows
    // from callers without tenant context, and a hidden head forks the chain
    // (see migration 008). The function returns one hash, never a row.
    const last = await client.query('SELECT youst_audit_head() AS hash');
    const prev = last.rows.length && last.rows[0].hash ? last.rows[0].hash : 'GENESIS';
    const body = {
      actorId: entry.actorId || null, actorType: entry.actorType || 'system',
      orgId: entry.orgId || null, websiteId: entry.websiteId || null,
      resource: entry.resource || null, resourceId: entry.resourceId || null,
      op: entry.op, result: entry.result || 'ok', requestId: entry.requestId || null,
      details: entry.details || null, prevHash: prev,
    };
    const hash = sha(JSON.stringify(canon(body)));
    await client.query(
      `INSERT INTO audit_logs (actor_id, actor_type, org_id, website_id, resource, resource_id, op, result, request_id, details, prev_hash, hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [body.actorId, body.actorType, body.orgId, body.websiteId, body.resource, body.resourceId, body.op, body.result, body.requestId, body.details, prev, hash]);
    return hash;
  }

  async audit(entry) { return this.tx((c) => this._audit(c, entry)); }

  async verifyAuditChain() {
    const rows = (await this.q(`SELECT seq, actor_id, actor_type, org_id, website_id, resource, resource_id, op, result,
                                        request_id, details, prev_hash, hash FROM audit_logs ORDER BY seq ASC`)).rows;
    // A caller whose scope hides tenant rows can still verify the VISIBLE window,
    // but it cannot certify the global chain: the anchor it would need is a row it
    // is not allowed to read. Report that instead of claiming a full verification.
    const firstSeq = rows.length ? Number(rows[0].seq) : 0;
    const partial = rows.length > 0 && firstSeq !== 1;
    let prev = partial ? rows[0].prev_hash : 'GENESIS';
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const body = {
        actorId: r.actor_id, actorType: r.actor_type, orgId: r.org_id, websiteId: r.website_id,
        resource: r.resource, resourceId: r.resource_id, op: r.op, result: r.result,
        requestId: r.request_id, details: r.details, prevHash: prev,
      };
      if (r.prev_hash !== prev || sha(JSON.stringify(canon(body))) !== r.hash) {
        return { ok: false, length: rows.length, brokenAt: i, firstSeq, lastSeq: Number(r.seq), partial, anchored: !partial };
      }
      prev = r.hash;
    }
    return { ok: true, length: rows.length, firstSeq, lastSeq: rows.length ? Number(rows[rows.length - 1].seq) : 0, partial, anchored: !partial };
  }

  async listAudit({ orgIds = null, limit = 100 } = {}) {
    if (orgIds && orgIds.length) {
      return this.withTenant(orgIds, async (c) => {
        const q = await c.query(`SELECT seq, actor_id, actor_type, org_id, website_id, resource, resource_id, op, result, request_id, at
                                   FROM audit_logs WHERE org_id IS NULL OR org_id = ANY($1::text[]) ORDER BY seq DESC LIMIT $2`, [orgIds, limit]);
        return q.rows.map((r) => ({ seq: Number(r.seq), actorId: r.actor_id, actorType: r.actor_type, orgId: r.org_id, websiteId: r.website_id, resource: r.resource, resourceId: r.resource_id, op: r.op, result: r.result, requestId: r.request_id, at: r.at }));
      });
    }
    const sql = `SELECT seq, actor_id, actor_type, org_id, website_id, resource, resource_id, op, result, request_id, at
                   FROM audit_logs` + (orgIds ? ' WHERE org_id IS NULL OR org_id = ANY($1::text[])' : '') +
                ` ORDER BY seq DESC LIMIT $${orgIds ? 2 : 1}`;
    const rows = (await this.q(sql, orgIds ? [orgIds, limit] : [limit])).rows;
    return rows.map((r) => ({ seq: Number(r.seq), actorId: r.actor_id, actorType: r.actor_type, orgId: r.org_id, websiteId: r.website_id, resource: r.resource, resourceId: r.resource_id, op: r.op, result: r.result, requestId: r.request_id, at: r.at }));
  }

  /* ---------------- A. orgs / websites / users / memberships ---------------- */
  get bootstrapped() { return this._bootstrapped === true; }

  async checkBootstrapped() {
    const r = await this.q("SELECT 1 FROM users WHERE status <> 'deleted' LIMIT 1");
    this._bootstrapped = r.rows.length > 0;
    return this._bootstrapped;
  }

  async bootstrap({ email, password, name = '', orgName, website = null, requestId = null }) {
    const pol = checkPasswordPolicy(password, { email });
    if (!pol.ok) throw err('EWEAK', pol.errors.join('، '));
    if (!orgName) throw err('EVALID', 'ORG_REQUIRED');
    const hash = hashPassword(password);
    return this.tx(async (c) => {
      const lock = await c.query("INSERT INTO security_settings (key, value) VALUES ('bootstrap','{\"at\":null}'::jsonb) ON CONFLICT (key) DO NOTHING RETURNING key");
      if (!lock.rows.length) throw err('EALREADY', 'ALREADY_BOOTSTRAPPED');
      const orgId = shortId('org_');
      await c.query('INSERT INTO organizations (id, name) VALUES ($1,$2)', [orgId, orgName]);
      // narrowly scoped: the new organization becomes the only tenant in this transaction
      await c.query("SELECT set_config('app.org_ids', $1, true)", [orgId]);
      let site = null;
      if (website && website.name) {
        site = { id: shortId('web_'), orgId, name: website.name, baseUrl: website.baseUrl || '', root: website.root || '' };
        await c.query('INSERT INTO websites (id, org_id, name, base_url, root) VALUES ($1,$2,$3,$4,$5)', [site.id, orgId, site.name, site.baseUrl, site.root]);
      }
      const userId = shortId('usr_');
      await c.query("INSERT INTO users (id, email, name, password_hash, status) VALUES ($1,$2,$3,$4,'active')", [userId, String(email).toLowerCase().trim(), name, hash]);
      await c.query('INSERT INTO memberships (id, user_id, org_id, website_id, role) VALUES ($1,$2,$3,NULL,$4)', [shortId('mem_'), userId, orgId, 'platform_owner']);
      if (site) await c.query('INSERT INTO memberships (id, user_id, org_id, website_id, role) VALUES ($1,$2,$3,$4,$5)', [shortId('mem_'), userId, orgId, site.id, 'website_admin']);
      await this._audit(c, { actorId: userId, orgId, op: 'bootstrap', resource: 'user', resourceId: userId, requestId });
      this._bootstrapped = true;
      return { org: { id: orgId, name: orgName }, site, user: { id: userId, email: String(email).toLowerCase().trim(), name, status: 'active' } };
    });
  }

  async createOrg({ name, actorId }) {
    const id = shortId('org_');
    await this.q('INSERT INTO organizations (id, name) VALUES ($1,$2)', [id, name]);
    await this.audit({ actorId, orgId: id, op: 'org.create', resource: 'org', resourceId: id });
    return { id, name };
  }

  async createWebsite({ orgId, name, baseUrl = '', root = '', actorId }) {
    const id = shortId('web_');
    await this.tx(async (c) => {
      await c.query('INSERT INTO websites (id, org_id, name, base_url, root) VALUES ($1,$2,$3,$4,$5)', [id, orgId, name, baseUrl, root]);
      await c.query('INSERT INTO memberships (id, user_id, org_id, website_id, role) VALUES ($1,$2,$3,$4,$5)', [shortId('mem_'), actorId, orgId, id, 'website_admin']);
      await this._audit(c, { actorId, orgId, websiteId: id, op: 'website.create', resource: 'website', resourceId: id });
    });
    return { id, orgId, name, baseUrl, root };
  }

  async userByEmail(email) {
    const r = await this.q('SELECT * FROM users WHERE lower(email) = lower($1)', [email]);
    return r.rows[0] ? mapUser(r.rows[0]) : null;
  }
  async userById(id) {
    const r = await this.q('SELECT * FROM users WHERE id = $1', [id]);
    return r.rows[0] ? mapUser(r.rows[0]) : null;
  }

  async createUser({ email, password = null, name = '', status = 'active', actorId, orgId, websiteId = null, role = 'viewer', requestId = null }) {
    if (password) { const p = checkPasswordPolicy(password, { email }); if (!p.ok) throw err('EWEAK', p.errors.join('، ')); }
    const id = shortId('usr_');
    return this.tx(async (c) => {
      await c.query('INSERT INTO users (id, email, name, password_hash, status) VALUES ($1,$2,$3,$4,$5)',
        [id, String(email).toLowerCase().trim(), name, password ? hashPassword(password) : null, status]);
      if (orgId) await c.query('INSERT INTO memberships (id, user_id, org_id, website_id, role) VALUES ($1,$2,$3,$4,$5)', [shortId('mem_'), id, orgId, websiteId, role]);
      await this._audit(c, { actorId, orgId, websiteId, op: 'user.create', resource: 'user', resourceId: id, details: { role }, requestId });
      return { id, email: String(email).toLowerCase().trim(), name, status };
    });
  }

  async setStatus({ userId, status, actorId }) {
    return this.tx(async (c) => {
      const r = await c.query('UPDATE users SET status = $1 WHERE id = $2 RETURNING id, email, name, status', [status, userId]);
      if (!r.rows.length) throw err('ENOTFOUND', 'user');
      if (status !== 'active') await c.query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
      await this._audit(c, { actorId, op: 'user.status', resource: 'user', resourceId: userId, details: { status } });
      return mapUser(r.rows[0]);
    });
  }

  async setPassword({ userId, password, actorId, requestId = null, revokeSessions = true }) {
    const u = await this.userById(userId);
    if (!u) throw err('ENOTFOUND', 'user');
    const pol = checkPasswordPolicy(password, { email: u.email });
    if (!pol.ok) throw err('EWEAK', pol.errors.join('، '));
    return this.tx(async (c) => {
      await c.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hashPassword(password), userId]);
      if (revokeSessions) await c.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
      await this._audit(c, { actorId, op: 'user.password', resource: 'user', resourceId: userId, requestId });
      return { ok: true };
    });
  }

  async changePassword({ userId, current, next, actorId }) {
    const u = await this.userById(userId);
    if (!u || !u.passwordHash || !verifyPassword(current, u.passwordHash)) throw err('EBADCREDENTIALS', 'current password wrong');
    await this.setPassword({ userId, password: next, actorId });
    return { ok: true };
  }

  async addMembership({ userId, orgId, websiteId = null, role, actorId }) {
    if (!ROLES[role]) throw err('EROLE', 'unknown role');
    return this.tx(async (c) => {
      const r = await c.query('INSERT INTO memberships (id, user_id, org_id, website_id, role) VALUES ($1,$2,$3,$4,$5) RETURNING id',
        [shortId('mem_'), userId, orgId, websiteId, role]);
      await this._audit(c, { actorId, orgId, websiteId, op: 'membership.add', resource: 'user', resourceId: userId, details: { role } });
      return { id: r.rows[0].id, userId, orgId, websiteId, role };
    });
  }

  async membershipsOf(userId) {
    // The user reads their OWN memberships; this is the only pre-tenant access
    // path and it is scoped by app.user_id inside the transaction.
    const r = await this.tx(async (c) => {
      await c.query("SELECT set_config('app.user_id', $1, true)", [userId]);
      return c.query('SELECT id, user_id, org_id, website_id, role FROM memberships WHERE user_id = $1', [userId]);
    });
    return r.rows.map((m) => ({ id: m.id, userId: m.user_id, orgId: m.org_id, websiteId: m.website_id, role: m.role }));
  }

  async getWebsite(id, orgIds = null) {
    const sql = 'SELECT id, org_id, name, base_url, root FROM websites WHERE id = $1';
    const r = orgIds && orgIds.length ? await this.withTenant(orgIds, (c) => c.query(sql, [id])) : await this.q(sql, [id]);
    return r.rows[0] ? { id: r.rows[0].id, orgId: r.rows[0].org_id, name: r.rows[0].name, baseUrl: r.rows[0].base_url, root: r.rows[0].root } : null;
  }

  async websitesFor(userId) {
    const r = await this.q(
      `SELECT DISTINCT w.* FROM websites w
        JOIN memberships m ON m.org_id = w.org_id
       WHERE m.user_id = $1 AND (m.website_id IS NULL OR m.website_id = w.id)`, [userId]);
    return r.rows.map((w) => ({ id: w.id, orgId: w.org_id, name: w.name, baseUrl: w.base_url, root: w.root }));
  }

  async permissionsFor(userId, websiteId = null) { return permissionsFor(await this.membershipsOf(userId), websiteId); }
  async assertPermission({ userId, websiteId, permission }) {
    const res = authorize({ memberships: await this.membershipsOf(userId), websiteId, permission });
    if (!res.ok) throw err('EFORBIDDEN', 'forbidden: ' + permission);
    return res;
  }

  /* ---------------- B. login, lockouts ---------------- */
  /** Persist a failed attempt in its OWN committed transaction. */
  async _recordFailure({ user, email, ip, why, requestId }) {
    await this.tx(async (c) => {
      if (user) {
        if (why === 'locked') {
          // the lock is already in place; do not extend it on every probe
          await c.query('UPDATE users SET failed_count = failed_count WHERE id = $1', [user.id]);
        } else {
          const failed = (user.failedCount || 0) + 1;
          const lockUntil = failed >= this.settings.loginMaxAttempts
            ? new Date(Date.now() + this.settings.lockMinutes * 60000).toISOString() : null;
          await c.query('UPDATE users SET failed_count = $1, locked_until = $2 WHERE id = $3',
            [lockUntil ? 0 : failed, lockUntil, user.id]);
        }
      }
      await c.query('INSERT INTO login_attempts (email, ip, ok) VALUES ($1,$2,false)', [String(email).toLowerCase(), ip]);
      await this._audit(c, { actorId: user ? user.id : null, op: 'auth.login', resource: 'session', result: 'fail:' + why, requestId });
    });
  }

  async login({ email, password, ip = '', ua = '', requestId = null }) {
    const probe = await this.q('SELECT * FROM users WHERE lower(email) = lower($1)', [email]);
    const u = probe.rows[0];

    let why = null;
    if (!u) why = 'unknown';
    else if (u.status !== 'active') why = 'status:' + u.status;
    else if (u.locked_until && new Date(u.locked_until) > new Date()) why = 'locked';
    else if (!u.password_hash || !verifyPassword(password, u.password_hash)) why = 'password';

    if (why) {
      await this._recordFailure({ user: u ? mapUser(u) : null, email, ip, why, requestId });
      throw err('EBADCREDENTIALS', 'بيانات الدخول غير صحيحة');
    }

    if (u.totp_enabled) {
      // no session until the second factor is verified
      const ct = newToken();
      await this.tx(async (c) => {
        await c.query('INSERT INTO mfa_challenges (id, user_id, token_hash, expires_at) VALUES ($1,$2,$3,$4)',
          [shortId('mfa_'), u.id, sha(ct), new Date(Date.now() + 5 * 60000).toISOString()]);
        await c.query('INSERT INTO login_attempts (email, ip, ok) VALUES ($1,$2,true)', [String(email).toLowerCase(), ip]);
        await this._audit(c, { actorId: u.id, op: 'auth.mfa.challenge', resource: 'session', requestId });
      });
      return { mfaRequired: true, challenge: ct, user: { id: u.id, email: u.email } };
    }

    const token = newToken();
    const sid = shortId('ses_');
    const csrf = newToken(18);
    const idle = new Date(Date.now() + this.settings.sessionIdleMinutes * 60000).toISOString();
    const abs = new Date(Date.now() + this.settings.sessionAbsoluteHours * 3600000).toISOString();
    const staleHash = needsRehash(u.password_hash) ? hashPassword(password) : null;

    return this.tx(async (c) => {
      // re-check under lock: a concurrent failure may have locked the account
      const cur = await c.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [u.id]);
      const u2 = cur.rows[0];
      if (!u2 || u2.status !== 'active' || (u2.locked_until && new Date(u2.locked_until) > new Date())) {
        await c.query('INSERT INTO login_attempts (email, ip, ok) VALUES ($1,$2,false)', [String(email).toLowerCase(), ip]);
        await this._audit(c, { actorId: u2 ? u2.id : null, op: 'auth.login', resource: 'session', result: 'fail:race', requestId });
        throw err('EBADCREDENTIALS', 'بيانات الدخول غير صحيحة');
      }
      await c.query('UPDATE users SET failed_count = 0, locked_until = NULL, last_login_at = now() WHERE id = $1', [u2.id]);
      if (staleHash) await c.query('UPDATE users SET password_hash = $1 WHERE id = $2', [staleHash, u2.id]);
      await c.query(
        'INSERT INTO sessions (id, user_id, token_hash, csrf, idle_expires_at, absolute_expires_at, ip, user_agent) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [sid, u2.id, sha(token), csrf, idle, abs, ip, ua]);
      await c.query('INSERT INTO login_attempts (email, ip, ok) VALUES ($1,$2,true)', [String(email).toLowerCase(), ip]);
      await this._audit(c, { actorId: u2.id, op: 'auth.login', resource: 'session', resourceId: sid, requestId });
      return { user: mapUser(u2), session: { id: sid, token, csrf, idleExpiresAt: idle, absoluteExpiresAt: abs } };
    });
  }

  /* ---------------- C. sessions ---------------- */
  async validateSession(token) {
    if (!token) return null;
    const r = await this.q(
      `UPDATE sessions s SET last_seen_at = now(), idle_expires_at = now() + ($2 || ' minutes')::interval
        WHERE s.token_hash = $1 AND s.revoked_at IS NULL
          AND s.absolute_expires_at > now() AND s.idle_expires_at > now()
        RETURNING s.id, s.user_id, s.csrf, s.idle_expires_at, s.absolute_expires_at`,
      [sha(token), String(this.settings.sessionIdleMinutes)]);
    if (!r.rows.length) return null;
    const s = r.rows[0];
    const u = await this.userById(s.user_id);
    if (!u || u.status !== 'active') return null;
    return {
      session: { id: s.id, userId: s.user_id, csrf: s.csrf, idleExpiresAt: s.idle_expires_at, absoluteExpiresAt: s.absolute_expires_at },
      user: u,
      memberships: await this.membershipsOf(u.id),
    };
  }

  async logout({ token, actorId }) {
    await this.q('UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [sha(token || '')]);
    await this.audit({ actorId, op: 'auth.logout', resource: 'session' });
    return { ok: true };
  }

  async revokeAllSessions(userId, actorId = null, reason = 'logout-all') {
    const r = await this.q('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL RETURNING id', [userId]);
    if (r.rows.length) await this.audit({ actorId, op: 'auth.logout_all', resource: 'user', resourceId: userId, details: { reason, count: r.rows.length } });
    return r.rows.length;
  }

  async listSessions(userId) {
    const r = await this.q('SELECT id, created_at, last_seen_at, idle_expires_at, absolute_expires_at, ip, user_agent, csrf FROM sessions WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC', [userId]);
    return r.rows.map((s) => ({ id: s.id, createdAt: s.created_at, lastSeenAt: s.last_seen_at, idleExpiresAt: s.idle_expires_at, absoluteExpiresAt: s.absolute_expires_at, ip: s.ip, ua: s.user_agent, csrf: s.csrf }));
  }

  /* ---------------- D. API keys ---------------- */
  async createApiKey({ orgId, websiteId = null, name, permissions = ['metadata.read'], expiresInMs = TTL.apiKeyDefaultMs, actorId, ipAllow = [], rateLimitPerMinute = 120, requestId = null }) {
    if (!permissions.length) throw err('EPERM', 'permissions required');
    const k = newApiKey();
    const expires = new Date(Date.now() + expiresInMs).toISOString();
    // the caller already proved membership of orgId; the row is written inside that tenant
    await this.withTenant([orgId], async (c) => {
      await c.query(
        `INSERT INTO api_keys (id, org_id, website_id, name, prefix, secret_hash, permissions, ip_allow, rate_per_min, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10)`,
        [k.id, orgId, websiteId, name, k.prefix, sha(k.secret), JSON.stringify(permissions), JSON.stringify(ipAllow), rateLimitPerMinute, expires]);
      await this._audit(c, { actorId, orgId, websiteId, op: 'apikey.create', resource: 'apiKey', resourceId: k.id, details: { name, permissions }, requestId });
    });
    return { id: k.id, plaintext: k.plaintext, prefix: k.prefix, expiresAt: expires };
  }

  async verifyApiKey(plaintext, { ip = '' } = {}) {
    const p = parseApiKey(plaintext);
    if (!p) return null;
    const r = await this.tx(async (c) => {
      await c.query("SELECT set_config('app.api_key_id', $1, true)", [p.id]);
      return c.query('SELECT * FROM api_keys WHERE id = $1', [p.id]);
    });
    const k = r.rows[0];
    if (!k || k.revoked_at) return null;
    if (new Date(k.expires_at) < new Date()) return null;
    const allow = Array.isArray(k.ip_allow) ? k.ip_allow : [];
    if (allow.length && !allow.includes(ip)) return null;
    if (!safeEqual(k.secret_hash, sha(p.secret))) return null;
    await this.withTenant([k.org_id], (c) => c.query('UPDATE api_keys SET last_used_at = now() WHERE id = $1', [k.id]));
    return { key: { id: k.id, orgId: k.org_id, websiteId: k.website_id, permissions: k.permissions, name: k.name, rateLimitPerMinute: k.rate_per_min } };
  }

  async listApiKeys({ orgIds = null } = {}) {
    const sql = `SELECT id, name, prefix, org_id, website_id, permissions, created_at, expires_at, last_used_at, revoked_at
                   FROM api_keys ORDER BY created_at DESC`;
    const r = orgIds && orgIds.length ? await this.withTenant(orgIds, (c) => c.query(sql.replace('ORDER BY', 'WHERE org_id = ANY($1::text[]) ORDER BY'), [orgIds])) : await this.q(sql);
    return r.rows.map((k) => ({ id: k.id, name: k.name, prefix: k.prefix, orgId: k.org_id, websiteId: k.website_id, permissions: k.permissions, createdAt: k.created_at, expiresAt: k.expires_at, lastUsedAt: k.last_used_at, revokedAt: k.revoked_at }));
  }

  async _apiKeyOwner(id) {
    const r = await this.tx(async (c) => {
      await c.query("SELECT set_config('app.api_key_id', $1, true)", [id]);
      return c.query('SELECT org_id, website_id FROM api_keys WHERE id = $1', [id]);
    });
    return r.rows[0] || null;
  }

  async revokeApiKey({ id, actorId, requestId = null }) {
    const owner = await this._apiKeyOwner(id);
    if (!owner) throw err('ENOTFOUND', 'api key');
    await this.withTenant([owner.org_id], async (c) => {
      await c.query('UPDATE api_keys SET revoked_at = now() WHERE id = $1', [id]);
      await this._audit(c, { actorId, orgId: owner.org_id, websiteId: owner.website_id, op: 'apikey.revoke', resource: 'apiKey', resourceId: id, requestId });
    });
    return { ok: true };
  }

  async rotateApiKey({ id, actorId }) {
    const owner = await this._apiKeyOwner(id);
    if (!owner) throw err('ENOTFOUND', 'api key');
    const secret = newApiKey().secret;
    await this.withTenant([owner.org_id], async (c) => {
      await c.query('UPDATE api_keys SET secret_hash = $1, created_at = now(), revoked_at = NULL WHERE id = $2', [sha(secret), id]);
      await this._audit(c, { actorId, orgId: owner.org_id, op: 'apikey.rotate', resource: 'apiKey', resourceId: id });
    });
    return { id, plaintext: 'ysty_' + id + '_' + secret };
  }

  /* ---------------- E. invitations / resets (single use, atomic) ---------------- */
  async invite({ email, orgId, websiteId = null, role = 'content_editor', actorId, requestId = null }) {
    const token = newToken();
    await this.withTenant([orgId], async (c) => {
      await c.query(
        'INSERT INTO invitations (id, email, org_id, website_id, role, token_hash, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [shortId('inv_'), String(email).toLowerCase(), orgId, websiteId, role, sha(token), new Date(Date.now() + TTL.inviteMs).toISOString()]);
      await this._audit(c, { actorId, orgId, websiteId, op: 'user.invite', resource: 'invite', details: { email, role }, requestId });
    });
    return { token };
  }

  async acceptInvite({ token, password, name = '' }) {
    const pol = checkPasswordPolicy(password);
    if (!pol.ok) throw err('EWEAK', pol.errors.join('، '));
    const hash = hashPassword(password);
    return this.tx(async (c) => {
      const inv = await c.query(
        `UPDATE invitations SET used_at = now()
          WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
          RETURNING email, org_id, website_id, role`, [sha(token)]);
      if (!inv.rows.length) throw err('EINVITE', 'invite invalid, used or expired');
      const i = inv.rows[0];
      const uid = shortId('usr_');
      await c.query("INSERT INTO users (id, email, name, password_hash, status) VALUES ($1,$2,$3,$4,'active')", [uid, i.email, name, hash]);
      await c.query('INSERT INTO memberships (id, user_id, org_id, website_id, role) VALUES ($1,$2,$3,$4,$5)', [shortId('mem_'), uid, i.org_id, i.website_id, i.role]);
      await this._audit(c, { actorId: uid, orgId: i.org_id, websiteId: i.website_id, op: 'user.create', resource: 'user', resourceId: uid, details: { via: 'invite', role: i.role } });
      return { id: uid, email: i.email, name, status: 'active' };
    });
  }

  async requestPasswordReset({ email }) {
    const r = await this.q('SELECT id FROM users WHERE lower(email) = lower($1)', [email]);
    if (!r.rows.length) return { sent: true };            // no user enumeration
    const token = newToken();
    await this.q('INSERT INTO password_resets (id, user_id, token_hash, expires_at) VALUES ($1,$2,$3,$4)',
      [shortId('rst_'), r.rows[0].id, sha(token), new Date(Date.now() + TTL.resetMs).toISOString()]);
    await this.audit({ op: 'user.reset.request', resource: 'user', resourceId: r.rows[0].id });
    return { sent: true, token };
  }

  async consumeReset({ token, password, requestId = null }) {
    const u = await this.q('SELECT user_id FROM password_resets WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()', [sha(token)]);
    if (!u.rows.length) throw err('ERESET', 'reset token invalid, used or expired');
    const userId = u.rows[0].user_id;
    const pol = checkPasswordPolicy(password);
    if (!pol.ok) throw err('EWEAK', pol.errors.join('، '));
    const hash = hashPassword(password);
    return this.tx(async (c) => {
      const used = await c.query('UPDATE password_resets SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL RETURNING id', [sha(token)]);
      if (!used.rows.length) throw err('ERESET', 'reset token already used');
      await c.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, userId]);
      await c.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
      await this._audit(c, { actorId: userId, op: 'user.reset.consume', resource: 'user', resourceId: userId, requestId });
      return { ok: true };
    });
  }

  /* ---------------- MFA (TOTP + recovery codes) ---------------- */
  _mfaKeys() {
    const key = parseKey(envGet('MFA_KEY'));
    const id = Number(envGet('MFA_KEY_ID') || 1);
    return key ? { [id]: key } : {};
  }

  async enrollMfa({ userId, email }) {
    const keys = this._mfaKeys();
    if (!keys[Number(envGet('MFA_KEY_ID') || 1)]) throw err('ENOKEY', 'RANKMADAR_MFA_KEY is not configured');
    const secret = newTotpSecret();
    const blob = encryptSecret(secret, keys[Number(envGet('MFA_KEY_ID') || 1)], Number(envGet('MFA_KEY_ID') || 1));
    await this.tx(async (c) => {
      await c.query('UPDATE users SET totp_secret = $1, totp_enabled = false, totp_step = NULL WHERE id = $2', [blob, userId]);
      await this._audit(c, { actorId: userId, op: 'mfa.enroll', resource: 'user', resourceId: userId });
    });
    return { secret, uri: provisioningUri({ secret, email }) };
  }

  async confirmMfa({ userId, code }) {
    const r = await this.q('SELECT totp_secret, totp_enabled FROM users WHERE id = $1', [userId]);
    const u = r.rows[0];
    if (!u || !u.totp_secret) throw err('ENOMFA', 'no pending enrollment');
    const secret = decryptSecret(u.totp_secret, this._mfaKeys());
    const step = verifyTotp(secret, code);
    if (step === null) throw err('EBADTOTP', 'code rejected');
    const codes = newRecoveryCodes(10);
    await this.tx(async (c) => {
      await c.query('UPDATE users SET totp_enabled = true, totp_step = $1, mfa_enabled_at = now() WHERE id = $2', [step, userId]);
      await c.query('DELETE FROM recovery_codes WHERE user_id = $1', [userId]);
      for (const code2 of codes) {
        await c.query('INSERT INTO recovery_codes (id, user_id, code_hash) VALUES ($1,$2,$3)', [shortId('rc_'), userId, hashRecovery(code2)]);
      }
      await c.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
      await this._audit(c, { actorId: userId, op: 'mfa.enable', resource: 'user', resourceId: userId });
    });
    return { enabled: true, recoveryCodes: codes };   // shown exactly once
  }

  async verifyMfa({ challenge, code, ip = '', ua = '', requestId = null }) {
    return this.tx(async (c) => {
      // Resolve the owner without locking; the challenge is consumed (and the
      // single-use check enforced) only after the user row lock is held below.
      const ch = await c.query('SELECT user_id FROM mfa_challenges WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()', [sha(challenge)]);
      if (!ch.rows.length) throw err('ECHALLENGE', 'challenge invalid or expired');
      const userId = ch.rows[0].user_id;
      // LOCK ORDER: users row first, mfa_challenges rows second. Taking the
      // challenge row first and the user row second (the naive order) lets two
      // concurrent verifications for the same user deadlock on 40P01 — one holds
      // its challenge row and waits for the user row while the other holds the
      // user row (totp advance) and waits for that challenge row (step 5).
      const r = await c.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [userId]);
      const u = r.rows[0];
      if (!u || u.status !== 'active') throw err('EBADCREDENTIALS', 'account unavailable');
      const secret = decryptSecret(u.totp_secret, this._mfaKeys());
      const totpStep = verifyTotp(secret, code);
      if (totpStep === null) throw err('EBADTOTP', 'code rejected');
      // Atomic replay check, serialised by the user lock: only ONE transaction
      // can advance totp_step to this value, so a replay loses here (400).
      const adv = await c.query(
        'UPDATE users SET totp_step = $1 WHERE id = $2 AND (totp_step IS NULL OR totp_step < $1) RETURNING id',
        [totpStep, userId]);
      if (!adv.rows.length) throw err('EBADTOTP', 'code already used');
      const used = await c.query(`UPDATE mfa_challenges SET used_at = now(), attempts = attempts + 1
                                   WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
                                   RETURNING id`, [sha(challenge)]);
      if (!used.rows.length) throw err('ECHALLENGE', 'challenge invalid or expired');
      await c.query('UPDATE mfa_challenges SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [userId]);
      return this._issueSession(c, u, { ip, ua, requestId });
    });
  }

  async consumeRecovery({ challenge, code, ip = '', ua = '', requestId = null }) {
    const hash = hashRecovery(code);
    return this.tx(async (c) => {
      const ch = await c.query('SELECT user_id FROM mfa_challenges WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()', [sha(challenge)]);
      if (!ch.rows.length) throw err('ECHALLENGE', 'challenge invalid or expired');
      const userId = ch.rows[0].user_id;
      const used = await c.query(`UPDATE recovery_codes SET used_at = now()
                                    WHERE code_hash = $1 AND user_id = $2 AND used_at IS NULL
                                    RETURNING id`, [hash, userId]);
      if (!used.rows.length) throw err('EBADRECOVERY', 'recovery code invalid or already used');
      await c.query('UPDATE mfa_challenges SET used_at = now() WHERE token_hash = $1', [sha(challenge)]);
      const r = await c.query('SELECT * FROM users WHERE id = $1', [userId]);
      await this._audit(c, { actorId: userId, op: 'mfa.recovery.used', resource: 'user', resourceId: userId, requestId });
      return this._issueSession(c, r.rows[0], { ip, ua, requestId });
    });
  }

  async disableMfa({ userId, password }) {
    const u = await this.userById(userId);
    if (!u || !u.passwordHash || !verifyPassword(password, u.passwordHash)) throw err('EBADCREDENTIALS', 'password wrong');
    await this.tx(async (c) => {
      await c.query('UPDATE users SET totp_enabled = false, totp_secret = NULL, totp_step = NULL WHERE id = $1', [userId]);
      await c.query('DELETE FROM recovery_codes WHERE user_id = $1', [userId]);
      await c.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
      await this._audit(c, { actorId: userId, op: 'mfa.disable', resource: 'user', resourceId: userId });
    });
    return { enabled: false };
  }

  async _issueSession(c, u, { ip = '', ua = '', requestId = null } = {}) {
    const token = newToken(), sid = shortId('ses_'), csrf = newToken(18);
    const idle = new Date(Date.now() + this.settings.sessionIdleMinutes * 60000).toISOString();
    const abs = new Date(Date.now() + this.settings.sessionAbsoluteHours * 3600000).toISOString();
    await c.query('INSERT INTO sessions (id, user_id, token_hash, csrf, idle_expires_at, absolute_expires_at, ip, user_agent) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [sid, u.id, sha(token), csrf, idle, abs, ip, ua]);
    await this._audit(c, { actorId: u.id, op: 'auth.login', resource: 'session', resourceId: sid, requestId });
    return { user: mapUser(u), session: { id: sid, token, csrf, idleExpiresAt: idle, absoluteExpiresAt: abs } };
  }

  async listOrgs({ orgIds = null } = {}) {
    const sql = 'SELECT id, name, created_at FROM organizations ORDER BY created_at';
    const r = orgIds && orgIds.length
      ? await this.withTenant(orgIds, (c) => c.query('SELECT id, name, created_at FROM organizations WHERE id = ANY($1::text[]) ORDER BY created_at', [orgIds]))
      : await this.q(sql);
    return r.rows.map((o) => ({ id: o.id, name: o.name, createdAt: o.created_at }));
  }

  async listUsers({ orgIds = null } = {}) {
    const sql = `SELECT DISTINCT u.id, u.email, u.name, u.status, u.created_at
                   FROM users u JOIN memberships m ON m.user_id = u.id
                  WHERE m.org_id = ANY($1::text[]) ORDER BY u.email`;
    const r = orgIds && orgIds.length
      ? await this.withTenant(orgIds, (c) => c.query(sql, [orgIds]))
      : await this.q(`SELECT DISTINCT u.id, u.email, u.name, u.status, u.created_at FROM users u ORDER BY u.email`);
    const rows = [];
    for (const u of r.rows) rows.push({ id: u.id, email: u.email, name: u.name, status: u.status, memberships: await this.membershipsOf(u.id) });
    return rows;
  }
}

function mapUser(u) {
  return { id: u.id, email: u.email, name: u.name, status: u.status, createdAt: u.created_at, lastLoginAt: u.last_login_at, totpEnabled: !!u.totp_enabled, passwordHash: u.password_hash, failedCount: u.failed_count || 0, lockedUntil: u.locked_until || null };
}
function err(code, message) { const e = new Error(message); e.code = code; return e; }

export async function openSqlIdentity(connectionString, opts = {}) {
  const r = new SqlIdentityRepository(Object.assign({ connectionString }, opts));
  await r.health();
  await r.checkBootstrapped();
  return r;
}

export default SqlIdentityRepository;
