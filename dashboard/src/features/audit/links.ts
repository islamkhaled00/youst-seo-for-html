/**
 * Two links/colours the audit table and its rows share. They live in their own module so the
 * component file exports components only (react-refresh), and so the editor URL is written down
 * exactly once.
 */

/** The product's own `/editor` surface, opened on this website and this page in the UI language. */
export function editorHref(siteId: string | null, pageId: string, lang: 'ar' | 'en'): string {
  const params = new URLSearchParams()
  if (siteId) params.set('site', siteId)
  params.set('page', pageId)
  params.set('lang', lang)
  return '/editor?' + params.toString()
}

/** The product's own score bands (server/api-v1.mjs `scoreRating`, mirrored by scoreTone in Technical SEO). */
export function scoreTone(score: number | null): string {
  if (score == null) return 'text-muted-foreground'
  if (score >= 71) return 'text-status-good'
  if (score >= 41) return 'text-status-warning'
  return 'text-status-bad'
}
