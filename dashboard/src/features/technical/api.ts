/**
 * Data access for the three technical sections (Technical SEO, Schema, Sitemaps & robots).
 *
 * Every call goes to a product endpoint that exists in this build:
 *   GET /api/v1/websites/:wid/technical              one row per stored page (read-only adapter)
 *   GET /api/v1/integrations/sitemap?websiteId=:wid   the built sitemap's structure
 *   GET /api/v1/integrations/robots?websiteId=:wid    the stored robots settings + emitted text
 *   GET /sitemap.xml?site=:wid · /robots.txt?site=:wid the public documents, as bytes on the wire
 *
 * No value is computed here: lengths, ratings and findings arrive from the server, and the raw
 * documents are displayed exactly as the server sent them.
 */
import axios from 'axios'
import { get } from '@/lib/api'

export type StoredCheck = {
  id: string
  rating: string | null
  score: number | null
  hasScore: boolean
  state: string | null
  text: string | null
  source: string | null
}

export type TechnicalRow = {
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
    findings: { id: string; state: string; detail: string; count?: number }[]
  }
  jsonLd:
    | { stored: false }
    | {
        stored: true
        blocks: number
        nodes: number
        types: string[]
        issues: { type: string; missing: string[]; fatal?: boolean; error?: string }[]
        valid: boolean
      }
  analysis: null | {
    language: string | null
    engine: string | null
    scores: { seo: number | null; readability: number | null }
    scoring: {
      source?: string
      seo?: { score: number; state: string; counted: string[]; excluded: string[] }
      readability?: { score: number; state: string; counted: string[]; excluded: string[] }
    } | null
    seo: StoredCheck[]
    readability: StoredCheck[]
  }
}

export type TechnicalResponse = {
  websiteId: string
  baseUrl: string | null
  total: number
  count: number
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
  rows: TechnicalRow[]
  time: { standard: string; zone: string }
  sources: Record<string, string>
  limitations: string[]
  generatedAt: string
}

export type SitemapResponse = {
  websiteId: string
  baseUrl: string | null
  baseUrlSource?: 'site_settings' | 'website_record' | 'server_config' | null
  kind: 'urlset' | 'index'
  count: number
  excluded: { url: string | null; reason: string }[]
  parts: { filename: string | null; loc: string | null; count: number; lastmod: string | null }[]
}

export type RobotsResponse = {
  websiteId: string
  baseUrl?: string | null
  baseUrlSource?: 'site_settings' | 'website_record' | 'server_config' | null
  settings: unknown
  valid: boolean
  errors: { code: string; message: string; path: string }[]
  warnings: { code: string; message: string; path: string }[]
  text: string | null
}

/** A public document as the server sent it — status, content type and body, success or not. */
export type RawDocument = {
  ok: boolean
  status: number
  contentType: string | null
  cacheControl: string | null
  text: string
  /** the product's own error code when the document refused to be built (503 NOT_CONFIGURED…) */
  errorCode?: string | null
  errorMessage?: string | null
}

const byWebsite = (path: string, siteId: string) =>
  path + (path.includes('?') ? '&' : '?') + 'websiteId=' + encodeURIComponent(siteId)

export function fetchTechnical(siteId: string) {
  return get<TechnicalResponse>(
    '/v1/websites/' + encodeURIComponent(siteId) + '/technical?limit=500'
  )
}

export function fetchSitemap(siteId: string) {
  return get<SitemapResponse>(byWebsite('/v1/integrations/sitemap', siteId))
}

export function fetchRobots(siteId: string) {
  return get<RobotsResponse>(byWebsite('/v1/integrations/robots', siteId))
}

/**
 * The public documents are outside `/api`, so they get their own tiny client rooted at the origin.
 * The response is kept as text: an empty sitemap and a refused sitemap must not look the same.
 */
const origin = axios.create({ baseURL: '/', timeout: 20000, responseType: 'text', transformResponse: [(d) => d] })

export async function fetchRawDocument(kind: 'sitemap' | 'robots', siteId: string): Promise<RawDocument> {
  const path = kind === 'sitemap' ? '/sitemap.xml' : '/robots.txt'
  const url = path + '?site=' + encodeURIComponent(siteId)
  try {
    const res = await origin.get<string>(url, { headers: { accept: kind === 'sitemap' ? 'application/xml,text/plain' : 'text/plain' } })
    return {
      ok: true,
      status: res.status,
      contentType: headerOf(res.headers, 'content-type'),
      cacheControl: headerOf(res.headers, 'cache-control'),
      text: typeof res.data === 'string' ? res.data : String(res.data),
    }
  } catch (error) {
    const res = axios.isAxiosError(error) ? error.response : undefined
    const text = typeof res?.data === 'string' ? res.data : res?.data ? JSON.stringify(res.data) : ''
    const parsed = parseErrorBody(text)
    return {
      ok: false,
      status: res?.status ?? 0,
      contentType: res ? headerOf(res.headers, 'content-type') : null,
      cacheControl: res ? headerOf(res.headers, 'cache-control') : null,
      text,
      errorCode: parsed.code,
      errorMessage: parsed.message,
    }
  }
}

function headerOf(headers: unknown, name: string): string | null {
  const bag = headers as Record<string, unknown> | undefined
  const value = bag?.[name]
  return value == null ? null : String(value)
}

function parseErrorBody(text: string): { code: string | null; message: string | null } {
  try {
    const body = JSON.parse(text) as { error?: { code?: string; message?: string } }
    return { code: body.error?.code ?? null, message: body.error?.message ?? null }
  } catch {
    return { code: null, message: null }
  }
}
