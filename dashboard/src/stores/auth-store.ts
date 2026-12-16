import { create } from 'zustand'
import { isSessionFailure, post, get, setCsrfToken, toApiFailure, type ApiFailure } from '@/lib/api'
import type { Session, User, Website } from '@/lib/types'

/**
 * Session state, backed by the product's own cookie session.
 *
 * The browser never holds a token: `yse_sid` is HttpOnly, so this store only mirrors what
 * `GET /api/v1/auth/me` reports. There is no mock user, no sleep() and no client-side token —
 * if the server does not confirm the session, the dashboard stays signed out.
 */
type Status = 'unknown' | 'loading' | 'anon' | 'authed'

type MeResponse = {
  user: User | null
  permissions?: string[]
  websites?: Website[]
  csrf?: string | null
}

type LoginResponse = {
  user: User
  csrf: string | null
  session: string
}

type AuthState = {
  status: Status
  session: Session | null
  failure: ApiFailure | null
  ensure: (options?: { force?: boolean }) => Promise<Session | null>
  login: (email: string, password: string) => Promise<Session>
  logout: () => Promise<void>
  reset: () => void
}

let inflight: Promise<Session | null> | null = null

export const useAuthStore = create<AuthState>()((set, getState) => ({
  status: 'unknown',
  session: null,
  failure: null,

  ensure: (options) => {
    const { status, session } = getState()
    if (!options?.force && status === 'authed' && session) return Promise.resolve(session)
    if (inflight) return inflight

    set({ status: status === 'unknown' ? 'loading' : status })
    inflight = (async () => {
      try {
        const me = await get<MeResponse>('/v1/auth/me', { validateStatus: (s) => s < 500 })
        if (!me || !me.user) {
          setCsrfToken(null)
          set({ status: 'anon', session: null, failure: null })
          return null
        }
        const next: Session = {
          user: me.user,
          permissions: me.permissions || [],
          websites: me.websites || [],
          csrf: me.csrf ?? null,
        }
        setCsrfToken(next.csrf)
        set({ status: 'authed', session: next, failure: null })
        return next
      } catch (error) {
        const failure = toApiFailure(error)
        // a network failure is not proof that the session is gone; report it, stay signed out
        set({ status: 'anon', session: null, failure })
        return null
      } finally {
        inflight = null
      }
    })()
    return inflight
  },

  login: async (email, password) => {
    let response: LoginResponse
    try {
      response = await post<LoginResponse>('/v1/auth/login', { email, password })
    } catch (error) {
      throw toApiFailure(error)
    }
    // the cookie is set by the response; read the session back from the server rather than
    // trusting the login payload for permissions or website scopes
    setCsrfToken(response.csrf ?? null)
    const me = await getState().ensure({ force: true })
    if (!me) {
      throw {
        status: 401,
        code: 'UNAUTHENTICATED',
        message: 'the session cookie was not accepted',
        network: false,
      } satisfies ApiFailure
    }
    return me
  },

  logout: async () => {
    try {
      await post('/v1/auth/logout')
    } catch {
      // a logout that cannot reach the server still drops the local view; the cookie expires
    }
    setCsrfToken(null)
    set({ status: 'anon', session: null, failure: null })
  },

  reset: () => {
    setCsrfToken(null)
    set({ status: 'anon', session: null, failure: null })
  },
}))

/** True when a query failure means the session is no longer valid. */
export function sessionExpired(failure: ApiFailure | null | undefined) {
  return !!failure && isSessionFailure(failure)
}
