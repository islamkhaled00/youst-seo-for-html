/**
 * The two reads this section owns.
 *
 * They live here, not in `hooks/use-api.ts`, because both endpoints belong to one feature and the
 * shared hook module is edited by other sections of the dashboard. Same client, same retry rule:
 * a 401/403/404 is the server's answer, so retrying it would only hide the truth.
 */
import { useQuery } from '@tanstack/react-query'
import { get, toApiFailure } from '@/lib/api'
import type { ContentIntelResponse, LinksResponse } from './types'

const qk = {
  contentIntel: (siteId: string | null) => ['content-intel', siteId || 'none'] as const,
  links: (siteId: string | null) => ['links', siteId || 'none'] as const,
}

function retry(count: number, error: unknown) {
  const failure = toApiFailure(error)
  if (failure.status === 401 || failure.status === 403 || failure.status === 404) return false
  return count < 2
}

const shared = { retry, staleTime: 10_000, refetchOnWindowFocus: false } as const

export function useContentIntel(siteId: string | null) {
  return useQuery({
    ...shared,
    queryKey: qk.contentIntel(siteId),
    queryFn: () =>
      get<ContentIntelResponse>(
        '/v1/websites/' + encodeURIComponent(siteId as string) + '/content-intel'
      ),
    enabled: !!siteId,
  })
}

export function useLinkLedger(siteId: string | null) {
  return useQuery({
    ...shared,
    queryKey: qk.links(siteId),
    queryFn: () =>
      get<LinksResponse>('/v1/websites/' + encodeURIComponent(siteId as string) + '/links'),
    enabled: !!siteId,
  })
}
