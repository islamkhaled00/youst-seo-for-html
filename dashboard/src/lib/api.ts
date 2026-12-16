/**
 * The one HTTP client the dashboard uses.
 *
 * Every request carries the browser's own `yse_sid` session cookie (`withCredentials`), so no
 * token, password or secret is ever kept in localStorage or in the bundle. Mutating requests add
 * the `x-csrf-token` header from the session the server returns on `GET /api/v1/auth/me` — the
 * header name and cookie are the product's own (server/api-v1.mjs), not a template invention.
 */
import axios, { AxiosError, type AxiosRequestConfig } from 'axios'

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

let csrfToken: string | null = null

export function setCsrfToken(token: string | null) {
  csrfToken = token
}

export const api = axios.create({
  baseURL: '/api',
  withCredentials: true,
  timeout: 20000,
  headers: { accept: 'application/json' },
})

api.interceptors.request.use((config) => {
  const method = String(config.method || 'get').toUpperCase()
  if (csrfToken && MUTATING.has(method)) {
    config.headers.set('x-csrf-token', csrfToken)
  }
  return config
})

export function get<T>(url: string, config?: AxiosRequestConfig) {
  return api.get<T>(url, config).then((r) => r.data)
}

export function post<T>(url: string, body?: unknown, config?: AxiosRequestConfig) {
  return api.post<T>(url, body, config).then((r) => r.data)
}

export function put<T>(url: string, body?: unknown, config?: AxiosRequestConfig) {
  return api.put<T>(url, body, config).then((r) => r.data)
}

export type ApiErrorBody = {
  error?: { code?: string; message?: string; requestId?: string }
}

/** Normalised failure information for a UI that must not invent a success. */
export type ApiFailure = {
  status: number
  code: string
  message: string
  requestId?: string
  network: boolean
}

export function toApiFailure(error: unknown): ApiFailure {
  if (error instanceof AxiosError) {
    const status = error.response?.status ?? 0
    const body = error.response?.data as ApiErrorBody | undefined
    return {
      status,
      code: body?.error?.code || (status ? 'HTTP_' + status : 'NETWORK'),
      message: body?.error?.message || (status ? 'HTTP ' + status : (error.message || 'network error')),
      requestId: body?.error?.requestId,
      // no response at all: the request never reached a server that could answer it
      network: status === 0,
    }
  }
  return { status: 0, code: 'UNKNOWN', message: String((error as Error)?.message || error), network: true }
}

/** Statuses that mean "this session is no longer good" rather than "this data is unavailable". */
export function isSessionFailure(failure: ApiFailure) {
  return failure.status === 401
}
