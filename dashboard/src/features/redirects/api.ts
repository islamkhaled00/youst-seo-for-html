/**
 * The redirect reads this section owns — and the one answer it refuses to dress up.
 *
 * `GET /api/v1/redirects` is a declared stub in this product: `server/api-v1.mjs` registers GET and
 * POST `/redirects` as an explicit `501 NOT_IMPLEMENTED` with no data and no tenant scope, tested
 * as such in `tests/m6-row18.test.mjs`. This module therefore asks that route what it answers and
 * reports the answer verbatim; it never pretends to have read a redirect rule.
 *
 * The one redirect-relevant fact the product does store is a page's own prior URLs
 * (`record.historicalUrls`, written by `packages/youst-store/src/base-store.mjs` when a page's URL
 * changes). Those are read here through two routes that already exist — `/websites/:id/links`
 * (which reports how many prior URLs each page keeps) and `/websites/:id/pages/:pid` (which returns
 * the list) — so this screen shows real stored values and invents neither a rule nor a row.
 */
import { useQueries, useQuery } from '@tanstack/react-query'
import { get, toApiFailure, type ApiFailure } from '@/lib/api'
import { useLinkLedger } from '@/features/content/data'

/** How many page records this screen will open to list their prior URLs. */
export const PRIOR_URL_HYDRATION_CAP = 24

export type RedirectRouteAnswer =
  | {
      state: 'not_implemented'
      status: number
      code: string
      message: string
      requestId: string | null
    }
  | { state: 'answered'; status: number }
  | { state: 'refused'; failure: ApiFailure }

/**
 * Ask the API's own `/redirects` resource what it answers.
 *
 * A 501 is the product's declared answer, not a fault, so it is returned as a value — the UI can
 * then quote the server's code and message instead of painting a red error. Any other failure is
 * kept as a failure: "could not ask" and "not implemented" are different facts.
 */
export async function fetchRedirectRoute(): Promise<RedirectRouteAnswer> {
  try {
    await get<unknown>('/v1/redirects')
    return { state: 'answered', status: 200 }
  } catch (error) {
    const failure = toApiFailure(error)
    if (failure.status === 501 && failure.code === 'NOT_IMPLEMENTED') {
      return {
        state: 'not_implemented',
        status: failure.status,
        code: failure.code,
        message: failure.message,
        requestId: failure.requestId ?? null,
      }
    }
    return { state: 'refused', failure }
  }
}

/**
 * The prior URLs one page record keeps, exactly as stored.
 *
 * A record that keeps no array answers an empty list: the array is normalised, never synthesised.
 */
export async function fetchPriorUrls(siteId: string, pageId: string): Promise<string[]> {
  const body = await get<{ record?: { historicalUrls?: unknown } }>(
    '/v1/websites/' + encodeURIComponent(siteId) + '/pages/' + encodeURIComponent(pageId)
  )
  const raw = body?.record?.historicalUrls
  if (!Array.isArray(raw)) return []
  return raw.filter((u): u is string => typeof u === 'string' && u.length > 0)
}

export function useRedirectRoute() {
  return useQuery({
    queryKey: ['redirects-route-answer'],
    queryFn: fetchRedirectRoute,
    // the answer is a property of the server build, not of the data: no point retrying a 501
    retry: false,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  })
}

export type PriorUrlRow = {
  id: string
  url: string
  title: string
  /** how many prior URLs the links adapter says this record keeps */
  kept: number
  /** the URLs themselves, once the record has been opened; null while loading or on failure */
  urls: string[] | null
  failed: boolean
}

/**
 * The prior-URL inventory: pages whose record keeps at least one former URL, with the URLs read
 * from the record itself.
 *
 * The count comes from one call to `/websites/:id/links`; the values need one call per record, so
 * at most `PRIOR_URL_HYDRATION_CAP` records are opened and the rest are reported as not fetched.
 * Nothing is inferred for a record that was not opened.
 */
export function usePriorUrlInventory(siteId: string | null) {
  const ledger = useLinkLedger(siteId)
  const pages = ledger.data?.pages ?? []
  const withHistory = pages.filter((page) => page.previousUrls > 0)
  const opened = withHistory.slice(0, PRIOR_URL_HYDRATION_CAP)

  const details = useQueries({
    queries: opened.map((page) => ({
      queryKey: ['redirects-prior-urls', siteId, page.id],
      queryFn: () => fetchPriorUrls(siteId as string, page.id),
      enabled: !!siteId,
      retry: false,
      staleTime: 60_000,
      refetchOnWindowFocus: false,
    })),
  })

  const rows: PriorUrlRow[] = opened.map((page, index) => {
    const query = details[index]
    return {
      id: page.id,
      url: page.url,
      title: page.title,
      kept: page.previousUrls,
      urls: query?.data ?? null,
      failed: !!query?.error,
    }
  })

  const totalPriorUrls = details.reduce((sum, query) => sum + (query.data?.length ?? 0), 0)

  return {
    ledger,
    rows,
    /** pages whose record keeps at least one prior URL, according to the links adapter */
    pagesWithHistory: withHistory.length,
    /** pages actually returned by the links adapter */
    pagesRead: pages.length,
    /** true while at least one record is still being opened */
    loading: details.some((query) => query.isLoading),
    totalPriorUrls,
    cap: PRIOR_URL_HYDRATION_CAP,
    notFetched: Math.max(0, withHistory.length - opened.length),
  }
}
