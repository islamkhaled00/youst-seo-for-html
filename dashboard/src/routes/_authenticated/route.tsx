import { createFileRoute, redirect } from '@tanstack/react-router'
import { AuthenticatedLayout } from '@/components/layout/authenticated-layout'
import { useAuthStore } from '@/stores/auth-store'

/**
 * The route name is not the guard — the guard is the server's answer.
 *
 * `ensure()` reads GET /api/v1/auth/me and only resolves with a session when the server confirms
 * the HttpOnly cookie. An anonymous visitor is redirected to the real sign-in screen; a 403 from
 * the data calls below is shown as forbidden rather than masked.
 */
export const Route = createFileRoute('/_authenticated')({
  beforeLoad: async ({ location }) => {
    const session = await useAuthStore.getState().ensure()
    if (!session) {
      throw redirect({
        to: '/sign-in',
        search: { redirect: location.href },
      })
    }
  },
  component: AuthenticatedLayout,
})
