/**
 * The selected website — one source for the sidebar selector, the page list, revisions,
 * settings and the breadcrumb. The choice is persisted in a cookie so a reload keeps context.
 *
 * Sites come from `GET /api/admin/sites` (the inventory the server already aggregates). When that
 * call fails the context reports the failure: it does not fall back to an invented list.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { getCookie, setCookie } from '@/lib/cookies'
import { useSites } from '@/hooks/use-api'
import { toApiFailure, type ApiFailure } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'
import type { SiteSummary } from '@/lib/types'

const SITE_COOKIE = 'rankmadar.site'
const SITE_COOKIE_MAX_AGE = 60 * 60 * 24 * 30

const NO_SITES: SiteSummary[] = []

export type SiteContextValue = {
  sites: SiteSummary[]
  siteId: string | null
  site: SiteSummary | null
  setSiteId: (id: string) => void
  isLoading: boolean
  failure: ApiFailure | null
  generatedAt: string | null
  total: number
  refetch: () => void
}

const SiteContext = createContext<SiteContextValue | null>(null)

export function SiteProvider({ children }: { children: React.ReactNode }) {
  const status = useAuthStore((s) => s.status)
  const inventory = useSites(status === 'authed')
  const sites = inventory.data?.rows ?? NO_SITES

  const [storedSiteId, _setSiteId] = useState<string | null>(() => getCookie(SITE_COOKIE) || null)

  // a cookie from another account must not point at a foreign site: an unknown id falls back to
  // the first readable site, derived here rather than written back in an effect
  const siteId = useMemo(() => {
    if (!sites.length) return storedSiteId
    return sites.some((s) => s.id === storedSiteId) ? storedSiteId : sites[0].id
  }, [sites, storedSiteId])

  useEffect(() => {
    if (siteId && siteId !== storedSiteId) setCookie(SITE_COOKIE, siteId, SITE_COOKIE_MAX_AGE)
  }, [siteId, storedSiteId])

  const setSiteId = useCallback((id: string) => {
    _setSiteId(id)
    setCookie(SITE_COOKIE, id, SITE_COOKIE_MAX_AGE)
  }, [])

  const failure = inventory.error ? toApiFailure(inventory.error) : null

  const value = useMemo<SiteContextValue>(
    () => ({
      sites,
      siteId,
      site: sites.find((s) => s.id === siteId) || null,
      setSiteId,
      isLoading: inventory.isLoading,
      failure,
      generatedAt: inventory.data?.generatedAt || null,
      total: inventory.data?.total ?? sites.length,
      refetch: () => void inventory.refetch(),
    }),
    // inventory.refetch is stable across renders
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sites, siteId, setSiteId, inventory.isLoading, inventory.data, inventory.refetch, failure]
  )

  return <SiteContext value={value}>{children}</SiteContext>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useSiteContext() {
  const ctx = useContext(SiteContext)
  if (!ctx) throw new Error('useSiteContext must be used within a SiteProvider')
  return ctx
}
