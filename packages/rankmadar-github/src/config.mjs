/**
 * GitHub App configuration, loaded from the environment only.
 *
 * Security rules encoded here:
 *   • the private key is never committed and never logged — it is read from
 *     GITHUB_APP_PRIVATE_KEY (PEM inline) or GITHUB_APP_PRIVATE_KEY_PATH (a file
 *     outside the repository), and any error message names the variable, never the value;
 *   • the webhook secret is mandatory for a configured app: an endpoint that cannot
 *     verify a signature must not accept traffic;
 *   • a partially configured app is an explicit error, not a half-working feature.
 */
import fs from 'node:fs';

/**
 * Least-privilege permission set requested by the App (documented in docs/GITHUB-APP.md).
 *
 *   metadata:read          — read the account/repository list of an installation
 *   contents:write         — create blobs/trees/commits on a NEW branch (never the default branch)
 *   pull_requests:write    — open the pull request that carries the proposed change
 *   emails: none, members: none, actions: none, secrets: none, administration: none
 *
 * `contents:write` is the one write scope that cannot be narrowed further on GitHub's side,
 * which is exactly why the workflow refuses to target the default or a protected branch.
 */
export const APP_PERMISSIONS = Object.freeze({
  metadata: 'read',
  contents: 'write',
  pull_requests: 'write',
});

/** Events the App subscribes to. Anything else arrives and is acknowledged (never processed). */
export const APP_EVENTS = Object.freeze([
  'installation',
  'installation_repositories',
  'repository',
]);

/** Required for the workflow to be allowed to write anything. */
export const REQUIRED_WORKFLOW_PERMISSIONS = Object.freeze(['contents:write', 'pull_requests:write']);

export const GITHUB_API_BASE = 'https://api.github.com';

const ENV_NAMES = [
  'GITHUB_APP_ID',
  'GITHUB_APP_PRIVATE_KEY',
  'GITHUB_APP_PRIVATE_KEY_PATH',
  'GITHUB_WEBHOOK_SECRET',
  'GITHUB_API_BASE',
  'GITHUB_OAUTH_CLIENT_ID',
  'GITHUB_OAUTH_CLIENT_SECRET',
  'GITHUB_APP_SLUG',
  'GITHUB_APP_SETUP_URL',
];

/** True when nothing at all is configured — the feature is off, not broken. */
export function isGithubConfigured(env = process.env) {
  return !!(env.GITHUB_APP_ID && (env.GITHUB_APP_PRIVATE_KEY || env.GITHUB_APP_PRIVATE_KEY_PATH));
}

/**
 * Read the App configuration.
 *
 * @param env  a process.env-shaped object
 * @returns {{configured:false, problems:string[]}} or a full config object
 * @throws never — callers decide whether an unconfigured app is fatal
 */
export function loadGithubConfig(env = process.env) {
  if (!isGithubConfigured(env)) {
    return { configured: false, problems: ['GITHUB_APP_ID and a private key are not set'], envNames: ENV_NAMES };
  }
  const problems = [];
  const appId = String(env.GITHUB_APP_ID || '').trim();
  if (!/^[0-9]+$/.test(appId)) problems.push('GITHUB_APP_ID must be a numeric App id');

  let privateKey = '';
  try {
    privateKey = env.GITHUB_APP_PRIVATE_KEY
      ? String(env.GITHUB_APP_PRIVATE_KEY).replace(/\\n/g, '\n')
      : fs.readFileSync(env.GITHUB_APP_PRIVATE_KEY_PATH, 'utf8');
  } catch (e) {
    // name the variable, never echo the path's content or the error's message beyond the code
    problems.push('GITHUB_APP_PRIVATE_KEY_PATH could not be read (' + (e.code || 'error') + ')');
  }
  if (privateKey && !/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(privateKey)) {
    problems.push('the private key is not a PEM private key');
  }

  const webhookSecret = String(env.GITHUB_WEBHOOK_SECRET || '');
  if (!webhookSecret) problems.push('GITHUB_WEBHOOK_SECRET is required (an unverifiable webhook is refused)');
  else if (webhookSecret.length < 16) problems.push('GITHUB_WEBHOOK_SECRET is too short (>= 16 characters)');

  return {
    configured: true,
    appId,
    privateKey,
    webhookSecret,
    apiBase: String(env.GITHUB_API_BASE || GITHUB_API_BASE).replace(/\/+$/, ''),
    oauthClientId: String(env.GITHUB_OAUTH_CLIENT_ID || ''),
    oauthClientSecret: String(env.GITHUB_OAUTH_CLIENT_SECRET || ''),
    slug: String(env.GITHUB_APP_SLUG || ''),
    setupUrl: String(env.GITHUB_APP_SETUP_URL || ''),
    permissions: APP_PERMISSIONS,
    events: APP_EVENTS,
    problems,
  };
}

/** Redact anything that could be a credential before it reaches a log line. */
export function redact(value) {
  const s = String(value == null ? '' : value);
  return s
    .replace(/ghs_[A-Za-z0-9]+/g, 'ghs_***')
    .replace(/ghp_[A-Za-z0-9]+/g, 'ghp_***')
    .replace(/github_pat_[A-Za-z0-9_]+/g, 'github_pat_***')
    .replace(/-----BEGIN[\s\S]*?-----END[A-Z ]*KEY-----/g, '***private-key***')
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '***jwt***');
}

/** A logger that cannot leak a token, a JWT or a private key. */
export function safeLogger(logger = console) {
  return {
    info: (msg) => logger.log && logger.log('[github] ' + redact(msg)),
    warn: (msg) => logger.warn && logger.warn('[github] ' + redact(msg)),
    error: (msg) => logger.error && logger.error('[github] ' + redact(msg)),
  };
}

export default { APP_PERMISSIONS, APP_EVENTS, REQUIRED_WORKFLOW_PERMISSIONS, GITHUB_API_BASE, isGithubConfigured, loadGithubConfig, redact, safeLogger };
