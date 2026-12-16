/**
 * Identity store: organizations, websites, users, memberships, sessions,
 * API keys, invitations, password resets and the audit log.
 *
 * One JSON file, atomic writes, all mutations serialized in-process. It is the
 * reference implementation of the repository contract; the PostgreSQL adapter
 * (packages/rankmadar-store/src/postgres-store.mjs) mirrors the same operations.
 */
import fs from 'node:fs';
import path from 'node:path';
import { hashPassword, verifyPassword, checkPasswordPolicy, needsRehash } from './password.mjs';
import { newToken, hashToken, safeEqual, shortId, newApiKey, parseApiKey, TTL } from './tokens.mjs';
import { authorize, permissionsFor, ROLES } from './permissions.mjs';
import { IDENTITY_JSON, IDENTITY_JSON_LEGACY } from '@rankmadar/brand';

const now = () => new Date().toISOString();
const sha = (s) => hashToken(String(s));
const SCHEMA = 1;

export class IdentityStore {
  constructor({ dir }) {
    this.dir = path.resolve(dir);
    this.file = path.join(this.dir, IDENTITY_JSON);
    this.state = null;
    this.settings = {
      sessionIdleMinutes: 60,
      sessionAbsoluteHours: 12,
      loginMaxAttempts: 5,
      lockMinutes: 15,
      allowPublicRegistration: false,
    };
  }

  static async open(opts) { const s = new IdentityStore(opts); await s.load(); return s; }

  async load() {
    if (this.state) return this;
    // Canonical file name first; an install created before the rename is read from the old name
    // and re-saved under the new one on the next mutation.
    const source = fs.existsSync(this.file) ? this.file
      : (fs.existsSync(this.legacyFile()) ? this.legacyFile() : null);
    if (source) {
      this.state = JSON.parse(fs.readFileSync(source, 'utf8'));
      this.readFrom = source;
      this.settings = Object.assign(this.settings, this.state.settings || {});
    } else {
      fs.mkdirSync(this.dir, { recursive: true });
      this.state = { schemaVersion: SCHEMA, orgs: [], websites: [], users: [], memberships: [], sessions: [], apiKeys: [], invites: [], resets: [], audit: [], settings: this.settings };
    }
    return this;
  }

  /** The pre-rename file name, in the same directory. */
  legacyFile() { return path.join(this.dir, IDENTITY_JSON_LEGACY); }

  /** Persist the whole identity document. Overridden by the PostgreSQL adapter. */
  async persist() {
    const tmp = this.file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2));
    fs.renameSync(tmp, this.file);
  }

  /* ---------------- audit (hash-chained, append-only) ---------------- */
  audit(entry) {
    const prev = this.state.audit[this.state.audit.length - 1];
    const seq = prev ? prev.seq + 1 : 1;
    const body = {
      seq, at: now(),
      actorId: entry.actorId || null,
      actorType: entry.actorType || 'system',
      orgId: entry.orgId || null,
      websiteId: entry.websiteId || null,
      resource: entry.resource || null,
      resourceId: entry.resourceId || null,
      op: entry.op,
      result: entry.result || 'ok',
      requestId: entry.requestId || null,
      details: entry.details || null,
      prevHash: prev ? prev.hash : 'GENESIS',
    };
    body.hash = sha(JSON.stringify(body));
    this.state.audit.push(body);
    return body;
  }

  verifyAuditChain() {
    let prev = 'GENESIS';
    for (const e of this.state.audit) {
      const copy = Object.assign({}, e); delete copy.hash;
      copy.prevHash = prev;
      if (sha(JSON.stringify(copy)) !== e.hash) return { ok: false, seq: e.seq };
      prev = e.hash;
    }
    return { ok: true, length: this.state.audit.length };
  }

  /** Liveness of the identity store (directory writable, state loaded). */
  async health() {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.accessSync(this.dir, fs.constants.W_OK);
      return { ok: true, kind: 'json', users: this.state.users.length, sessions: this.state.sessions.length };
    } catch (e) {
      return { ok: false, kind: 'json', error: e.code || e.message };
    }
  }

  /* ---------------- bootstrap & orgs ---------------- */
  get bootstrapped() { return this.state.users.some((u) => u.status !== 'deleted'); }

  /** First run only. No default credentials: the caller supplies them once. */
  async bootstrap({ email, password, name = '', orgName, website = null, requestId = null }) {
    if (this.bootstrapped) { const e = new Error('ALREADY_BOOTSTRAPPED'); e.code = 'EALREADY'; throw e; }
    const pol = checkPasswordPolicy(password, { email });
    if (!pol.ok) { const e = new Error('WEAK_PASSWORD: ' + pol.errors.join('، ')); e.code = 'EWEAK'; throw e; }
    if (!orgName) { const e = new Error('ORG_REQUIRED'); e.code = 'EVALID'; throw e; }

    const org = { id: shortId('org_'), name: orgName, createdAt: now() };
    this.state.orgs.push(org);
    let site = null;
    if (website && website.name) {
      site = { id: shortId('web_'), orgId: org.id, name: website.name, baseUrl: website.baseUrl || '', root: website.root || '', createdAt: now() };
      this.state.websites.push(site);
    }
    const user = {
      id: shortId('usr_'), email: String(email).toLowerCase().trim(), name, passwordHash: hashPassword(password),
      status: 'active', createdAt: now(), lastLoginAt: null, failed: 0, lockedUntil: null, totp: null, totpEnabled: false,
    };
    this.state.users.push(user);
    this.state.memberships.push({ id: shortId('mem_'), userId: user.id, orgId: org.id, websiteId: null, role: 'platform_owner', createdAt: now() });
    if (site) this.state.memberships.push({ id: shortId('mem_'), userId: user.id, orgId: org.id, websiteId: site.id, role: 'website_admin', createdAt: now() });
    this.audit({ actorId: user.id, actorType: 'user', orgId: org.id, op: 'bootstrap', resource: 'user', resourceId: user.id, requestId });
    await this.persist();
    return { org, site, user: publicUser(user) };
  }

  async createOrg({ name, actorId }) {
    const org = { id: shortId('org_'), name, createdAt: now() };
    this.state.orgs.push(org);
    this.audit({ actorId, actorType: 'user', orgId: org.id, op: 'org.create', resource: 'org', resourceId: org.id });
    await this.persist();
    return org;
  }

  async createWebsite({ orgId, name, baseUrl = '', root = '', actorId }) {
    if (!this.state.orgs.find((o) => o.id === orgId)) throw err('EORG', 'org not found');
    const site = { id: shortId('web_'), orgId, name, baseUrl, root, createdAt: now() };
    this.state.websites.push(site);
    // the creator gets admin on this website only
    this.state.memberships.push({ id: shortId('mem_'), userId: actorId, orgId, websiteId: site.id, role: 'website_admin', createdAt: now() });
    this.audit({ actorId, actorType: 'user', orgId, websiteId: site.id, op: 'website.create', resource: 'website', resourceId: site.id });
    await this.persist();
    return site;
  }

  /* ---------------- users ---------------- */
  userByEmail(email) { return this.state.users.find((u) => u.email === String(email).toLowerCase().trim()) || null; }
  userById(id) { return this.state.users.find((u) => u.id === id) || null; }

  async createUser({ email, password = null, name = '', status = 'active', actorId, orgId, websiteId = null, role = 'viewer', requestId = null }) {
    if (this.userByEmail(email)) throw err('EDUPLICATE', 'email exists');
    if (password) { const p = checkPasswordPolicy(password, { email }); if (!p.ok) throw err('EWEAK', p.errors.join('، ')); }
    const user = {
      id: shortId('usr_'), email: String(email).toLowerCase().trim(), name,
      passwordHash: password ? hashPassword(password) : null,
      status, createdAt: now(), lastLoginAt: null, failed: 0, lockedUntil: null, totp: null, totpEnabled: false,
    };
    this.state.users.push(user);
    if (orgId) this.state.memberships.push({ id: shortId('mem_'), userId: user.id, orgId, websiteId, role, createdAt: now() });
    this.audit({ actorId, actorType: 'user', orgId, websiteId, op: 'user.create', resource: 'user', resourceId: user.id, details: { role }, requestId });
    await this.persist();
    return publicUser(user);
  }

  async invite({ email, orgId, websiteId = null, role = 'content_editor', actorId, requestId = null }) {
    if (this.userByEmail(email)) throw err('EDUPLICATE', 'email exists');
    const token = newToken();
    this.state.invites.push({ id: shortId('inv_'), email: String(email).toLowerCase(), orgId, websiteId, role, tokenHash: sha(token), createdAt: now(), expiresAt: new Date(Date.now() + TTL.inviteMs).toISOString(), usedAt: null });
    this.audit({ actorId, actorType: 'user', orgId, websiteId, op: 'user.invite', resource: 'invite', details: { email, role }, requestId });
    await this.persist();
    return { token };
  }

  async acceptInvite({ token, password, name = '' }) {
    const h = sha(token);
    const inv = this.state.invites.find((i) => safeEqual(i.tokenHash, h) && !i.usedAt);
    if (!inv) throw err('EINVITE', 'invite invalid or used');
    if (new Date(inv.expiresAt) < new Date()) throw err('EEXPIRED', 'invite expired');
    const pol = checkPasswordPolicy(password, { email: inv.email });
    if (!pol.ok) throw err('EWEAK', pol.errors.join('، '));
    inv.usedAt = now();
    return this.createUser({ email: inv.email, password, name, actorId: null, orgId: inv.orgId, websiteId: inv.websiteId, role: inv.role, requestId: null });
  }

  async setStatus({ userId, status, actorId }) {
    const u = this.userById(userId);
    if (!u) throw err('ENOTFOUND', 'user');
    u.status = status;
    if (status !== 'active') await this.revokeAllSessions(userId, actorId, 'status:' + status);
    this.audit({ actorId, actorType: 'user', op: 'user.status', resource: 'user', resourceId: userId, details: { status } });
    await this.persist();
    return publicUser(u);
  }

  async setPassword({ userId, password, actorId, requestId = null }) {
    const u = this.userById(userId);
    const pol = checkPasswordPolicy(password, { email: u && u.email });
    if (!u) throw err('ENOTFOUND', 'user');
    if (!pol.ok) throw err('EWEAK', pol.errors.join('، '));
    u.passwordHash = hashPassword(password);
    this.audit({ actorId, actorType: 'user', op: 'user.password', resource: 'user', resourceId: userId, requestId });
    await this.persist();
  }

  async changePassword({ userId, current, next, actorId }) {
    const u = this.userById(userId);
    if (!u) throw err('ENOTFOUND', 'user');
    if (!verifyPassword(current, u.passwordHash || '')) throw err('EBADCREDENTIALS', 'current password wrong');
    await this.setPassword({ userId, password: next, actorId });
  }

  async requestPasswordReset({ email }) {
    const u = this.userByEmail(email);
    // Always behave the same, whether or not the account exists (no user enumeration).
    if (!u) return { sent: true };
    const token = newToken();
    this.state.resets.push({ id: shortId('rst_'), userId: u.id, tokenHash: sha(token), createdAt: now(), expiresAt: new Date(Date.now() + TTL.resetMs).toISOString(), usedAt: null });
    this.audit({ actorId: null, actorType: 'system', op: 'user.reset.request', resource: 'user', resourceId: u.id });
    await this.persist();
    return { sent: true, token };   // caller decides how to deliver it; never logged
  }

  async consumeReset({ token, password, requestId = null }) {
    const h = sha(token);
    const r = this.state.resets.find((x) => safeEqual(x.tokenHash, h) && !x.usedAt);
    if (!r) throw err('ERESET', 'reset token invalid or used');
    if (new Date(r.expiresAt) < new Date()) throw err('EEXPIRED', 'reset token expired');
    r.usedAt = now();
    await this.setPassword({ userId: r.userId, password, actorId: null, requestId });
    await this.revokeAllSessions(r.userId, null, 'password-reset');
    return { ok: true };
  }

  membershipsOf(userId, websiteId = null) {
    return this.state.memberships.filter((m) => m.userId === userId && (!websiteId || !m.websiteId || m.websiteId === websiteId));
  }

  async addMembership({ userId, orgId, websiteId = null, role, actorId }) {
    if (!ROLES[role]) throw err('EROLE', 'unknown role');
    if (!this.userById(userId)) throw err('ENOTFOUND', 'user');
    if (!this.state.orgs.find((o) => o.id === orgId)) throw err('EORG', 'org not found');
    const m = { id: shortId('mem_'), userId, orgId, websiteId, role, createdAt: now() };
    this.state.memberships.push(m);
    this.audit({ actorId, actorType: 'user', orgId, websiteId, op: 'membership.add', resource: 'user', resourceId: userId, details: { role } });
    await this.persist();
    return m;
  }

  /* ---------------- authentication ---------------- */
  async login({ email, password, ip = '', ua = '', requestId = null }) {
    const u = this.userByEmail(email);
    const fail = async (why) => {
      this.audit({ actorId: u ? u.id : null, actorType: 'user', op: 'auth.login', resource: 'session', result: 'fail:' + why, requestId });
      await this.persist();
      throw err('EBADCREDENTIALS', 'بيانات الدخول غير صحيحة');
    };
    if (!u) { await fail('unknown'); }
    if (u.status !== 'active') await fail('status:' + u.status);
    if (u.lockedUntil && new Date(u.lockedUntil) > new Date()) await fail('locked');

    if (!u.passwordHash || !verifyPassword(password, u.passwordHash)) {
      u.failed = (u.failed || 0) + 1;
      if (u.failed >= this.settings.loginMaxAttempts) {
        u.lockedUntil = new Date(Date.now() + this.settings.lockMinutes * 60000).toISOString();
        u.failed = 0;
      }
      await fail('password');
    }
    u.failed = 0; u.lockedUntil = null; u.lastLoginAt = now();
    if (needsRehash(u.passwordHash)) u.passwordHash = hashPassword(password);

    const session = this._newSession(u, { ip, ua });
    this.audit({ actorId: u.id, actorType: 'user', op: 'auth.login', resource: 'session', resourceId: session.id, result: 'ok', requestId });
    await this.persist();
    return { user: publicUser(u), session };
  }

  _newSession(user, { ip, ua }) {
    const token = newToken();
    const s = {
      id: shortId('ses_'), userId: user.id, tokenHash: sha(token),
      csrf: newToken(18),
      createdAt: now(), lastSeenAt: now(),
      idleExpiresAt: new Date(Date.now() + this.settings.sessionIdleMinutes * 60000).toISOString(),
      absoluteExpiresAt: new Date(Date.now() + this.settings.sessionAbsoluteHours * 3600000).toISOString(),
      ip, ua, revokedAt: null,
    };
    this.state.sessions.push(s);
    return { ...publicSession(s), token };
  }

  /** Validate a session token; slides the idle window; returns user + memberships. */
  validateSession(token, { requestId = null } = {}) {
    if (!token) return null;
    const h = sha(token);
    const s = this.state.sessions.find((x) => safeEqual(x.tokenHash, h) && !x.revokedAt);
    if (!s) return null;
    const t = new Date();
    if (t > new Date(s.absoluteExpiresAt) || t > new Date(s.idleExpiresAt)) return null;
    const u = this.userById(s.userId);
    if (!u || u.status !== 'active') return null;
    s.lastSeenAt = t.toISOString();
    s.idleExpiresAt = new Date(t.getTime() + this.settings.sessionIdleMinutes * 60000).toISOString();
    return { session: publicSession(s), user: publicUser(u), memberships: this.membershipsOf(u.id) };
  }

  async logout({ token, actorId }) {
    const h = sha(token || '');
    const s = this.state.sessions.find((x) => safeEqual(x.tokenHash, h));
    if (s && !s.revokedAt) { s.revokedAt = now(); this.audit({ actorId, actorType: 'user', op: 'auth.logout', resource: 'session', resourceId: s.id }); await this.persist(); }
    return { ok: true };
  }

  async revokeAllSessions(userId, actorId = null, reason = 'logout-all') {
    let n = 0;
    for (const s of this.state.sessions) {
      if (s.userId === userId && !s.revokedAt) { s.revokedAt = now(); n++; }
    }
    if (n) this.audit({ actorId, actorType: 'user', op: 'auth.logout_all', resource: 'user', resourceId: userId, details: { reason, count: n } });
    return n;
  }

  listSessions(userId) {
    return this.state.sessions.filter((s) => s.userId === userId && !s.revokedAt).map(publicSession);
  }

  /* ---------------- API keys ---------------- */
  async createApiKey({ orgId, websiteId = null, name, permissions = ['metadata.read'], expiresInMs = TTL.apiKeyDefaultMs, actorId, ipAllow = [], rateLimitPerMinute = 120, requestId = null }) {
    if (!permissions.length) throw err('EPERM', 'permissions required');
    const k = newApiKey();
    const rec = {
      id: k.id, orgId, websiteId, name, prefix: k.prefix, hash: sha(k.secret), permissions: permissions.slice(),
      createdAt: now(), expiresAt: new Date(Date.now() + expiresInMs).toISOString(), lastUsedAt: null,
      revokedAt: null, ipAllow: ipAllow.slice(), rateLimitPerMinute,
    };
    this.state.apiKeys.push(rec);
    this.audit({ actorId, actorType: 'user', orgId, websiteId, op: 'apikey.create', resource: 'apiKey', resourceId: k.id, details: { name, permissions }, requestId });
    await this.persist();
    return { id: k.id, plaintext: k.plaintext, prefix: k.prefix, expiresAt: rec.expiresAt };   // shown once
  }

  verifyApiKey(plaintext, { ip = '' } = {}) {
    const p = parseApiKey(plaintext);
    if (!p) return null;
    const rec = this.state.apiKeys.find((k) => k.id === p.id);
    if (!rec || rec.revokedAt) return null;
    if (new Date(rec.expiresAt) < new Date()) return null;
    if (rec.ipAllow.length && !rec.ipAllow.includes(ip)) return null;
    if (!safeEqual(rec.hash, sha(p.secret))) return null;
    rec.lastUsedAt = now();
    return { key: { id: rec.id, orgId: rec.orgId, websiteId: rec.websiteId, permissions: rec.permissions, name: rec.name, rateLimitPerMinute: rec.rateLimitPerMinute } };
  }

  async revokeApiKey({ id, actorId, requestId = null }) {
    const k = this.state.apiKeys.find((x) => x.id === id);
    if (!k) throw err('ENOTFOUND', 'api key');
    k.revokedAt = now();
    this.audit({ actorId, actorType: 'user', orgId: k.orgId, websiteId: k.websiteId, op: 'apikey.revoke', resource: 'apiKey', resourceId: id, requestId });
    await this.persist();
    return { ok: true };
  }

  async rotateApiKey({ id, actorId }) {
    const k = this.state.apiKeys.find((x) => x.id === id);
    if (!k) throw err('ENOTFOUND', 'api key');
    const secret = newApiKey().secret;
    k.hash = sha(secret);
    k.createdAt = now();
    k.revokedAt = null;
    this.audit({ actorId, actorType: 'user', orgId: k.orgId, websiteId: k.websiteId, op: 'apikey.rotate', resource: 'apiKey', resourceId: id });
    await this.persist();
    return { id: k.id, plaintext: 'ysty_' + k.id + '_' + secret };
  }

  /* ---------------- authorization helpers ---------------- */
  /** Effective permission check for a user against a website (or org). */
  assertPermission({ userId, websiteId, permission }) {
    const memberships = this.membershipsOf(userId);
    const res = authorize({ memberships, websiteId, permission });
    if (!res.ok) throw err('EFORBIDDEN', 'forbidden: ' + permission);
    return res;
  }

  /** Websites a user may read (platform owner: all in their orgs). */
  websitesFor(userId) {
    const ms = this.membershipsOf(userId);
    const ids = new Set(ms.filter((m) => m.websiteId).map((m) => m.websiteId));
    const orgIds = new Set(ms.filter((m) => !m.websiteId && ROLES[m.role]?.permissions.includes('website.read')).map((m) => m.orgId));
    return this.state.websites.filter((w) => ids.has(w.id) || orgIds.has(w.orgId));
  }

  permissionsFor(userId, websiteId = null) { return permissionsFor(this.membershipsOf(userId), websiteId); }

  /* read helpers shared with the normalized SQL repository (same shapes) */
  getWebsite(id) { return this.state.websites.find((w) => w.id === id) || null; }

  async listOrgs({ orgIds = null } = {}) {
    return this.state.orgs.filter((o) => !orgIds || orgIds.includes(o.id));
  }

  async listUsers({ orgIds = null } = {}) {
    return this.state.users.map((u) => ({
      id: u.id, email: u.email, name: u.name, status: u.status,
      memberships: this.membershipsOf(u.id).filter((m) => !orgIds || orgIds.includes(m.orgId)),
    })).filter((u) => u.memberships.length > 0 || !orgIds);
  }

  async listApiKeys({ orgIds = null } = {}) {
    return this.state.apiKeys.filter((k) => !orgIds || orgIds.includes(k.orgId));
  }

  async listAudit({ orgIds = null, limit = 100 } = {}) {
    return this.state.audit
      .filter((e) => !orgIds || !e.orgId || orgIds.includes(e.orgId))
      .slice(-limit)
      .reverse()
      .map((e, i) => ({ seq: this.state.audit.length - i, ...e }));
  }
}

export const publicUser = (u) => ({
  id: u.id, email: u.email, name: u.name, status: u.status,
  createdAt: u.createdAt, lastLoginAt: u.lastLoginAt, totpEnabled: !!u.totpEnabled,
});
export const publicSession = (s) => ({
  id: s.id, userId: s.userId, createdAt: s.createdAt, lastSeenAt: s.lastSeenAt,
  idleExpiresAt: s.idleExpiresAt, absoluteExpiresAt: s.absoluteExpiresAt, ip: s.ip, ua: s.ua, csrf: s.csrf,
});

function err(code, message) { const e = new Error(message); e.code = code; return e; }

export default IdentityStore;
