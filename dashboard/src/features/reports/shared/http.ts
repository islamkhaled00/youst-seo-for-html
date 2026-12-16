/**
 * The one HTTP path the four integration surfaces (reports, github, google, indexnow) use.
 *
 * The server answers a provider problem with a *typed body*, not with an exception:
 *
 *   200 { state: 'ok', …value }
 *   409 { state: 'needs_credentials', value: null, detail, missing: ['gsc_service_account'] }
 *   503 { state: 'unavailable' | 'rate_limited', value: null, … }
 *
 * axios rejects anything that is not 2xx, so a `catch` would turn "connect Search Console" into a
 * generic error banner. Instead every request is issued with `validateStatus: () => true` and the
 * body is classified here.
 *
 * Two different questions are answered by two different fields; confusing them is how a screen ends
 * up printing a zero for a missing credential:
 *
 *   `Outcome.ok`   did the server answer with a usable body?   (transport)
 *   `data.state`   did the *provider* answer?                  (provider)
 *
 * A transport failure carries `failure` and no data at all. A provider refusal is a *successful*
 * transport — `ok: true` with `data.state !== 'ok'` — so the payload reaches the UI intact and it can
 * render the reason and the exact `missing` keys instead of a fabricated state.
 */
import { api, toApiFailure, type ApiFailure } from '@/lib/api'

export type ProviderState = 'ok' | 'needs_credentials' | 'rate_limited' | 'unavailable'

export const PROVIDER_STATES: readonly ProviderState[] = [
  'ok',
  'needs_credentials',
  'rate_limited',
  'unavailable',
] as const

/** The metadata every provider answer may carry. A non-ok answer carries no metric. */
export type ProviderMeta = {
  state?: ProviderState
  detail?: string | null
  reason?: string | null
  missing?: string[]
  retryAfterMs?: number | null
  cached?: boolean
}

/** A flattened provider answer, as `server/integrations.mjs#flatten` builds it. */
export type FlattenedProvider = ProviderMeta & {
  state: ProviderState
  [key: string]: unknown
}

/** The server answered with a body — for a provider refusal too. */
export type OkOutcome<T> = { ok: true; status: number; data: T }
/** The server did not answer with a usable body (401, 403 CSRF, 404, HTML, network, empty 2xx). */
export type FailedOutcome = { ok: false; status: number; failure: ApiFailure }

/** The discriminated union every integration screen switches on. */
export type Outcome<T> = OkOutcome<T> | FailedOutcome

const typedBody = (data: unknown): data is ProviderMeta =>
  !!data && typeof data === 'object' && typeof (data as ProviderMeta).state === 'string'

async function send<T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<Outcome<T>> {
  try {
    const res = await api.request<unknown>({
      url,
      method,
      ...(body === undefined ? {} : { data: body }),
      validateStatus: () => true,
    })
    const data: unknown = res.data ?? null
    if (res.status >= 200 && res.status < 300) {
      // An empty 2xx body cannot be rendered as an answer; say so instead of inventing `{}`.
      if (data === null) {
        return {
          ok: false,
          status: res.status,
          failure: {
            status: res.status,
            code: 'EMPTY_BODY',
            message: 'the server answered ' + res.status + ' with no body',
            network: false,
          },
        }
      }
      return { ok: true, status: res.status, data: data as T }
    }
    // A 4xx/5xx whose body carries a provider `state` is an answer, not a failure.
    if (typedBody(data)) return { ok: true, status: res.status, data: data as T }
    const error = (data as { error?: { code?: string; message?: string; requestId?: string } } | null)?.error
    return {
      ok: false,
      status: res.status,
      failure: {
        status: res.status,
        code: error?.code || 'HTTP_' + res.status,
        message: error?.message || 'HTTP ' + res.status,
        requestId: error?.requestId,
        network: false,
      },
    }
  } catch (e) {
    return { ok: false, status: 0, failure: toApiFailure(e) }
  }
}

export const getOutcome = <T,>(url: string) => send<T>('GET', url)
export const postOutcome = <T,>(url: string, body?: unknown) => send<T>('POST', url, body)

/**
 * The provider state of an outcome. A transport failure has no provider state at all — it is
 * reported by `failure`, so this returns `null` and the caller renders an error panel instead of a
 * fabricated `unavailable`.
 */
export function providerStateOf(outcome: Outcome<unknown> | undefined): ProviderState | null {
  if (!outcome || !outcome.ok) return null
  const state = (outcome.data as ProviderMeta | null)?.state
  return state && (PROVIDER_STATES as readonly string[]).includes(state) ? (state as ProviderState) : null
}

/** True only for a provider-sourced value: numbers are rendered from this branch and no other. */
export function isOk(outcome: Outcome<unknown> | undefined): boolean {
  return providerStateOf(outcome) === 'ok'
}

/**
 * The body of an outcome the server answered with — whatever the provider state says. For the
 * screens whose payload has no provider state of its own (the GitHub App endpoints answer 200 or an
 * error, nothing else) this is the only accessor needed.
 */
export function dataOf<T>(outcome: Outcome<T> | undefined): T | null {
  return outcome && outcome.ok ? outcome.data : null
}

/**
 * The body of an answer that is ok *and* whose provider state is `ok`. `null` for every other
 * reading — loading, transport failure, any refusal. Metrics are rendered from here and nowhere else.
 */
export function okDataOf<T>(outcome: Outcome<T> | undefined): T | null {
  if (!outcome || !outcome.ok) return null
  const state = (outcome.data as ProviderMeta | null)?.state
  return state === 'ok' ? outcome.data : null
}

/** The `missing` list a non-ok answer names — the exact configuration that unblocks it. */
export function missingOf(outcome: Outcome<unknown> | undefined): string[] {
  if (!outcome || !outcome.ok) return []
  const missing = (outcome.data as ProviderMeta | null)?.missing
  return Array.isArray(missing) ? missing.filter((m): m is string => typeof m === 'string') : []
}

export function detailOf(outcome: Outcome<unknown> | undefined): string | null {
  if (!outcome || !outcome.ok) return null
  const meta = outcome.data as ProviderMeta | null
  const detail = meta?.detail || meta?.reason
  return typeof detail === 'string' && detail ? detail : null
}

/** `retryAfterMs` is refusal metadata, never a measurement — safe to show while not ok. */
export function retryAfterOf(outcome: Outcome<unknown> | undefined): number | null {
  if (!outcome || !outcome.ok) return null
  const value = (outcome.data as ProviderMeta | null)?.retryAfterMs
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** The stable reason code of a refusal (`no_field_data`, `provider_error`, …), when it has one. */
export function reasonOf(outcome: Outcome<unknown> | undefined): string | null {
  if (!outcome || !outcome.ok) return null
  const reason = (outcome.data as ProviderMeta | null)?.reason
  return typeof reason === 'string' && reason ? reason : null
}
