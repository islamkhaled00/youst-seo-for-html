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
 * body is classified here: a body that carries a `state` field is a typed provider answer and is
 * handed to the UI intact; anything else (401, 403 CSRF, 404, HTML, network) is a real failure and
 * is reported as one.
 */
import { api, toApiFailure, type ApiFailure } from '@/lib/api'

export type ProviderState = 'ok' | 'needs_credentials' | 'rate_limited' | 'unavailable'

export const PROVIDER_STATES: readonly ProviderState[] = [
  'ok',
  'needs_credentials',
  'rate_limited',
  'unavailable',
] as const

/** Keys a non-ok provider answer is allowed to carry. Numbers are never among them. */
export type ProviderMeta = {
  state?: ProviderState
  value?: unknown
  detail?: string | null
  reason?: string | null
  missing?: string[]
  retryAfterMs?: number | null
  lastKnown?: unknown
}

export type Outcome<T> = {
  /** the HTTP status, 0 when the request never reached a server */
  status: number
  /** the parsed body, present for both a success and a typed provider answer */
  data: T | null
  /** present only when the server did not answer with a usable body */
  failure: ApiFailure | null
}

async function send<T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<Outcome<T>> {
  try {
    const res = await api.request<T>({
      url,
      method,
      ...(body === undefined ? {} : { data: body }),
      validateStatus: () => true,
    })
    const data = (res.data ?? null) as unknown
    const typed = !!data && typeof data === 'object' && typeof (data as ProviderMeta).state === 'string'
    if (res.status >= 200 && res.status < 300) {
      return { status: res.status, data: data as T | null, failure: null }
    }
    if (typed) return { status: res.status, data: data as T, failure: null }
    const error = (data as { error?: { code?: string; message?: string; requestId?: string } } | null)?.error
    return {
      status: res.status,
      data: null,
      failure: {
        status: res.status,
        code: error?.code || 'HTTP_' + res.status,
        message: error?.message || 'HTTP ' + res.status,
        requestId: error?.requestId,
        network: false,
      },
    }
  } catch (e) {
    return { status: 0, data: null, failure: toApiFailure(e) }
  }
}

export const getOutcome = <T,>(url: string) => send<T>('GET', url)
export const postOutcome = <T,>(url: string, body?: unknown) => send<T>('POST', url, body)

/**
 * The provider state of an outcome. A failure has no provider state at all — it is reported by
 * `failure`, so this returns `null` for it and the caller renders an error panel instead of a
 * fabricated `unavailable`.
 */
export function providerStateOf<T>(outcome: Outcome<T> | undefined): ProviderState | null {
  if (!outcome) return null
  const state = outcome.data && (outcome.data as ProviderMeta).state
  return state && (PROVIDER_STATES as readonly string[]).includes(state) ? (state as ProviderState) : null
}

/** True only for a provider-sourced value: numbers are rendered from this branch and no other. */
export function isOk<T>(outcome: Outcome<T> | undefined): boolean {
  return providerStateOf(outcome) === 'ok'
}

/** The `missing` list a non-ok answer names — the exact configuration that unblocks it. */
export function missingOf<T>(outcome: Outcome<T> | undefined): string[] {
  const missing = outcome?.data && (outcome.data as ProviderMeta).missing
  return Array.isArray(missing) ? missing.filter((m): m is string => typeof m === 'string') : []
}

export function detailOf<T>(outcome: Outcome<T> | undefined): string | null {
  const meta = outcome?.data as ProviderMeta | null
  if (!meta) return null
  const detail = meta.detail || meta.reason
  return typeof detail === 'string' && detail ? detail : null
}

/** `retryAfterMs` is refusal metadata, never a measurement — safe to show while not ok. */
export function retryAfterOf<T>(outcome: Outcome<T> | undefined): number | null {
  const value = outcome?.data && (outcome.data as ProviderMeta).retryAfterMs
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}
