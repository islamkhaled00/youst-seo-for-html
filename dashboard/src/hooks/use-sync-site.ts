import { useEffect } from 'react'
import { z } from 'zod'
import { useSiteContext } from '@/context/site-provider'

/** Search params shared by the page, revision, editor and settings routes. */
export const siteSearchSchema = z.object({
  site: z.string().optional(),
  page: z.string().optional(),
})

/**
 * Adopt a website id that arrived in the URL (a deep link, or a page picked from the palette
 * for another site) as the current selection, so the sidebar never disagrees with the screen.
 */
export function useSyncSiteFromSearch(site: string | undefined) {
  const { siteId, setSiteId, sites } = useSiteContext()
  useEffect(() => {
    if (!site || site === siteId) return
    if (!sites.some((s) => s.id === site)) return
    setSiteId(site)
  }, [site, siteId, setSiteId, sites])
}
