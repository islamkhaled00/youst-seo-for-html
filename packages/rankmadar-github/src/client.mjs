/**
 * The only place that talks to GitHub.
 *
 * Everything an operation needs goes through `GithubClient.request()`:
 *   • App JWT for /app/* endpoints, installation token for everything else;
 *   • installation tokens cached in memory keyed by installation id, with expiry
 *     (never persisted, never logged, never returned to a browser);
 *   • one refresh-and-retry on 401 — a second 401 fails loudly (EAUTH);
 *   • bounded retry with backoff on rate limiting (429 / exhausted 403), never a loop.
 *
 * The transport is injectable so the whole integration is testable with no network:
 *   transport({ method, url, headers, body }) -> { status, headers, json, text }
 * `json` is already parsed; `headers` is a lowercased plain object.
 */
import { createAppJwt } from './app-auth.mjs';
import { GITHUB_API_BASE } from './config.mjs';

const NONE = Object.freeze({});

/** Real fetch transport. Kept tiny: no retries here, the client owns policy. */
export function fetchTransport({ method, url, headers, body, signal }) {
  return fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  }).then(async (res) => {
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    const h = {};
    res.headers.forEach((v, k) => { h[k.toLowerCase()] = v; });
    return { status: res.status, headers: h, json, text };
  });
}

export const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

const fail = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });

/**
 * A cache of installation tokens, keyed by installation id.
 *
 * GitHub issues installation tokens that live for one hour. We keep them in memory for
 * at most `expires - 60s` so a token that is about to expire is never used on a request
 * that could then fail mid-workflow.
 */
export class InstallationTokenCache {
  constructor({ clock = () => Date.now(), safetyMs = 60_000 } = {}) {
    this.clock = clock;
    this.safetyMs = safetyMs;
    this.entries = new Map();          // installationId -> { token, expiresAt, permissions, repositorySelection }
    this.refreshes = 0;                // observable for tests: proves a cache hit vs a refresh
  }

  get(installationId) {
    const e = this.entries.get(String(installationId));
    if (!e) return null;
    if (e.expiresAt - this.safetyMs <= this.clock()) { this.entries.delete(String(installationId)); return null; }
    return e;
  }

  set(installationId, entry) { this.entries.set(String(installationId), entry); return entry; }

  invalidate(installationId) { this.entries.delete(String(installationId)); }

  clear() { this.entries.clear(); }

  /** Never let an entry reach a JSON response: this is what callers may see. */
  describe(installationId) {
    const e = this.get(installationId);
    return e ? { expiresAt: new Date(e.expiresAt).toISOString(), permissions: e.permissions || {}, repositorySelection: e.repositorySelection || null } : null;
  }
}

export class GithubClient {
  /**
   * @param {object} o
   * @param {AppAuthenticator|{authorization:Function}} o.appAuth
   * @param {Function} [o.transport]     injectable HTTP transport (tests)
   * @param {Function} [o.sleep]         injectable sleep (tests: no real waiting)
   * @param {Function} [o.clock]         epoch ms
   * @param {string}   [o.baseUrl]
   * @param {number}   [o.maxAttempts]   total attempts for a rate-limited request (default 3)
   * @param {number}   [o.maxBackoffMs]  cap for any single wait (default 60s)
   * @param {object}   [o.logger]        safe logger (tokens are redacted even here)
   */
  constructor({
    appAuth, transport = fetchTransport, sleep = defaultSleep, clock = () => Date.now(),
    baseUrl = GITHUB_API_BASE, maxAttempts = 3, maxBackoffMs = 60_000, logger = null,
    tokens = null,
  } = {}) {
    if (!appAuth) throw fail('EConfig', 'appAuth is required');
    this.appAuth = appAuth;
    this.transport = transport;
    this.sleep = sleep;
    this.clock = clock;
    this.baseUrl = String(baseUrl).replace(/\/+$/, '');
    this.maxAttempts = Math.max(1, Number(maxAttempts) || 3);
    this.maxBackoffMs = Number(maxBackoffMs) || 60_000;
    this.logger = logger;
    this.tokens = tokens || new InstallationTokenCache({ clock });
    this.calls = [];                 // observable request log: {method, path, auth, status}
  }

  /* ------------------------------------------------------------ tokens ---- */

  /**
   * Exchange the App JWT for an installation token (cached).
   * @returns {{token:string, expiresAt:number, permissions:object, repositorySelection:string, cached:boolean}}
   */
  async installationToken(installationId, { force = false } = {}) {
    const id = String(installationId);
    if (!force) {
      const hit = this.tokens.get(id);
      if (hit) return { ...hit, cached: true };
    }
    // App-level requests go through the same policy (bounded rate-limit retry) but never
    // through the installation-401 path, because there is no installation token yet.
    const res = await this.request('POST', '/app/installations/' + id + '/access_tokens', { auth: 'app' });
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      this.tokens.invalidate(id);
      throw fail('ERevoked', 'installation ' + id + ' cannot be used (HTTP ' + res.status + ')', { status: res.status });
    }
    if (res.status >= 300 || !res.json || !res.json.token) {
      throw fail('EAUTH', 'installation token request failed (HTTP ' + res.status + ')', { status: res.status });
    }
    // expires_at is ISO-8601 from GitHub; treat a missing value as "one hour".
    const expiresAt = res.json.expires_at ? Date.parse(res.json.expires_at) : this.clock() + 3600_000;
    this.tokens.refreshes++;
    return { ...this.tokens.set(id, {
      token: res.json.token,
      expiresAt: Number.isFinite(expiresAt) ? expiresAt : this.clock() + 3600_000,
      permissions: res.json.permissions || {},
      repositorySelection: res.json.repository_selection || null,
    }), cached: false };
  }

  /* ---------------------------------------------------------- requests ---- */

  /**
   * One HTTP request with auth, one token refresh on 401, bounded rate-limit retry.
   */
  async request(method, path, { body, auth = 'installation', installationId = null, headers = {}, accept = 'application/vnd.github+json' } = {}) {
    let refreshed = false;
    let attempt = 0;

    // eslint-disable-next-line no-constant-condition
    while (true) {
      attempt++;
      const h = { accept, 'user-agent': 'rankmadar-github-app', 'x-github-api-version': '2022-11-28', ...headers };
      if (body !== undefined) h['content-type'] = 'application/json';
      let tokenInfo = null;

      if (auth === 'app') {
        h.authorization = this.appAuth.authorization();
      } else if (auth === 'installation') {
        if (!installationId) throw fail('EConfig', 'installationId is required for an installation request');
        tokenInfo = await this.installationToken(installationId);
        h.authorization = 'Bearer ' + tokenInfo.token;
      } else if (auth === 'none') {
        /* anonymous: only used for public reads, never for writes */
      }

      const res = await this.transport({ method, url: this.baseUrl + path, headers: h, body });
      this.calls.push({ method, path, auth, status: res.status });

      // 401 on an installation token: the token was revoked or expired early. Refresh ONCE.
      if (res.status === 401 && auth === 'installation' && !refreshed) {
        refreshed = true;
        this.tokens.invalidate(String(installationId));
        continue;
      }
      if (res.status === 401 && auth === 'installation') {
        this.tokens.invalidate(String(installationId));
        throw fail('EAUTH', 'installation token rejected after one refresh — refusing to loop', { status: 401 });
      }

      // Rate limiting: retry with backoff, bounded. `403` + remaining 0 is GitHub's
      // "secondary rate limit" as well as the primary one, so both are handled.
      if (this._isRateLimited(res) && attempt < this.maxAttempts) {
        const wait = this._backoffMs(res, attempt);
        if (this.logger) this.logger.warn('rate limited on ' + method + ' ' + path + ' — waiting ' + wait + 'ms (attempt ' + attempt + '/' + this.maxAttempts + ')');
        await this.sleep(wait);
        continue;
      }
      if (this._isRateLimited(res)) {
        throw fail('ERateLimit', 'GitHub rate limit persisted after ' + attempt + ' attempts', {
          status: res.status,
          retryAfterSec: this._retryAfterSec(res),
        });
      }

      return res;
    }
  }

  _isRateLimited(res) {
    if (res.status === 429) return true;
    if (res.status !== 403) return false;
    const h = res.headers || NONE;
    return h['x-ratelimit-remaining'] === '0' || !!h['retry-after'];
  }

  _retryAfterSec(res) {
    const h = res.headers || NONE;
    const retryAfter = Number(h['retry-after']);
    if (Number.isFinite(retryAfter) && retryAfter >= 0) return retryAfter;
    const reset = Number(h['x-ratelimit-reset']);
    if (Number.isFinite(reset)) return Math.max(0, Math.ceil(reset - this.clock() / 1000));
    return null;
  }

  _backoffMs(res, attempt) {
    const sec = this._retryAfterSec(res);
    if (sec != null) return Math.min(this.maxBackoffMs, Math.max(0, sec) * 1000);
    return Math.min(this.maxBackoffMs, 500 * 2 ** (attempt - 1));    // 500ms, 1s, 2s …
  }

  /* --------------------------------------------------------- endpoints ---- */

  /** App-level installation list (all installations of this App). */
  async listInstallations() {
    const res = await this.request('GET', '/app/installations', { auth: 'app' });
    return { status: res.status, rows: Array.isArray(res.json) ? res.json : [] };
  }

  /** Live view of what an installation granted — never a cached list. */
  async listInstallationRepositories(installationId) {
    const rows = [];
    let page = 1;
    for (; page <= 20; page++) {
      const res = await this.request('GET', '/installation/repositories?per_page=100&page=' + page, { installationId });
      if (res.status === 404) throw fail('ERevoked', 'installation is not installed any more', { status: 404 });
      if (res.status >= 300) throw fail('ERepo', 'cannot list installation repositories (HTTP ' + res.status + ')', { status: res.status });
      const part = (res.json && res.json.repositories) || [];
      rows.push(...part);
      const total = (res.json && res.json.total_count) || rows.length;
      if (rows.length >= total || part.length === 0) break;
    }
    return rows.map(normaliseRepo);
  }

  /** One repository, only if the installation actually granted it. */
  async getInstallationRepository(installationId, fullName) {
    const res = await this.request('GET', '/repos/' + fullName, { installationId });
    if (res.status === 404) throw fail('ERepo', 'the installation has no access to ' + fullName, { status: 404 });
    if (res.status >= 300) throw fail('ERepo', 'cannot read ' + fullName + ' (HTTP ' + res.status + ')', { status: res.status });
    return res.json;
  }

  async listTree(installationId, fullName, ref) {
    const res = await this.request('GET', '/repos/' + fullName + '/git/trees/' + encodeURIComponent(ref) + '?recursive=1', { installationId });
    if (res.status >= 300) throw fail('ERepo', 'cannot read the tree of ' + fullName + ' (HTTP ' + res.status + ')', { status: res.status });
    return (res.json && res.json.tree) || [];
  }

  async readFile(installationId, fullName, path, ref) {
    const res = await this.request('GET', '/repos/' + fullName + '/contents/' + path.split('/').map(encodeURIComponent).join('/') + '?ref=' + encodeURIComponent(ref), { installationId });
    if (res.status === 404) return null;
    if (res.status >= 300) throw fail('ERepo', 'cannot read ' + path + ' (HTTP ' + res.status + ')', { status: res.status });
    if (!res.json || res.json.type !== 'file') return null;
    const encoding = res.json.encoding || 'base64';
    const content = encoding === 'base64'
      ? Buffer.from(String(res.json.content || ''), 'base64').toString('utf8')
      : String(res.json.content || '');
    return { sha: res.json.sha, content, size: res.json.size };
  }

  async createBlob(installationId, fullName, content) {
    const res = await this.request('POST', '/repos/' + fullName + '/git/blobs', {
      installationId,
      body: { content: Buffer.from(content, 'utf8').toString('base64'), encoding: 'base64' },
    });
    if (res.status >= 300 || !res.json || !res.json.sha) throw fail('EWorkflow', 'blob creation failed (HTTP ' + res.status + ')', { status: res.status });
    return res.json.sha;
  }

  async createTree(installationId, fullName, baseTree, entries) {
    const res = await this.request('POST', '/repos/' + fullName + '/git/trees', {
      installationId,
      body: { base_tree: baseTree, tree: entries },
    });
    if (res.status >= 300 || !res.json || !res.json.sha) throw fail('EWorkflow', 'tree creation failed (HTTP ' + res.status + ')', { status: res.status });
    return res.json.sha;
  }

  async createCommit(installationId, fullName, { message, tree, parents, author }) {
    const res = await this.request('POST', '/repos/' + fullName + '/git/commits', {
      installationId,
      body: { message, tree, parents, ...(author ? { author } : {}) },
    });
    if (res.status >= 300 || !res.json || !res.json.sha) throw fail('EWorkflow', 'commit creation failed (HTTP ' + res.status + ')', { status: res.status });
    return res.json;
  }

  async createBranchRef(installationId, fullName, branch, sha) {
    const res = await this.request('POST', '/repos/' + fullName + '/git/refs', {
      installationId,
      body: { ref: 'refs/heads/' + branch, sha },
    });
    if (res.status === 422) throw fail('EBranchExists', 'branch already exists: ' + branch, { status: 422 });
    if (res.status >= 300) throw fail('EWorkflow', 'branch creation failed (HTTP ' + res.status + ')', { status: res.status });
    return res.json;
  }

  async openPullRequest(installationId, fullName, { title, head, base, body, draft = false }) {
    const res = await this.request('POST', '/repos/' + fullName + '/pulls', {
      installationId,
      body: { title, head, base, body, draft },
    });
    if (res.status === 422) throw fail('EPullRequest', 'pull request refused by GitHub (HTTP 422) — check that head differs from base', { status: 422 });
    if (res.status >= 300) throw fail('EPullRequest', 'pull request creation failed (HTTP ' + res.status + ')', { status: res.status });
    return res.json;
  }

  async getRef(installationId, fullName, branch) {
    const res = await this.request('GET', '/repos/' + fullName + '/git/ref/heads/' + encodeURIComponent(branch), { installationId });
    if (res.status === 404) return null;
    if (res.status >= 300) throw fail('ERepo', 'cannot read ref ' + branch + ' (HTTP ' + res.status + ')', { status: res.status });
    return res.json;
  }
}

export function normaliseRepo(r) {
  return {
    id: r && r.id != null ? String(r.id) : null,
    fullName: (r && (r.full_name || r.name)) || null,
    private: !!(r && r.private),
    defaultBranch: (r && r.default_branch) || null,
    permissions: (r && r.permissions) || null,
  };
}

export default { GithubClient, InstallationTokenCache, fetchTransport, defaultSleep, normaliseRepo };
