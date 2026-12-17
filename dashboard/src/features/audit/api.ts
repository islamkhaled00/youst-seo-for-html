/**
 * Data access for the Website SEO Audit.
 *
 * One endpoint feeds the whole screen:
 *
 *   GET /api/v1/websites/:wid/technical?limit=500
 *
 * It returns one row per STORED page of the selected website, carrying the record's own
 * technical fields (canonical, robots, hreflang, JSON-LD), the scores written by the stored
 * analysis, and every assessment row that analysis recorded (id, rating, score, state, text,
 * source). Nothing here re-scores a page and nothing synthesises a row: the classification in
 * `classify.ts` reads these fields and nothing else.
 *
 * `limit=500` matches the page list and the technical screen, so the audit never sees a
 * different page set from the rest of the dashboard. `hasMore` is surfaced, not hidden.
 */
import { get } from '@/lib/api'

/** One stored assessment row, exactly as the analysis route packed it. */
export type AuditCheck = {
  id: string
  rating: string | null
  score: number | null
  hasScore: boolean
  state: string | null
  text: string | null
  source: string | null
}

/** A structural finding the engine's validators put on the page record. */
export type HreflangFinding = {
  id: string
  state: string
  detail: string
  count?: number
}

export type JsonLdIssue = {
  type: string
  missing?: string[]
  fatal?: boolean
  error?: string
}

export type AuditRow = {
  id: string
  url: string | null
  status: string | null
  version: number | null
  contentType: string
  locale: string | null
  modifiedAt: string | null
  analyzedAt: string | null
  stale: boolean
  title: { value: string | null; length: number }
  description: { value: string | null; length: number }
  canonical: { value: string | null; state: string; from: string; stored: string | null }
  robots: { value: string | null; state: string; from: string; noindex: boolean }
  hreflang: {
    count: number
    state: string
    ok: boolean
    problems: string[]
    entries: { index: number; lang: string; url: string; base: string; region: string | null }[]
    findings: HreflangFinding[]
  }
  jsonLd:
    | { stored: false }
    | {
        stored: true
        blocks: number
        nodes: number
        types: string[]
        issues: JsonLdIssue[]
        valid: boolean
      }
  analysis: null | {
    language: string | null
    engine: string | null
    scores: { seo: number | null; readability: number | null }
    scoring: null | {
      source?: string
      seo?: { score: number; state: string; counted: string[]; excluded: string[] }
      readability?: { score: number; state: string; counted: string[]; excluded: string[] }
    }
    seo: AuditCheck[]
    readability: AuditCheck[]
  }
}

export type AuditResponse = {
  websiteId: string
  baseUrl: string | null
  total: number
  count: number
  /** true when the endpoint truncated the page set — the screen says so instead of summing. */
  hasMore: boolean
  summary: {
    pages: number
    withCanonical: number
    withRobots: number
    withHreflang: number
    withJsonLd: number
    jsonLdWithIssues: number
    analysed: number
    stale: number
  }
  rows: AuditRow[]
  time: { standard: string; zone: string }
  sources: Record<string, string>
  limitations: string[]
  generatedAt: string
}

/** The audit window. Same page size as the page list and Technical SEO, so the sets agree. */
export const AUDIT_PAGE_LIMIT = 500

export function fetchAudit(siteId: string) {
  return get<AuditResponse>(
    '/v1/websites/' + encodeURIComponent(siteId) + '/technical?limit=' + AUDIT_PAGE_LIMIT
  )
}
