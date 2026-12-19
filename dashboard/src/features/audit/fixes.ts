/**
 * What a finding *is*, *where* it lives, and *what can be done about it* — one shape for the three
 * axes the audit reports.
 *
 * Every finding row on the screen prints three things, in this order:
 *
 *   what was discovered   the field the endpoint returned and the value it carried (the server's
 *                         own message where the engine wrote one);
 *   where                 the part of the page / record that produced it: a `<head>` element of the
 *                         site file, a JSON-LD block, the record's analysis, or a content section;
 *   the action            «تحليل الآن» (run the product's persisted analysis), «فتح الموضع» (open
 *                         that page in the Content Studio for the same site+page) and
 *                         «معاينة الإصلاح» (a preview of the exact change, and — only when a route
 *                         really writes that field — the write itself).
 *
 * The preview never promises a fix the build cannot perform: `route: null` plus `unavailable`
 * is the honest answer for a field with no write route, and the dialog prints that sentence with
 * the reason instead of a disabled button that explains nothing.
 */
import type { ClassifiedPage } from './classify'

/** The studio route for exactly this website and page (`/studio/$siteId/$pageId`). */
export function studioHref(siteId: string, pageId: string): string {
  return '/studio/' + encodeURIComponent(siteId) + '/' + encodeURIComponent(pageId)
}

/** `https://site/about/` → `about/index.html`; `/products` → `products/index.html`. */
export function fileOfUrl(url: string | null): string {
  const path = (() => {
    const value = String(url || '')
    if (!value) return '/'
    try {
      return new URL(value).pathname
    } catch {
      return value.startsWith('/') ? value : '/' + value
    }
  })()
  const clean = path.replace(/^\/+/, '')
  if (!clean) return 'index.html'
  if (/\.[a-z0-9]{2,5}$/i.test(clean)) return clean
  return clean.replace(/\/+$/, '') + '/index.html'
}

export type PreviewChange = { field: string; from: string; to: string }

export type FixPreview = {
  /** the axis the finding belongs to */
  kind: 'analysis' | 'directive' | 'technical'
  /** what was discovered, one sentence, built from the record's own values */
  discovered: string
  /** where it lives — a `<head>` element, a stored block, the analysis, a content section */
  where: string
  /** the field-level change, when there is one to make */
  change: PreviewChange | null
  /** the route that would write it, verbatim, or null when this build has no such route */
  route: string | null
  /** the exact body the UI would send — null when nothing is sent */
  payload: unknown
  /** why no write is offered; printed instead of a button that cannot work */
  unavailable: string | null
  /** the honest limit of a write that only touches the record, never the site file */
  caveat: string | null
  /** the action this preview recommends */
  action: 'analyse' | 'studio' | 'none'
}

/**
 * Preview the fix for one directive finding (`robots` → `noindex`).
 *
 * The write is real: `PUT /api/v1/websites/:wid/pages/:pid` accepts `robots` among its documented
 * fields, and the record's own version is the `If-Match` tag. The value sent is an explicit
 * `index,follow` rather than `null`, because `null` makes the resolved directive fall back to the
 * website default — a fallback this screen cannot read, and therefore cannot promise.
 *
 * It corrects the RECORD, which is what the audit, the sitemap and `/robots.txt` read. The
 * `<meta name="robots">` in the site's own `<head>` is a different artefact and stays until the
 * file is edited; `caveat` says so instead of implying the live page changed.
 */
export function previewDirective(siteId: string, page: ClassifiedPage): FixPreview {
  const row = page.row
  return {
    kind: 'directive',
    discovered:
      'Crawlers are told not to index this page: the record\u2019s robots directive is \u201c' +
      (row.robots.value || 'noindex') +
      '\u201d.',
    where:
      '<meta name="robots"> · <head> · ' +
      fileOfUrl(row.url) +
      ' — and the same value on the stored record (state: ' +
      row.robots.state +
      ', from: ' +
      row.robots.from +
      ')',
    change: { field: 'robots', from: row.robots.value || 'noindex', to: 'index,follow' },
    route: 'PUT /api/v1/websites/' + siteId + '/pages/' + row.id,
    payload: { robots: 'index,follow' },
    unavailable: null,
    caveat:
      'this writes the page record — the field the audit, /sitemap.xml and /robots.txt read. The <meta name="robots"> tag inside ' +
      fileOfUrl(row.url) +
      ' is part of the site file and is not touched by this route; remove it there as well or the live page keeps telling crawlers not to index it.',
    action: 'studio',
  }
}

/** Preview the fix for one structural finding: JSON-LD and hreflang have no write route here. */
export function previewTechnical(page: ClassifiedPage, key: string): FixPreview {
  const row = page.row
  const finding = page.technical.find((one) => one.key === key)
  const kind = finding?.kind ?? 'jsonLd'
  return {
    kind: 'technical',
    discovered: finding
      ? finding.key + ' · ' + finding.state + ' — ' + finding.detail
      : key + ' — reported by the engine validator on this record',
    where:
      kind === 'jsonLd'
        ? '<script type="application/ld+json"> · <head> · ' + fileOfUrl(row.url)
        : '<link rel="alternate" hreflang> · <head> · ' + fileOfUrl(row.url),
    change: null,
    route: null,
    payload: null,
    caveat: null,
    unavailable:
      kind === 'jsonLd'
        ? 'the stored JSON-LD block is read by validateLd() but this build serves no route that rewrites a schema block; the block is edited in the site markup (or through the page\u2019s source), then the record is imported again'
        : 'hreflang is read from the stored record but this build serves no route that rewrites the alternate list; the list is edited in the site markup, then the record is imported again',
    action: 'studio',
  }
}

/**
 * Preview the action for an analysis finding.
 *
 * There is no "fix" to write: the record has no analysis (or no score), so the available action is
 * to run the product's own analysis, which persists its result onto the record.
 */
export function previewAnalysis(siteId: string, page: ClassifiedPage): FixPreview {
  const row = page.row
  const scored = page.analysisState === 'scored'
  return {
    kind: 'analysis',
    discovered:
      page.analysisState === 'unanalysed'
        ? 'No analysis is stored on this record: there is no score and no assessment row to read.'
        : page.analysisState === 'unscored'
          ? 'An analysis is stored but produced no numeric SEO score (its scoring block records why).'
          : 'The stored analysis rated at least one assessment bad' +
            (row.analysis?.scores.seo == null ? '' : ' while the SEO score is ' + row.analysis?.scores.seo) +
            '.',
    where:
      'stored analysis · POST /api/admin/sites/:wid/bulk-analysis writes it onto the page record' +
      (scored ? ' · last written ' + (row.analyzedAt || '—') : ''),
    change: null,
    route: 'POST /api/admin/sites/' + siteId + '/bulk-analysis',
    payload: { maxPages: 25, concurrency: 2, includeAnalysed: scored },
    unavailable: null,
    caveat: null,
    action: 'analyse',
  }
}

/** Preview for one assessment row the analysis rated bad or ok (a content change, not a field). */
export function previewAssessment(page: ClassifiedPage, key: string, rating: string): FixPreview {
  const row = page.row
  const check = [...(row.analysis?.seo ?? []), ...(row.analysis?.readability ?? [])].find(
    (one) => key.endsWith('/' + one.id)
  )
  return {
    kind: 'analysis',
    discovered:
      key + ' was rated ' + rating + (check?.text ? ': ' + check.text : '.'),
    where:
      'content of ' + fileOfUrl(row.url) + ' (the section this check measured) · the stored analysis reads the body that was published when it ran',
    change: check
      ? {
          field: key,
          from: check.score == null ? '—' : String(check.score),
          to: rating === 'bad' ? 'the section this check measured has to change' : 'an editorial improvement',
        }
      : null,
    route: null,
    payload: null,
    unavailable:
      'this build has no route that rewrites one content section from the audit; the text is edited in the Content Studio and published, then the analysis is run again',
    caveat: null,
    action: 'studio',
  }
}


/**
 * Where one finding lives, as a single sentence the row prints.
 *
 * "Where" is a fact about the artefact, not about the screen: the `<head>` element of the site file,
 * the stored analysis, or the content section a check measured. Every string here names a real
 * artefact (the file is derived from the page's own URL) so a reader can go and look.
 */
export function whereFor(
  page: ClassifiedPage,
  kind: 'analysis' | 'directive' | 'technical',
  key: string
): string {
  const row = page.row
  const file = fileOfUrl(row.url)
  if (kind === 'directive') return '<meta name="robots"> · <head> · ' + file
  if (kind === 'technical') {
    return key.startsWith('hreflang/')
      ? '<link rel="alternate" hreflang> · <head> · ' + file
      : '<script type="application/ld+json"> · <head> · ' + file
  }
  if (key === 'no_analysis' || key === 'no_score') {
    return 'stored analysis · page record ' + row.id + ' (nothing is stored yet)'
  }
  return 'content section · ' + file + ' · check ' + key
}
