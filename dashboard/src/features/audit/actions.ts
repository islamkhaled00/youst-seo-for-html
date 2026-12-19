/**
 * The two writes the audit screen can actually perform, and nothing else.
 *
 * The audit is a read-only classification of stored records — with one exception per axis, both
 * through routes this build really serves:
 *
 *   • CONTENT ANALYSIS: `POST /api/admin/sites/:wid/bulk-analysis` is the only route that *persists*
 *     an analysis (`runBulkAnalysis` → `store.put`). The per-page analysis route the editor uses
 *     (`POST /api/v1/websites/:wid/pages/:pid/analysis`) computes and returns an analysis but writes
 *     nothing, so calling it here and refetching would leave the row unchanged — a fake "re-ran".
 *     The bulk route is website-scoped and bounded; its response names every page it analysed, and
 *     that list is what the screen reports.
 *
 *   • INDEXING DIRECTIVE: `PUT /api/v1/websites/:wid/pages/:pid` accepts `robots` among its
 *     documented fields, with `If-Match: "v<version>"` for optimistic concurrency. That is the only
 *     field this screen writes, and only from an explicit «معاينة الإصلاح» confirmation.
 *
 * Everything else the audit shows is a read. A finding whose fix has no route says so instead of
 * offering a button that cannot work.
 */
import { post, put } from '@/lib/api'

export type BulkAnalysisResponse = {
  websiteId: string
  analysed: { id: string; url: string | null; seo: number | null; readability: number | null; language: string; ms: number }[]
  skipped: { id: string; url: string | null; reason: string }[]
  errors: { id: string; url: string | null; reason: string; message?: string }[]
  done: boolean
  remaining: number
  eligible: number
  limits: { maxPages: number; maxConcurrency: number; pageLimit: number; concurrency: number }
  totals: { pages: number; analysedBefore: number; analysedNow: number; skipped: number; errors: number }
}

/**
 * Re-run the product's analysis for this website, refreshing stored analyses when `includeAnalysed`.
 *
 * `maxPages` is clamped by the server; the caller reads `limits.pageLimit` back from the response
 * rather than assuming the request was honoured.
 */
export function runSiteAnalysis(
  siteId: string,
  body: { maxPages?: number; concurrency?: number; includeAnalysed?: boolean } = {}
) {
  return post<BulkAnalysisResponse>('/admin/sites/' + encodeURIComponent(siteId) + '/bulk-analysis', {
    maxPages: body.maxPages ?? 25,
    concurrency: body.concurrency ?? 2,
    includeAnalysed: body.includeAnalysed === true,
  })
}

/** Write one indexing directive onto one page record (`null` removes it). */
export function writePageRobots(
  siteId: string,
  pageId: string,
  robots: string | null,
  version: number | null
) {
  return put<{ record: { id: string; version: number; robots: string | null }; revision?: string }>(
    '/v1/websites/' + encodeURIComponent(siteId) + '/pages/' + encodeURIComponent(pageId),
    { robots },
    version === null ? undefined : { headers: { 'if-match': '"v' + version + '"' } }
  )
}
