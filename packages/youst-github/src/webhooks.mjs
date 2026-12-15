/**
 * Webhook verification and dispatch.
 *
 * Three properties, each enforced here rather than assumed:
 *   1. authenticity — HMAC-SHA256 over the RAW request bytes, compared in constant time;
 *      the parsed JSON is never re-serialised for the MAC, because that is how signature
 *      checks get bypassed (key order, whitespace, duplicate keys);
 *   2. replay safety — `x-github-delivery` is claimed in a bounded, TTL'd store BEFORE any
 *      work happens. A duplicate is acknowledged with 202 and does nothing at all;
 *   3. idempotence — handlers upsert by installation id and by repository full name, so even
 *      a *different* delivery that describes the same installation converges to one record.
 *
 * Unknown event types are acknowledged and ignored: GitHub treats a non-2xx as a delivery
 * failure and retries, so an unrecognised event must not look like an error.
 */
import crypto from 'node:crypto';
import { fromGithubInstallation, fromGithubRepository, canonicalInstallationId } from './installations.mjs';

const fail = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });

/** The exact header value GitHub sends for a sha256 signature. */
export function signPayload(secret, rawBody) {
  const h = crypto.createHmac('sha256', String(secret)).update(rawBody).digest('hex');
  return 'sha256=' + h;
}

/**
 * Verify a webhook signature.
 * @param {{secret:string, rawBody:Buffer|string, header:string}} o
 * @returns {boolean} true only for a byte-identical HMAC match
 */
export function verifySignature({ secret, rawBody, header } = {}) {
  if (!secret || rawBody == null || !header) return false;
  const given = String(header).trim();
  if (!/^sha256=[0-9a-f]{64}$/i.test(given)) return false;      // shape first: no length leaks
  const expected = signPayload(secret, Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), 'utf8'));
  const a = Buffer.from(given.toLowerCase(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** The event kind, with installation_repositories kept distinct from installation. */
export function eventKind(headers = {}) {
  const name = String(headers['x-github-event'] || headers['X-GitHub-Event'] || '').trim();
  return name;
}

/**
 * Handle one verified delivery.
 *
 * @param {object} o
 * @param {string} o.deliveryId       `x-github-delivery`
 * @param {string} o.event            `x-github-event`
 * @param {object} o.payload          parsed JSON body (shaped per GitHub's docs)
 * @param {import('./installations.mjs').InstallationRepository} o.repository
 * @param {{invalidate:Function}} [o.tokens]  installation-token cache to invalidate on removal
 * @param {Function} [o.clock]
 * @returns {Promise<{status:number, body:object}>}
 */
export async function handleWebhook({ deliveryId, event, payload, repository, tokens = null, clock = () => Date.now() } = {}) {
  if (!deliveryId || typeof deliveryId !== 'string') {
    // Without an id there is no replay protection, so the delivery cannot be accepted.
    return { status: 400, body: { error: { code: 'EDelivery', message: 'x-github-delivery is required' } } };
  }
  if (!event) return { status: 400, body: { error: { code: 'EEvent', message: 'x-github-event is required' } } };
  if (!payload || typeof payload !== 'object') return { status: 400, body: { error: { code: 'EPayload', message: 'invalid payload' } } };

  const now = clock();
  const { fresh } = await repository.noteDelivery(deliveryId, now);
  if (!fresh) {
    // Replayed delivery: accepted, acknowledged, and deliberately inert.
    return { status: 202, body: { status: 'duplicate', event, deliveryId, action: 'none' } };
  }

  const installation = payload.installation || null;
  const installationId = installation && installation.id != null ? canonicalInstallationId(installation.id) : null;

  try {
    switch (event) {
      case 'ping':
        return { status: 200, body: { status: 'ok', event, action: 'ping' } };

      case 'installation': {
        const action = payload.action;
        if (!installationId) return { status: 202, body: { status: 'ignored', event, action: 'no-installation' } };
        if (action === 'created' || action === 'new_permissions_accepted') {
          const rec = await repository.save(fromGithubInstallation(installation, { now, source: 'webhook:installation.' + action }));
          return { status: 202, body: { status: 'ok', event, action: 'saved', installationId: rec.installationId } };
        }
        if (action === 'deleted') {
          await repository.remove(installationId);
          if (tokens) tokens.invalidate(installationId);
          return { status: 202, body: { status: 'ok', event, action: 'removed', installationId } };
        }
        if (action === 'suspend' || action === 'unsuspend') {
          const rec = await repository.setSuspended(installationId, action === 'suspend' ? new Date(now).toISOString() : null);
          if (action === 'suspend' && tokens) tokens.invalidate(installationId);
          return { status: 202, body: { status: 'ok', event, action: rec ? 'updated' : 'unknown-installation', installationId } };
        }
        return { status: 202, body: { status: 'ignored', event, action: action || 'unknown' } };
      }

      case 'installation_repositories': {
        if (!installationId) return { status: 202, body: { status: 'ignored', event, action: 'no-installation' } };
        // The record may not exist yet if GitHub delivered repositories before installation:
        // create it from the embedded installation so the tenant claim is never lost.
        if (!(await repository.findByInstallationId(installationId))) {
          await repository.save(fromGithubInstallation(installation, { now, source: 'webhook:installation_repositories' }));
        }
        const added = (payload.repositories_added || []).map(fromGithubRepository).filter((r) => r.fullName);
        const removed = (payload.repositories_removed || []).map(fromGithubRepository).filter((r) => r.fullName);
        if (added.length) await repository.addRepositories(installationId, added);
        if (removed.length) await repository.removeRepositories(installationId, removed);
        return {
          status: 202,
          body: { status: 'ok', event, action: payload.action || 'updated', installationId, added: added.map((r) => r.fullName), removed: removed.map((r) => r.fullName) },
        };
      }

      case 'repository': {
        // A rename/transfer changes the full name we address the repository by. Keep the
        // installation's granted set in step; every other repository event is acknowledged.
        if (!installationId) return { status: 202, body: { status: 'ignored', event, action: 'no-installation' } };
        const repo = payload.repository ? fromGithubRepository(payload.repository) : null;
        const rec = await repository.findByInstallationId(installationId);
        if (!rec || !repo || !repo.fullName) return { status: 202, body: { status: 'ignored', event, action: payload.action || 'unknown' } };
        if (payload.action === 'renamed' || payload.action === 'transferred') {
          const oldName = rec.repositories.find((r) => r.id && repo.id && r.id === repo.id);
          if (oldName && oldName.fullName !== repo.fullName) await repository.removeRepositories(installationId, [oldName]);
          await repository.addRepositories(installationId, [repo]);
          return { status: 202, body: { status: 'ok', event, action: 'renamed', installationId, fullName: repo.fullName } };
        }
        return { status: 202, body: { status: 'ignored', event, action: payload.action || 'unknown' } };
      }

      default:
        // Unknown event types are safe to ignore; the delivery id stays claimed so a retry
        // does not re-enter the handler either.
        return { status: 202, body: { status: 'ignored', event, action: 'unsupported-event' } };
    }
  } catch (e) {
    throw fail(e.code || 'EWebhook', 'webhook handler failed: ' + (e.message || 'error'), { event });
  }
}

/** Installation lifecycle events only — used by the docs table and by tests. */
export const HANDLED_EVENTS = Object.freeze({
  installation: ['created', 'deleted', 'suspend', 'unsuspend', 'new_permissions_accepted'],
  installation_repositories: ['added', 'removed'],
  repository: ['renamed', 'transferred'],
  ping: ['*'],
});

export default { signPayload, verifySignature, handleWebhook, eventKind, HANDLED_EVENTS };
