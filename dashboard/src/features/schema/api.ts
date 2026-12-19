/**
 * Schema preview — generated on demand by the server's existing `buildSchema`.
 *
 *   POST /api/v1/websites/:id/pages/:pid/schema/preview   schema.read
 *
 * The answer carries `preview` (built now), `saved` (the block stored on the record, or null) and
 * `wrote: false`. The client renders the two side by side; it never writes either.
 */
import { useMutation } from '@tanstack/react-query'
import { post } from '@/lib/api'

export type SchemaPreviewResponse = {
  wrote: false
  websiteId: string
  pageId: string
  source: { generator: string; origin: string; recordRevision: number }
  saved: Record<string, unknown> | null
  preview: Record<string, unknown>
}

export function useSchemaPreview(siteId: string | null) {
  return useMutation({
    mutationFn: (pageId: string) =>
      post<SchemaPreviewResponse>(
        '/v1/websites/' + encodeURIComponent(siteId as string) + '/pages/' + encodeURIComponent(pageId) + '/schema/preview',
        {}
      ),
  })
}
