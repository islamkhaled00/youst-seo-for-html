/**
 * The classification, filter and sort rules of the Website SEO Audit.
 *
 * Every class is computed from fields `GET /api/v1/websites/:id/technical` already returns. No
 * score is recomputed here, no threshold is invented: the 41/71 bands are the product's own
 * (`scoreRating` in `server/api-v1.mjs`, mirrored by `scoreTone` in the Technical SEO screen).
 *
 * One page gets exactly one class. Precedence, highest first — the reason each page carries is
 * shown in the UI so a reader can see *why* it landed where it did:
 *
 *   1. unanalysed   analysis === null — the record has no stored analysis at all.
 *   2. unavailable  analysis exists but `scores.seo` is not a number — the assessment ran and
 *                   produced no SEO score (the record's own `scoring` block says why).
 *   3. critical     a technical defect that makes the page unindexable or invalid:
 *                     · `robots.noindex` true
 *                     · a stored JSON-LD block the engine validator rejects (`jsonLd.valid` false)
 *                     · an hreflang structural finding (`hreflang.ok` false; states other than
 *                       ok/good/not_applicable, e.g. a duplicate pair or a missing self-reference)
 *   4. seo          at least one stored assessment rated `bad`, or an SEO score in the bad band
 *                   (≤ 40). A bad finding is a real problem whatever the average says.
 *   5. improve      no bad assessment and the SEO score is in the ok band (41–70).
 *   6. optimized    no bad assessment and the SEO score is in the good band (≥ 71).
 *
 * Indexability is read off `robots`: `noindex` when the record's own `isNoindex()` verdict is
 * true, `indexable` when a directive is stored and it is not noindex, and `unstated` when no
 * robots directive exists at all (the server emits nothing, which lets crawlers index by
 * default — the record states nothing, so the screen says nothing).
 */
import type { AuditCheck, AuditRow, JsonLdIssue } from './api'

export const CLASS_IDS = ['critical', 'seo', 'improve', 'optimized', 'unanalysed', 'unavailable'] as const
export type AuditClassId = (typeof CLASS_IDS)[number]

export const INDEXABILITY_IDS = ['noindex', 'unstated', 'indexable'] as const
export type Indexability = (typeof INDEXABILITY_IDS)[number]

export const SORT_IDS = ['score', 'readability', 'problems', 'analysed', 'indexability', 'page'] as const
export type SortId = (typeof SORT_IDS)[number]

/** States the engine uses for "nothing to report here" — never a defect. */
const nonDefectStates = new Set(['ok', 'good', 'not_applicable'])

export type TechnicalFinding = {
  /** stable within a page: `robots`, `jsonLd/<type>`, `hreflang/<id>` */
  key: string
  kind: 'robots' | 'jsonLd' | 'hreflang'
  state: string
  detail: string
  count?: number
}

export type AssessmentFinding = {
  key: string
  kind: 'seo' | 'readability'
  check: AuditCheck
}

export type ClassifiedPage = {
  row: AuditRow
  cls: AuditClassId
  /** the rules that fired, in precedence order — the UI prints them verbatim */
  reasons: string[]
  indexability: Indexability
  /** stored assessments rated `bad` (seo + readability) */
  bad: number
  /** assessments rated `ok` that actually carry a score */
  ok: number
  /** assessments the engine could not judge (`needs_site`, `not_applicable`, no score) */
  notAssessed: number
  technical: TechnicalFinding[]
  /** every non-good assessment, in the order the API returned them */
  findings: AssessmentFinding[]
  /** bad assessments + technical defects — the number the "problems" column and sort use */
  problems: number
}

export function classifyRow(row: AuditRow): ClassifiedPage {
  const technical = technicalFindings(row)
  const checks = assessments(row)
  const bad = checks.filter((c) => c.check.rating === 'bad').length
  const notAssessed = checks.filter((c) => !isScored(c.check)).length
  const ok = checks.filter((c) => c.check.rating === 'ok' && isScored(c.check)).length
  const seo = row.analysis?.scores.seo ?? null

  const reasons: string[] = []
  let cls: AuditClassId

  if (!row.analysis) {
    cls = 'unanalysed'
    reasons.push('no_analysis')
  } else if (typeof seo !== 'number') {
    cls = 'unavailable'
    reasons.push('no_score')
  } else if (technical.length > 0) {
    cls = 'critical'
    for (const finding of technical) reasons.push(finding.key)
  } else if (bad > 0) {
    cls = 'seo'
    reasons.push('bad_assessment')
  } else if (seo <= 40) {
    cls = 'seo'
    reasons.push('low_score')
  } else if (seo <= 70) {
    cls = 'improve'
    reasons.push('ok_score')
  } else {
    cls = 'optimized'
    reasons.push('good_score')
  }

  return {
    row,
    cls,
    reasons,
    indexability: indexabilityOf(row),
    bad,
    ok,
    notAssessed,
    technical,
    findings: checks.filter((c) => c.check.rating !== 'good'),
    problems: bad + technical.length,
  }
}

/** The record's robots verdict, using the server's own `noindex` flag. */
export function indexabilityOf(row: AuditRow): Indexability {
  if (row.robots.noindex) return 'noindex'
  return row.robots.value == null || row.robots.value === '' ? 'unstated' : 'indexable'
}

/**
 * Structural defects the endpoint reports. `hreflang.findings` always carries at least one entry
 * (`hreflang/inventory` with state `not_applicable` on a single-language page), so the state — not
 * the presence of the array — decides whether there is a defect.
 */
export function technicalFindings(row: AuditRow): TechnicalFinding[] {
  const out: TechnicalFinding[] = []

  if (row.robots.noindex) {
    out.push({
      key: 'robots',
      kind: 'robots',
      state: 'noindex',
      detail: row.robots.value || 'noindex',
    })
  }

  if (row.jsonLd.stored && !row.jsonLd.valid) {
    if (row.jsonLd.issues.length === 0) {
      out.push({ key: 'jsonLd/block', kind: 'jsonLd', state: 'invalid', detail: 'stored block', count: row.jsonLd.blocks })
    }
    for (const issue of row.jsonLd.issues) {
      out.push({
        key: 'jsonLd/' + issue.type,
        kind: 'jsonLd',
        state: issue.fatal ? 'fatal' : 'incomplete',
        detail: jsonLdDetail(issue),
      })
    }
  }

  if (row.hreflang.ok === false) {
    for (const finding of row.hreflang.findings) {
      if (nonDefectStates.has(finding.state)) continue
      out.push({
        key: 'hreflang/' + finding.id,
        kind: 'hreflang',
        state: finding.state,
        detail: finding.detail,
        count: finding.count,
      })
    }
    // The validator can refuse a list without emitting a finding row; the count is then the
    // only honest statement, so the problem string the endpoint sent is printed as-is.
    if (!out.some((f) => f.kind === 'hreflang') && row.hreflang.problems.length > 0) {
      for (const problem of row.hreflang.problems) {
        out.push({ key: 'hreflang/' + problem, kind: 'hreflang', state: 'invalid', detail: problem })
      }
    }
  }

  return out
}

function jsonLdDetail(issue: JsonLdIssue): string {
  if (issue.fatal) return issue.error || 'fatal'
  const missing = issue.missing || []
  return missing.length ? missing.join(', ') : 'incomplete'
}

/**
 * Whether the engine actually judged this row. `needs_site` and `not_applicable` are the engine
 * saying "I cannot answer here" — those rows must never be counted as an improvement or a problem.
 */
export function isScored(check: AuditCheck): boolean {
  if (check.hasScore === false) return false
  return check.state !== 'needs_site' && check.state !== 'not_applicable'
}

/** All stored assessment rows of a page, SEO first, each tagged with its section. */
export function assessments(row: AuditRow): AssessmentFinding[] {
  const analysis = row.analysis
  if (!analysis) return []
  return [
    ...analysis.seo.map((check) => ({ key: 'seo/' + check.id, kind: 'seo' as const, check })),
    ...analysis.readability.map((check) => ({ key: 'readability/' + check.id, kind: 'readability' as const, check })),
  ]
}

export function summaryOf(pages: ClassifiedPage[]) {
  const counts: Record<AuditClassId, number> = {
    critical: 0,
    seo: 0,
    improve: 0,
    optimized: 0,
    unanalysed: 0,
    unavailable: 0,
  }
  const indexability: Record<Indexability, number> = { indexable: 0, noindex: 0, unstated: 0 }
  let bad = 0
  for (const page of pages) {
    counts[page.cls] += 1
    indexability[page.indexability] += 1
    bad += page.bad
  }
  return { counts, total: pages.length, indexability, noindex: indexability.noindex, bad }
}

export type FilterState = {
  cls: AuditClassId | 'all'
  indexability: Indexability | 'all'
  text: string
  sort: SortId
  dir: 'asc' | 'desc'
}

export function filterPages(pages: ClassifiedPage[], filter: FilterState): ClassifiedPage[] {
  const needle = filter.text.trim().toLowerCase()
  return pages.filter((page) => {
    if (filter.cls !== 'all' && page.cls !== filter.cls) return false
    if (filter.indexability !== 'all' && page.indexability !== filter.indexability) return false
    if (!needle) return true
    const haystack = [page.row.title.value || '', page.row.url || '', page.row.id, page.row.locale || '']
    return haystack.join(' ').toLowerCase().includes(needle)
  })
}

const indexabilityRank: Record<Indexability, number> = { noindex: 0, unstated: 1, indexable: 2 }

/**
 * Sort a filtered list. Null values always sort last in a given direction — an absent score is
 * not a low score, and pretending it is would put unanalysed pages at the top of every list.
 */
export function sortPages(pages: ClassifiedPage[], sort: SortId, dir: 'asc' | 'desc'): ClassifiedPage[] {
  const sign = dir === 'asc' ? 1 : -1
  const valueOf = (page: ClassifiedPage): number | string | null => {
    switch (sort) {
      case 'score':
        return page.row.analysis?.scores.seo ?? null
      case 'readability':
        return page.row.analysis?.scores.readability ?? null
      case 'problems':
        return page.problems
      case 'analysed': {
        const at = page.row.analyzedAt
        return at ? Date.parse(at) : null
      }
      case 'indexability':
        return indexabilityRank[page.indexability]
      case 'page':
        return (page.row.title.value || page.row.url || page.row.id).toLowerCase()
      default:
        return null
    }
  }

  // A column sorts by that column and nothing else: grouping by class first would put a 63 above a
  // 71 under "sort by SEO score", which is exactly the kind of quiet lie this screen avoids. A page
  // without a score sorts last in both directions because "no number" is not "a low number".
  return [...pages].sort((a, b) => {
    const va = valueOf(a)
    const vb = valueOf(b)
    if (va === null && vb === null) return a.row.id.localeCompare(b.row.id)
    if (va === null) return 1
    if (vb === null) return -1
    if (typeof va === 'string' || typeof vb === 'string') {
      return sign * String(va).localeCompare(String(vb))
    }
    if (va === vb) return a.row.id.localeCompare(b.row.id)
    return sign * (va - vb)
  })
}

/** The anchor id of one finding, stable across renders and safe in a URL fragment. */
export function findingAnchor(pageId: string, key: string): string {
  return 'finding-' + pageId + '-' + key.replace(/[^a-zA-Z0-9_-]+/g, '_')
}

/** `scope:id` — the value carried in `?finding=`. The key already has that shape. */
export function findingParam(pageId: string, key: string): string {
  return pageId + '::' + key
}

export function parseFindingParam(value: string | undefined): { pageId: string; key: string } | null {
  if (!value) return null
  const split = value.indexOf('::')
  if (split <= 0) return null
  return { pageId: value.slice(0, split), key: value.slice(split + 2) }
}
