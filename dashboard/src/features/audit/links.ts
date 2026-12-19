/**
 * The links and colours the audit table and its rows share. They live in their own module so the
 * component file exports components only (react-refresh), and so the studio URL is written down
 * exactly once.
 *
 * The old `editorHref()` pointed at `/editor` — the standalone legacy editor, served in the
 * dashboard at `/admin/app/editor`. Every page-level action on this screen now opens the Content
 * Studio for the same website and the same page (`/studio/$siteId/$pageId`), which is the route
 * this build serves for editing a page; `studioHref` in `fixes.ts` is that one definition.
 */
import { bandOf } from './classify'
import { studioHref } from './fixes'

/** The Content Studio for exactly this website and page, or null when there is no website. */
export function pageStudioHref(siteId: string | null, pageId: string): string | null {
  // Without a website there is no studio route to build: `/studio//<page>` would be a broken URL,
  // so the caller renders the page record instead of a dead link.
  return siteId ? studioHref(siteId, pageId) : null
}

/**
 * The product's own score bands (server/api-v1.mjs `scoreRating`), shared with `bandOf` so the
 * table cell and the summary cards cannot disagree about 40, 41, 70 or 71.
 */
export function scoreTone(score: number | null): string {
  const band = bandOf(score)
  if (band === null) return 'text-muted-foreground'
  if (band === 'good') return 'text-status-good'
  if (band === 'ok') return 'text-status-warning'
  return 'text-status-bad'
}
