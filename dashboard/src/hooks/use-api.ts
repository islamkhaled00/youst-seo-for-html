import { useQuery } from '@tanstack/react-query'
import { get, toApiFailure } from '@/lib/api'
import type {
  GithubInstallation,
  PageDetail,
  PagesResponse,
  RevisionRow,
  SiteDetail,
  SitesInventory,
  SiteSettings,
} from '@/lib/types'

/** One place for query keys so a refetch after a mutation is never guessed. */
export const qk = {
  sites: ['sites'] as const,
  site: (id: string) => ['site', id] as const,
  pages: (id: string) => ['pages', id] as const,
  page: (id: string, pid: string) => ['page', id, pid] as const,
  pageRevisions: (id: string, pid: string) => ['page-revisions', id, pid] as const,
  settings: (id: string) => ['settings', id] as const,
  installations: ['installations'] as const,
  health: ['health'] as const,
}

/** 401/403 are answers, not transient errors: retrying them just hides the truth. */
function retry(count: number, error: unknown) {
  const failure = toApiFailure(error)
  if (failure.status === 401 || failure.status === 403 || failure.status === 404) return false
  return count < 2
}

const shared = { retry, staleTime: 10_000, refetchOnWindowFocus: false } as const

export function useSites(enabled: boolean) {
  return useQuery({
    ...shared,
    queryKey: qk.sites,
    queryFn: () => get<SitesInventory>('/admin/sites?limit=100'),
    enabled,
  })
}

export function useSiteDetail(siteId: string | null) {
  return useQuery({
    ...shared,
    queryKey: qk.site(siteId || 'none'),
    queryFn: () => get<SiteDetail>('/admin/sites/' + encodeURIComponent(siteId as string)),
    enabled: !!siteId,
  })
}

export function usePages(siteId: string | null) {
  return useQuery({
    ...shared,
    queryKey: qk.pages(siteId || 'none'),
    queryFn: () =>
      get<PagesResponse>('/v1/websites/' + encodeURIComponent(siteId as string) + '/pages?limit=500'),
    enabled: !!siteId,
  })
}

export function usePage(siteId: string | null, pageId: string | null) {
  return useQuery({
    ...shared,
    queryKey: qk.page(siteId || 'none', pageId || 'none'),
    queryFn: () =>
      get<PageDetail>(
        '/v1/websites/' + encodeURIComponent(siteId as string) + '/pages/' + encodeURIComponent(pageId as string)
      ),
    enabled: !!siteId && !!pageId,
  })
}

export function usePageRevisions(siteId: string | null, pageId: string | null) {
  return useQuery({
    ...shared,
    queryKey: qk.pageRevisions(siteId || 'none', pageId || 'none'),
    queryFn: () =>
      get<{ rows: RevisionRow[]; total?: number }>(
        '/v1/websites/' +
          encodeURIComponent(siteId as string) +
          '/pages/' +
          encodeURIComponent(pageId as string) +
          '/revisions'
      ),
    enabled: !!siteId && !!pageId,
  })
}

export function useSiteSettings(siteId: string | null) {
  return useQuery({
    ...shared,
    queryKey: qk.settings(siteId || 'none'),
    queryFn: () =>
      get<{ settings: SiteSettings } | SiteSettings>(
        '/v1/websites/' + encodeURIComponent(siteId as string) + '/settings'
      ),
    enabled: !!siteId,
  })
}

export function useInstallations() {
  return useQuery({
    ...shared,
    queryKey: qk.installations,
    queryFn: () => get<{ rows?: GithubInstallation[] }>('/v1/github/installations'),
  })
}

export function useHealth() {
  return useQuery({
    ...shared,
    queryKey: qk.health,
    queryFn: () => get<{ status: string; uptimeSec: number }>('/v1/health'),
    retry: false,
  })
}
