/**
 * The classification rules of the Website SEO Audit — three independent axes, never one label.
 *
 * The previous model forced every page into a single class, so a page that had never been
 * analysed *and* carried `noindex` could only be described as one of the two. Those are different
 * facts about different things, and reporting one of them is reporting the wrong answer:
 *
 *   1. CONTENT ANALYSIS — did the engine look at this page's content, and what did it say?
 *        unanalysed  the record carries no stored analysis at all
 *        unscored    an analysis is stored but carries no numeric SEO score (its own `scoring`
 *                    block says why — `needs_site`, an excluded check, an unavailable engine)
 *        scored      a number is stored; `bandOf()` puts it in the product's own band
 *                    (≥ 71 good · 41–70 ok · ≤ 40 bad — `scoreRating` in server/api-v1.mjs,
 *                    mirrored by `scoreTone`). Bad *assessments* are counted separately and are
 *                    never erased by a high average: a 85 with one bad note shows both.
 *   2. INDEXING DIRECTIVES — what the record tells crawlers: `noindex`, `indexable`, or no
 *        directive stored at all (`unstated`; the server emits nothing and crawlers index by
 *        default, so the screen states nothing). Read from the record's robots field — the same
 *        field `/sitemap.xml` excludes on. A directive is a decision, not a defect.
 *   3. TECHNICAL ISSUES — structural defects the engine's validators put on the record: a stored
 *        JSON-LD block `validateLd()` rejects, or a structural hreflang finding.
 *
 * Every input is a field `GET /api/v1/websites/:wid/technical` already returns. No score is
 * recomputed here and no threshold is invented.
 */
import type { AuditCheck, AuditRow, JsonLdIssue } from './api'

export const ANALYSIS_IDS = ['unanalysed', 'unscored', 'bad', 'ok', 'good'] as const
/** what the analysis filter accepts: a state, or one of the three score bands */
export type AnalysisFilter = (typeof ANALYSIS_IDS)[number]

export type AnalysisState = 'unanalysed' | 'unscored' | 'scored'
export type Band = 'bad' | 'ok' | 'good'

export const INDEXABILITY_IDS = ['noindex', 'unstated', 'indexable'] as const
export type Indexability = (typeof INDEXABILITY_IDS)[number]

export const TECHNICAL_FILTER_IDS = ['issues', 'clean'] as const
export type TechnicalFilter = (typeof TECHNICAL_FILTER_IDS)[number]

export const SORT_IDS = ['score', 'readability', 'problems', 'analysed', 'indexability', 'page'] as const
export type SortId = (typeof SORT_IDS)[number]

/** States the engine uses for "nothing to report here" — never a defect. */
const nonDefectStates = new Set(['ok', 'good', 'not_applicable'])

/**
 * The product's own score bands. 40 is bad, 41 is ok, 70 is ok, 71 is good — the same three-way
 * cut the server makes (`scoreRating`), so the audit and the API cannot disagree about a boundary.
 */
export function bandOf(score: number | null | undefined): Band | null {
  if (typeof score !== 'number' || !Number.isFinite(score)) return null
  if (score >= 71) return 'good'
  if (score >= 41) return 'ok'
  return 'bad'
}

export type DirectiveFinding = {
  key: 'robots'
  /** the directive stored on the record, verbatim */
  value: string
  state: 'noindex'
}

export type TechnicalFinding = {
  /** stable within a page: `jsonLd/<type>`, `hreflang/<id>` */
  key: string
  kind: 'jsonLd' | 'hreflang'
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
  analysisState: AnalysisState
  /** only when `analysisState === 'scored'` */
  band: Band | null
  indexability: Indexability
  /** indexing directives that are not the default: currently `noindex` */
  directives: DirectiveFinding[]
  /** stored JSON-LD / hreflang defects — never the indexing directive */
  technical: TechnicalFinding[]
  /** stored assessments rated `bad` (seo + readability) */
  bad: number
  /** assessments rated `ok` that actually carry a score */
  ok: number
  /** assessments the engine could not judge (`needs_site`, `not_applicable`, no score) */
  notAssessed: number
  /** every non-good assessment, in the order the API returned them */
  findings: AssessmentFinding[]
  /** bad assessments + directives + technical defects — the number the "findings" column uses */
  problems: number
  /** the rule ids that explain the three axes, printed verbatim by the findings panel */
  reasons: string[]
}

export function classifyRow(row: AuditRow): ClassifiedPage {
  const technical = technicalFindings(row)
  const directives = directiveFindings(row)
  const checks = assessments(row)
  const bad = checks.filter((c) => c.check.rating === 'bad').length
  const notAssessed = checks.filter((c) => !isScored(c.check)).length
  const ok = checks.filter((c) => c.check.rating === 'ok' && isScored(c.check)).length
  const seo = row.analysis?.scores.seo ?? null
  const band = bandOf(seo)

  const analysisState: AnalysisState = !row.analysis
    ? 'unanalysed'
    : typeof seo === 'number'
      ? 'scored'
      : 'unscored'

  const reasons: string[] = []
  if (analysisState === 'unanalysed') reasons.push('no_analysis')
  else if (analysisState === 'unscored') reasons.push('no_score')
  else {
    // A high score never cancels a bad note, and a bad note never hides a good score: both rule
    // ids are emitted, and the panel prints both.
    if (bad > 0) reasons.push('bad_assessment')
    reasons.push(band === 'bad' ? 'low_score' : band === 'ok' ? 'ok_score' : 'good_score')
  }
  for (const directive of directives) reasons.push(directive.key)
  for (const finding of technical) reasons.push(finding.key)

  return {
    row,
    analysisState,
    band,
    indexability: indexabilityOf(row),
    directives,
    technical,
    bad,
    ok,
    notAssessed,
    findings: checks.filter((c) => c.check.rating !== 'good'),
    problems: bad + directives.length + technical.length,
    reasons,
  }
}

/** The record's robots verdict, using the server's own `noindex` flag. */
export function indexabilityOf(row: AuditRow): Indexability {
  if (row.robots.noindex) return 'noindex'
  return row.robots.value == null || row.robots.value === '' ? 'unstated' : 'indexable'
}

/**
 * Indexing directives are their own axis. `noindex` is a *directive*, not a technical defect: it is
 * a decision somebody took, and it is reported next to — never instead of — the analysis state.
 * A record with no robots value emits nothing here; the badge says `unstated`.
 */
export function directiveFindings(row: AuditRow): DirectiveFinding[] {
  if (!row.robots.noindex) return []
  return [{ key: 'robots', value: row.robots.value || 'noindex', state: 'noindex' }]
}

/**
 * Structural defects the endpoint reports. `hreflang.findings` always carries at least one entry
 * (`hreflang/inventory` with state `not_applicable` on a single-language page), so the state — not
 * the presence of the array — decides whether there is a defect.
 */
export function technicalFindings(row: AuditRow): TechnicalFinding[] {
  const out: TechnicalFinding[] = []
  const hreflangStart = out.length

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
    if (out.length === hreflangStart && row.hreflang.problems.length > 0) {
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
  const bands: Record<Band, number> = { bad: 0, ok: 0, good: 0 }
  const indexability: Record<Indexability, number> = { indexable: 0, noindex: 0, unstated: 0 }
  let unanalysed = 0
  let unscored = 0
  let scored = 0
  let badAssessments = 0
  let technicalPages = 0
  let directivePages = 0
  for (const page of pages) {
    if (page.analysisState === 'unanalysed') unanalysed += 1
    else if (page.analysisState === 'unscored') unscored += 1
    else {
      scored += 1
      if (page.band) bands[page.band] += 1
    }
    indexability[page.indexability] += 1
    badAssessments += page.bad
    if (page.technical.length > 0) technicalPages += 1
    if (page.directives.length > 0) directivePages += 1
  }
  return {
    total: pages.length,
    unanalysed,
    unscored,
    scored,
    bands,
    indexability,
    noindex: indexability.noindex,
    badAssessments,
    technicalPages,
    directivePages,
  }
}

export type FilterState = {
  analysis: AnalysisFilter | 'all'
  indexability: Indexability | 'all'
  technical: TechnicalFilter | 'all'
  text: string
  sort: SortId
  dir: 'asc' | 'desc'
}

/** Does one page pass one analysis-filter value? The bands apply to scored pages only. */
export function matchesAnalysis(page: ClassifiedPage, filter: AnalysisFilter | 'all'): boolean {
  if (filter === 'all') return true
  if (filter === 'unanalysed') return page.analysisState === 'unanalysed'
  if (filter === 'unscored') return page.analysisState === 'unscored'
  return page.analysisState === 'scored' && page.band === filter
}

export function filterPages(pages: ClassifiedPage[], filter: FilterState): ClassifiedPage[] {
  const needle = filter.text.trim().toLowerCase()
  return pages.filter((page) => {
    if (!matchesAnalysis(page, filter.analysis)) return false
    if (filter.indexability !== 'all' && page.indexability !== filter.indexability) return false
    if (filter.technical === 'issues' && page.technical.length === 0) return false
    if (filter.technical === 'clean' && page.technical.length > 0) return false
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

  // A column sorts by that column and nothing else: grouping by state first would put a 63 above a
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
