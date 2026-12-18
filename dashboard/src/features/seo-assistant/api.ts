/**
 * The one analysis call the assistant's host makes.
 *
 * `POST /api/v1/websites/:wid/pages/:pid/analysis` is the product's live-analysis route: it takes
 * the *draft* the author is editing (body wins over the stored record, per that route) and returns
 * the independent engine's response — scores, checks, distribution, content assessments and the
 * `measurements` block. Nothing here computes anything.
 */
import { get, post, toApiFailure, type ApiFailure } from '@/lib/api'

export type AnalysisResponse = {
  page?: { id: string; url: string | null; websiteId: string }
  language?: string
  analysisLanguage?: string
  direction?: string
  scores?: {
    seo?: { score: number | null; rating?: string; state?: string | null; source?: string }
    readability?: { score: number | null; rating?: string; state?: string | null; source?: string }
  }
  checks?: {
    seo?: { id: string; score?: number | null; rating?: string | null; text?: string; source?: string }[]
    readability?: { id: string; score?: number | null; rating?: string | null; text?: string; source?: string }[]
  }
  contentAssessments?: { id: string; state?: string; score?: number | null; detail?: string; recommendation?: string }[]
  keyphrases?: { phrase: string; state?: string; inTitle?: boolean; inDescription?: boolean; inIntroduction?: boolean; inHeadings?: boolean; inSlug?: boolean; inAlt?: boolean }[]
  distribution?: { state?: string; score?: number; applicable?: boolean; regionsWithHit?: number; regionsTotal?: number; hits?: number; words?: number } | null
  measurements?: { words?: number; characters?: number; titleWidth?: number | null; titleWidthMethod?: string }
  [key: string]: unknown
}

export type AnalysisRequest = {
  content: string
  title?: string
  description?: string
  slug?: string
  keyphrase?: string
  headings?: string[]
  lang?: string
}

export function runAnalysis(siteId: string, pageId: string, body: AnalysisRequest) {
  return post<AnalysisResponse>(
    '/v1/websites/' + encodeURIComponent(siteId) + '/pages/' + encodeURIComponent(pageId) + '/analysis',
    body,
  )
}

/** The stored record, including its `content` — the initial draft for the assistant. */
export function fetchPageRecord(siteId: string, pageId: string) {
  return get<{ record: { id: string; url?: string | null; title?: string | null; description?: string | null; slug?: string | null; keyphrase?: string | null; content?: string | null; headings?: unknown; images?: unknown } }>(
    '/v1/websites/' + encodeURIComponent(siteId) + '/pages/' + encodeURIComponent(pageId),
  )
}

/**
 * A failure, classified for the assistant's own states: "the API is down" (503 / no response),
 * "you may not ask" (403), and "it answered with an error" are three different sentences.
 */
export type ClassifiedFailure = {
  state: 'unavailable' | 'forbidden' | 'error'
  failure: ApiFailure
}

export function classifyAnalysisFailure(error: unknown): ClassifiedFailure {
  const failure = toApiFailure(error)
  if (failure.network || failure.status === 0 || failure.status === 502 || failure.status === 503 || failure.status === 504) {
    return { state: 'unavailable', failure }
  }
  if (failure.status === 401 || failure.status === 403) return { state: 'forbidden', failure }
  return { state: 'error', failure }
}
