#!/usr/bin/env node
/**
 * @rankmadar/github — the GitHub App integration as one object.
 *
 *   createGithubIntegration({ store })  →  { configured, repository, client, handleWebhook, runSeo }
 *
 * Nothing here reads a credential except `loadGithubConfig()`, nothing logs a token, and an
 * unconfigured App is a *disabled* feature (`configured: false`), not an exception: the server
 * must be able to run without GitHub credentials and say so.
 */
import { loadGithubConfig, isGithubConfigured, safeLogger, APP_PERMISSIONS, APP_EVENTS, REQUIRED_WORKFLOW_PERMISSIONS } from './config.mjs';
import { AppAuthenticator, createAppJwt, decodeJwt, verifyAppJwt } from './app-auth.mjs';
import { GithubClient, InstallationTokenCache } from './client.mjs';
import { openInstallationRepository, InstallationRepository, describeInstallation, storeKind } from './installations.mjs';
import { verifySignature, signPayload, handleWebhook } from './webhooks.mjs';
import { detectStructure, isEligiblePath } from './discovery.mjs';
import { proposeMetadata, extractMetadata, htmlToText, writeNextSource, trimTo } from './metadata.mjs';
import { runSeoWorkflow, branchNameFor, pullRequestBody, commitMessage } from './workflow.mjs';
import { GITHUB_PG_MIGRATION, GITHUB_PG_OBJECTS, migrateGithubApp } from './migrations.mjs';

/**
 * Build the integration.
 *
 * @param {object} o
 * @param {object} [o.store]      an open @rankmadar/store adapter (JSON/SQLite/Postgres); omit for memory
 * @param {object} [o.env]        environment source (defaults to process.env)
 * @param {Function} [o.transport] injectable HTTP transport (tests: no network)
 * @param {Function} [o.sleep]     injectable sleep (tests: no real waiting)
 * @param {Function} [o.clock]     epoch ms
 * @param {Function} [o.analyzer]  injectable analyser (defaults to the real independent analyser)
 * @param {number} [o.maxFiles]    cap on files per workflow run
 * @param {object} [o.logger]      a console-like logger (tokens are redacted before output)
 */
export async function createGithubIntegration({
  store = null, env = process.env, transport = undefined, sleep = undefined,
  clock = () => Date.now(), analyzer = undefined, maxFiles = 10, logger = console,
} = {}) {
  const config = loadGithubConfig(env);
  const repository = await openInstallationRepository(store, { clock });
  const log = safeLogger(logger);

  const base = {
    configured: !!(config.configured && !config.problems.length),
    config,
    repository,
    storage: { kind: repository.kind, from: storeKind(store) },
    permissions: APP_PERMISSIONS,
    events: APP_EVENTS,
    requiredPermissions: REQUIRED_WORKFLOW_PERMISSIONS,
    logger: log,
  };

  if (!base.configured) {
    return {
      ...base,
      client: null,
      tokens: null,
      handleWebhook: async () => ({ status: 401, body: { error: { code: 'NOT_CONFIGURED', message: 'the GitHub App is not configured on this server' } } }),
      runSeo: async () => { throw Object.assign(new Error('the GitHub App is not configured'), { code: 'EConfig' }); },
      describe: () => ({ configured: false, problems: config.problems || [] }),
    };
  }

  const appAuth = new AppAuthenticator({ appId: config.appId, privateKey: config.privateKey, now: clock });
  const client = new GithubClient({ appAuth, transport, sleep, clock, baseUrl: config.apiBase, logger: log });

  return {
    ...base,
    appAuth,
    client,
    tokens: client.tokens,
    /** Verify + dispatch one webhook delivery. `rawBody` must be the exact bytes received. */
    async handleWebhook({ deliveryId, event, payload, rawBody = null, signature = null } = {}) {
      if (rawBody != null) {
        const ok = verifySignature({ secret: config.webhookSecret, rawBody, header: signature });
        if (!ok) return { status: 401, body: { error: { code: 'EBADSIGNATURE', message: 'x-hub-signature-256 did not match the raw body' } } };
      } else if (signature != null) {
        return { status: 401, body: { error: { code: 'EBADSIGNATURE', message: 'a signature cannot be checked without the raw body' } } };
      }
      return handleWebhook({ deliveryId, event, payload, repository, tokens: client.tokens, clock });
    },
    runSeo: (opts) => runSeoWorkflow({ client, analyzer: analyzer || undefined, now: clock(), maxFiles, ...opts }),
    /** The URL a tenant opens to install the App, carrying the tenant as `state`. */
    installUrl(orgId) {
      if (!config.slug) return null;
      return 'https://github.com/apps/' + config.slug + '/installations/new' + (orgId ? '?state=' + encodeURIComponent(orgId) : '');
    },
    describe: () => ({
      configured: true,
      appId: config.appId,
      permissions: APP_PERMISSIONS,
      events: APP_EVENTS,
      storage: base.storage,
      installationUrl: base.config.slug ? 'https://github.com/apps/' + config.slug : null,
    }),
  };
}

export {
  loadGithubConfig, isGithubConfigured, safeLogger, APP_PERMISSIONS, APP_EVENTS, REQUIRED_WORKFLOW_PERMISSIONS,
  AppAuthenticator, createAppJwt, decodeJwt, verifyAppJwt,
  GithubClient, InstallationTokenCache,
  openInstallationRepository, InstallationRepository, describeInstallation, storeKind,
  verifySignature, signPayload, handleWebhook,
  detectStructure, isEligiblePath,
  proposeMetadata, extractMetadata, htmlToText, writeNextSource, trimTo,
  runSeoWorkflow, branchNameFor, pullRequestBody, commitMessage,
  GITHUB_PG_MIGRATION, GITHUB_PG_OBJECTS, migrateGithubApp,
};

export default { createGithubIntegration };
