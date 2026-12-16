/**
 * @rankmadar/integrations — one import surface.
 *
 * Providers (Search Console, PageSpeed/CrUX, IndexNow) and the deterministic generators
 * (sitemap index/urlset, robots.txt). Every provider call takes an injected transport, so nothing in
 * the test suite opens a socket. See docs/INTEGRATIONS.md for the configuration and the TTLs.
 */
import { createSearchConsole, credentialFromEnv, normaliseCredential } from './gsc.mjs';
import { createPsi, apiKeyFromEnv } from './psi.mjs';
import { createIndexNow } from './indexnow.mjs';
import { buildSitemaps } from './sitemaps.mjs';
import { buildRobotsTxt } from './robots.mjs';
import { createVault } from './vault.mjs';
import { STATE, isOk, describe, fabricatedNumbers } from './states.mjs';
import { createTransport } from './transport.mjs';
import { envGet } from '@rankmadar/brand';

export { STATE, STATES, isOk, okResult, needsCredentials, rateLimited, unavailable, describe, fabricatedNumbers } from './states.mjs';
export { createTransport, createCache, withRetry, backoffDelay, parseRetryAfter, TransportError } from './transport.mjs';
export { createVault, memoryPort, jsonFilePort, storePort, sqlitePort, postgresPort, vaultPortFor, vaultKeyFromEnv, SECRET_KINDS, VAULT_KEY_ENV } from './vault.mjs';
export {
  createSearchConsole, buildAssertion, normaliseCredential, credentialFromEnv, normaliseProperty,
  dateRange, mapRow, GSC, credentialFingerprint,
} from './gsc.mjs';
export {
  createPsi, parseCrux, parseLab, gradeMetric, gradeCwv, CWV, STRATEGIES,
  PSI_CACHE_TTL_MS, CRUX_CACHE_TTL_MS, PSI_ENDPOINT, CRUX_ENDPOINT, apiKeyFromEnv,
} from './psi.mjs';
export {
  createIndexNow, generateKey, validateKey, verifyKeyText, defaultKeyLocation, auditRecord,
  INDEXNOW_ENDPOINT, INDEXNOW_MAX_URLS,
} from './indexnow.mjs';
export {
  buildSitemaps, buildUrlset, buildIndex, entriesFor, absoluteUrl, xmlEscape, lastmodOf, isNoindex,
  SITEMAP_NS, IMAGE_NS, DEFAULT_MAX_URLS,
} from './sitemaps.mjs';
export { buildRobotsTxt, validateRobotsSettings, normaliseRobotsSettings, defaultRobotsSettings, DEFAULT_HEADER } from './robots.mjs';

/**
 * Build the three clients for one tenant+website from the environment and the vault.
 * Credentials are read, never fetched: constructing this object performs no network call.
 */
export function createProviderClients({ transport = null, vault = null, tenantId = 'default', websiteId = null, host = null, property = null, env = process.env, clock = () => Date.now(), cache = null } = {}) {
  const net = transport || createTransport({ clock });
  const gscCredential = credentialFromEnv(env);
  const psiKey = apiKeyFromEnv(env);
  const indexnowKey = envGet('INDEXNOW_KEY', env) || null;
  return {
    gsc: createSearchConsole({ transport: net, vault, tenantId, websiteId, credential: gscCredential, property, clock }),
    psi: createPsi({ transport: net, vault, tenantId, websiteId, key: psiKey, clock, cache }),
    indexnow: createIndexNow({ transport: net, vault, tenantId, websiteId, key: indexnowKey, host, clock }),
    transport: net,
  };
}

export default {
  createProviderClients,
  createSearchConsole, createPsi, createIndexNow,
  buildSitemaps, buildRobotsTxt, createVault, createTransport,
  STATE, isOk, describe, normaliseCredential,
  fabricatedNumbers,
};
